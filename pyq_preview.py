"""Bounded PDF reads from Bookshelf storage and short copies for the preview viewer."""
from collections import OrderedDict
from io import BytesIO
from threading import Lock
from time import monotonic
from urllib.parse import unquote, urlsplit

import requests
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError

from storage_agent import CONNECTION_STRING, get_blob_service, CATEGORY_CONTAINER_MAP


MAX_PREVIEW_BYTES = 50 * 1024 * 1024
MAX_PREVIEW_PAGES = 3
# Reading Bookshelf's public archive must work without upload credentials.
ARCHIVE_HOST = 'bookshelf1.blob.core.windows.net'
PREVIEW_CACHE_SECONDS = 300
PREVIEW_CACHE_BYTES = 16 * 1024 * 1024
PREVIEW_CACHE_ENTRIES = 8
pdf_cache = OrderedDict()
cache_lock = Lock()


def cached_pdf(key):
    with cache_lock:
        entry = pdf_cache.get(key)
        if entry is None:
            return None
        expires, data = entry
        if expires <= monotonic():
            del pdf_cache[key]
            return None
        pdf_cache.move_to_end(key)
        # Each request gets its own seek position and a separately closable stream.
        return BytesIO(data)


def remember_pdf(key, data):
    if len(data) > PREVIEW_CACHE_BYTES // 4:
        return
    with cache_lock:
        pdf_cache[key] = (monotonic() + PREVIEW_CACHE_SECONDS, data)
        pdf_cache.move_to_end(key)
        while (len(pdf_cache) > PREVIEW_CACHE_ENTRIES
               or sum(len(entry[1]) for entry in pdf_cache.values()) > PREVIEW_CACHE_BYTES):
            pdf_cache.popitem(last=False)


def load_preview_pdf(blob_url):
    return load_resource_preview_pdf(blob_url, 'pyq')


def load_note_preview_pdf(blob_url):
    return load_resource_preview_pdf(blob_url, 'notes')


def preview_storage_hosts():
    allowed_hosts = {ARCHIVE_HOST}
    if CONNECTION_STRING:
        service = get_blob_service()
        if service is not None:
            try:
                allowed_hosts.add(urlsplit(service.url).hostname)
            finally:
                service.close()
    return allowed_hosts


def supports_preview_url(blob_url, category, allowed_hosts):
    if not isinstance(blob_url, str) or category not in CATEGORY_CONTAINER_MAP:
        return False
    try:
        url = urlsplit(blob_url)
        container, separator, name = unquote(url.path).lstrip('/').partition('/')
        return bool(url.scheme == 'https' and url.hostname and url.hostname in allowed_hosts
                    and url.port in (None, 443) and not url.username and not url.password
                    and container == CATEGORY_CONTAINER_MAP[category] and separator and name
                    and all(part not in ('.', '..') for part in name.split('/')))
    except ValueError:
        return False


def load_resource_preview_pdf(blob_url, category):
    return load_resource_pdf(blob_url, category, preview=True)


def create_pdf_preview(document):
    """Copy the first pages into a standalone PDF for the browser to load."""
    try:
        reader = PdfReader(document)
        page_count = min(len(reader.pages), MAX_PREVIEW_PAGES)
        if not page_count:
            raise ValueError('The PDF has no pages to preview.')
        writer = PdfWriter()
        # Article threads can reference pages outside the excerpt.
        writer.append(reader, pages=(0, page_count), import_outline=False, excluded_fields=('/B',))
        preview = BytesIO()
        writer.write(preview)
    except (PyPdfError, RecursionError) as error:
        raise ValueError('The PDF could not be read for preview.') from error
    preview.seek(0)
    return preview


def load_resource_pdf(blob_url, category, *, preview=False):
    """Read only the expected container in Bookshelf storage."""
    if not supports_preview_url(blob_url, category, preview_storage_hosts()):
        raise ValueError('The file is outside the expected Bookshelf storage container.')
    cache_key = (blob_url, preview)
    cached = cached_pdf(cache_key)
    if cached is not None:
        return cached
    document = BytesIO()
    try:
        with open_resource_blob(blob_url) as response:
            declared_size = response.headers.get('Content-Length')
            if declared_size and int(declared_size) > MAX_PREVIEW_BYTES:
                raise ValueError('The PDF is too large to preview.')
            for chunk in response.iter_content(chunk_size=64 * 1024):
                if document.tell() + len(chunk) > MAX_PREVIEW_BYTES:
                    raise ValueError('The PDF is too large to preview.')
                document.write(chunk)
    except requests.RequestException as error:
        raise RuntimeError('Storage could not return the PDF.') from error
    document.seek(0)
    if b'%PDF-' not in document.read(1024):
        raise ValueError('Storage did not return a PDF.')
    document.seek(0)
    if preview:
        with document as source:
            document = create_pdf_preview(source)
    remember_pdf(cache_key, document.getvalue())
    return document


def open_resource_blob(blob_url):
    """Open a previously validated Bookshelf blob. The caller owns the stream."""
    try:
        response = requests.get(blob_url, stream=True, allow_redirects=False, timeout=(5, 20))
    except requests.RequestException as error:
        raise RuntimeError('Storage could not return the file.') from error
    if response.status_code != 200:
        response.close()
        raise RuntimeError('Storage could not return the file.')
    return response
