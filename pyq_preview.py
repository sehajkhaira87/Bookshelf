"""Bounded reads of library PDFs and short copies for the preview viewer."""
from collections import OrderedDict
from io import BytesIO
from threading import Lock
from time import monotonic
from urllib.parse import unquote, urlsplit

import requests
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError

from storage_agent import CATEGORY_CONTAINER_MAP, is_local_storage_url, read_local_file, resource_path


MAX_PREVIEW_BYTES = 50 * 1024 * 1024
MAX_PREVIEW_PAGES = 3
# Older public catalogue entries can still point to the original archive.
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


def _archive_url(blob_url, category=None):
    if not isinstance(blob_url, str):
        return False
    try:
        url = urlsplit(blob_url)
        prefix, container, *name = unquote(url.path).split('/')
        expected = CATEGORY_CONTAINER_MAP.values() if category is None else {CATEGORY_CONTAINER_MAP[category]}
        return bool(url.scheme == 'https' and url.hostname == ARCHIVE_HOST
                    and url.port in (None, 443) and not url.username and not url.password
                    and not prefix and container in expected and name
                    and all(part not in ('', '.', '..') and '\\' not in part for part in name))
    except (ValueError, KeyError):
        return False


def supports_preview_url(blob_url, category):
    if category not in CATEGORY_CONTAINER_MAP:
        return False
    if is_local_storage_url(blob_url):
        return resource_path(blob_url, category) is not None
    return _archive_url(blob_url, category)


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
    except (PyPdfError, AttributeError, IndexError, KeyError, OverflowError, RecursionError, TypeError) as error:
        raise ValueError('The PDF could not be read for preview.') from error
    preview.seek(0)
    return preview


def load_resource_pdf(blob_url, category, *, preview=False):
    """Read only the expected container in Bookshelf storage."""
    if not supports_preview_url(blob_url, category):
        raise ValueError('The file is outside the expected Bookshelf storage container.')
    path = resource_path(blob_url, category)
    if path is not None:
        try:
            information = path.stat()
        except OSError as error:
            raise RuntimeError('Storage could not return the PDF.') from error
        cache_key = (path, information.st_ino, information.st_mtime_ns, information.st_size, preview)
    else:
        cache_key = (blob_url, preview)
    cached = cached_pdf(cache_key)
    if cached is not None:
        return cached
    document = read_local_file(path, MAX_PREVIEW_BYTES) if path is not None else _read_archive_pdf(blob_url)
    if b'%PDF-' not in document.read(1024):
        document.close()
        raise ValueError('Storage did not return a PDF.')
    document.seek(0)
    if preview:
        with document as source:
            document = create_pdf_preview(source)
    remember_pdf(cache_key, document.getvalue())
    return document


def _read_archive_pdf(blob_url):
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
    return document


def open_resource_blob(blob_url):
    """Open a file on the original public archive. The caller owns the stream."""
    if not _archive_url(blob_url):
        raise RuntimeError('The file is outside the Bookshelf archive.')
    try:
        response = requests.get(blob_url, stream=True, allow_redirects=False, timeout=(5, 20))
    except requests.RequestException as error:
        raise RuntimeError('Storage could not return the file.') from error
    if response.status_code != 200:
        response.close()
        raise RuntimeError('Storage could not return the file.')
    return response
