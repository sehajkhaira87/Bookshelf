"""Keep uploaded files under Bookshelf's configurable data directory."""

import logging
import os
import re
import shutil
import stat
from contextlib import contextmanager
from io import BytesIO
from tempfile import NamedTemporaryFile
from urllib.parse import unquote, urlsplit
from uuid import uuid4

from werkzeug.utils import secure_filename

from storage_paths import data_directory

logger = logging.getLogger(__name__)
PRIVATE_CONTRIBUTION_CONTAINER = 'student-contributions'
CATEGORY_CONTAINER_MAP = {
    'pyq': 'pyq',
    'assignment': 'assignments',
    'book': 'notes',
    'notes': 'notes',
    'mst': 'notes',
}
_STORAGE_CONTAINERS = frozenset(CATEGORY_CONTAINER_MAP.values()) | {PRIVATE_CONTRIBUTION_CONTAINER}
_STORAGE_FILENAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,239}\Z')


def _local_location(blob_url):
    if not isinstance(blob_url, str):
        return None
    parts = blob_url.split('/')
    if (len(parts) == 4 and parts[:2] == ['', 'storage']
            and parts[2] in _STORAGE_CONTAINERS and _STORAGE_FILENAME.fullmatch(parts[3])
            and not parts[3].endswith('.')):
        return parts[2], parts[3]
    return None


def local_storage_url(category, filename, *, private=False):
    container = CATEGORY_CONTAINER_MAP.get(category)
    if container is None:
        raise ValueError('Invalid file storage category.')
    if private:
        container = PRIVATE_CONTRIBUTION_CONTAINER
    blob_url = f'/storage/{container}/{filename}'
    if _local_location(blob_url) is None:
        raise ValueError('Invalid stored filename.')
    return blob_url


def is_local_storage_url(blob_url):
    return _local_location(blob_url) is not None


def _storage_path(location):
    path = data_directory() / 'files' / location[0] / location[1]
    return path if _unredirected(path) else None


def _unredirected(path):
    try:
        return path == path.resolve()
    except (OSError, RuntimeError):
        return False


def _deletion_path(path):
    return path.with_name(f'.deleting-{path.name}')


def resource_path(blob_url, category=None, *, private=False):
    """Resolve a stored reference within the expected public or private folder."""
    location = _local_location(blob_url)
    if location is None or private != (location[0] == PRIVATE_CONTRIBUTION_CONTAINER):
        return None
    if not private and category is not None and location[0] != CATEGORY_CONTAINER_MAP.get(category):
        return None
    path = _storage_path(location)
    if path is not None and not path.exists():
        # Keep serving a staged file while its record is visible in the database.
        staged = _deletion_path(path)
        if _unredirected(staged) and staged.is_file():
            return staged
    return path


def is_private_contribution_url(blob_url):
    location = _local_location(blob_url)
    if location is not None:
        return location[0] == PRIVATE_CONTRIBUTION_CONTAINER
    # Classify prior Azure references so old private addresses are never published.
    try:
        url = urlsplit(blob_url or '')
        parts = unquote(url.path).split('/')
        return (url.scheme in ('https', 'http') and bool(url.hostname)
                and len(parts) >= 3 and parts[1] == PRIVATE_CONTRIBUTION_CONTAINER)
    except (ValueError, TypeError):
        return False


def read_local_file(path, max_bytes):
    """Open an already validated regular file and read at most the supplied size."""
    if path is None:
        raise ValueError('Invalid file storage reference.')
    try:
        if not path.is_file():
            raise FileNotFoundError(path)
        with path.open('rb') as stored:
            data = stored.read(max_bytes + 1)
    except OSError as error:
        raise RuntimeError('Storage could not return the file.') from error
    if len(data) > max_bytes:
        raise ValueError('The file exceeds the size limit.')
    return BytesIO(data)


def load_private_contribution(blob_url, max_bytes):
    return read_local_file(resource_path(blob_url, private=True), max_bytes)


def store_file(file_stream, blob_url):
    """Write a local file atomically, publishing it only after the copy succeeds."""
    location = _local_location(blob_url)
    target = _storage_path(location) if location else None
    if target is None:
        raise ValueError('Invalid file storage reference.')
    folder, files_directory, data_root = target.parents[:3]
    data_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    files_directory.mkdir(mode=0o700, exist_ok=True)
    folder.mkdir(mode=0o700, exist_ok=True)
    temporary_path = None
    try:
        with NamedTemporaryFile(mode='wb', prefix='.upload-', dir=target.parent, delete=False) as temporary:
            temporary_path = temporary.name
            shutil.copyfileobj(file_stream, temporary, length=1024 * 1024)
            temporary.flush()
            os.fsync(temporary.fileno())
        os.replace(temporary_path, target)
        temporary_path = None
    finally:
        if temporary_path is not None:
            os.unlink(temporary_path)


def upload_file(file_stream, original_filename, category, *, private=False):
    """Store an upload and return its stable reference for the library record."""
    safe_filename = secure_filename(original_filename or '') or 'document.pdf'
    # Keep the extension when a long original name needs to be shortened.
    stem, extension = os.path.splitext(safe_filename)
    filename = f'{uuid4().hex}_{stem[:190]}{extension[:16]}'
    try:
        blob_url = local_storage_url(category, filename, private=private)
        store_file(file_stream, blob_url)
    except (OSError, ValueError):
        logger.exception('Could not upload the file to storage')
        return None
    return {'blob_url': blob_url, 'blob_name': filename, 'container': _local_location(blob_url)[0]}


def _external_reference(blob_url):
    try:
        url = urlsplit(blob_url or '')
        return bool(url.scheme in ('https', 'http') and url.hostname and not url.username and not url.password)
    except (ValueError, TypeError):
        return False


def delete_file(blob_url):
    """Unlink a managed file. An external link has no local file to remove."""
    location = _local_location(blob_url)
    if location is None:
        return _external_reference(blob_url)
    path = _storage_path(location)
    if path is None:
        return False
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.exception('Could not delete the file from storage')
        return False
    return True


@contextmanager
def remove_file(blob_url):
    """Stage a linked file before the database commits and restore it on rollback."""
    if _external_reference(blob_url):
        yield
        return
    location = _local_location(blob_url)
    path = _storage_path(location) if location else None
    if path is None:
        raise OSError('Invalid file removal reference.')
    staged = _deletion_path(path)
    if not _unredirected(staged):
        raise OSError('Invalid staged file location.')
    try:
        if not stat.S_ISREG(path.stat().st_mode):
            raise OSError('The stored entry is not a regular file.')
    except FileNotFoundError:
        # A prior worker may have stopped after staging and before committing.
        was_staged = staged.is_file()
    else:
        if staged.exists():
            raise OSError('A staged file already exists for this entry.')
        path.replace(staged)
        was_staged = True
    try:
        yield
    except BaseException:
        if was_staged:
            staged.replace(path)
        raise
    else:
        if was_staged:
            try:
                staged.unlink(missing_ok=True)
            except OSError:
                logger.exception('Could not clear the staged file after removing its record')
