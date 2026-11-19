"""Bounded, same-origin PDF reads from Bookshelf's configured Azure storage."""
from io import BytesIO
from collections import OrderedDict
from threading import Lock
from time import monotonic
from urllib.parse import unquote, urlsplit

import requests

from storage_agent import CONNECTION_STRING, get_blob_service, CATEGORY_CONTAINER_MAP


MAX_PREVIEW_BYTES = 50 * 1024 * 1024
# Reading Bookshelf's public archive must work without upload credentials.
ARCHIVE_HOST = 'bookshelf1.blob.core.windows.net'
PREVIEW_CACHE_SECONDS = 300
PREVIEW_CACHE_BYTES = 16 * 1024 * 1024
PREVIEW_CACHE_ENTRIES = 8
preview_cache = OrderedDict()
cache_lock = Lock()


def cached_preview(url):
    with cache_lock:
        entry = preview_cache.get(url)
        if entry is None:
            return None
        expires, data = entry
        if expires <= monotonic():
            del preview_cache[url]
            return None
        preview_cache.move_to_end(url)
        # Each request gets its own seek position and a separately closable stream.
        return BytesIO(data)


def remember_preview(url, data):
    if len(data) > PREVIEW_CACHE_BYTES // 4:
        return
    with cache_lock:
        preview_cache[url] = (monotonic() + PREVIEW_CACHE_SECONDS, data)
        preview_cache.move_to_end(url)
        while (len(preview_cache) > PREVIEW_CACHE_ENTRIES
               or sum(len(entry[1]) for entry in preview_cache.values()) > PREVIEW_CACHE_BYTES):
            preview_cache.popitem(last=False)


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
    """Read only the expected container in Bookshelf storage."""
    if not supports_preview_url(blob_url, category, preview_storage_hosts()):
        raise ValueError('The file is outside the expected Bookshelf storage container.')
    cached = cached_preview(blob_url)
    if cached is not None:
        return cached
    document = BytesIO()
    try:
        with requests.get(blob_url, stream=True, allow_redirects=False, timeout=(5, 20)) as response:
            if response.status_code != 200:
                raise RuntimeError('Storage could not return the PDF.')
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
    remember_preview(blob_url, document.getvalue())
    document.seek(0)
    return document
