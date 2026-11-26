"""File storage for Bookshelf, backed by Azure Blob Storage."""

import logging
import os
import uuid
from io import BytesIO
from urllib.parse import unquote, urlsplit

from werkzeug.utils import secure_filename
from azure.core.exceptions import AzureError, ResourceExistsError, ResourceNotFoundError
from azure.storage.blob import BlobServiceClient, ContentSettings
from dotenv import load_dotenv

load_dotenv()

CONNECTION_STRING = os.getenv("s_connection_string")
logger = logging.getLogger(__name__)
PRIVATE_CONTRIBUTION_CONTAINER = 'student-contributions'

# Map form category values to Azure container names
CATEGORY_CONTAINER_MAP = {
    "pyq": "pyq",
    "assignment": "assignments",
    "book": "notes",
    "notes": "notes",
    "mst": "notes",
}


def get_blob_service():
    """Returns a BlobServiceClient instance."""
    try:
        return BlobServiceClient.from_connection_string(CONNECTION_STRING)
    except Exception:
        logger.exception('Could not initialize file storage')
        return None


def _private_contribution_container(blob_service):
    container = blob_service.get_container_client(PRIVATE_CONTRIBUTION_CONTAINER)
    try:
        properties = container.get_container_properties()
    except ResourceNotFoundError:
        try:
            container.create_container()
        except ResourceExistsError:
            pass  # A concurrent upload may have created it.
        properties = container.get_container_properties()
    if properties.public_access:
        raise RuntimeError('The contribution container must have private access.')
    return container


def _private_contribution_path(blob_url):
    try:
        url = urlsplit(blob_url or '')
        container, _, name = unquote(url.path).lstrip('/').partition('/')
        if (url.scheme == 'https' and url.hostname and not url.username and not url.password
                and container == PRIVATE_CONTRIBUTION_CONTAINER and name
                and '/' not in name and name not in ('.', '..')):
            return url, name
    except ValueError:
        pass
    return None


def is_private_contribution_url(blob_url):
    return _private_contribution_path(blob_url) is not None


def load_private_contribution(blob_url, max_bytes):
    """Read a bounded student upload using the configured Azure credentials."""
    location = _private_contribution_path(blob_url)
    if location is None:
        raise ValueError('Invalid contribution storage URL.')
    url, name = location
    service = get_blob_service()
    if service is None:
        raise RuntimeError('File storage is unavailable.')
    try:
        if url.netloc.casefold() != urlsplit(service.url).netloc.casefold():
            raise ValueError('The contribution belongs to a different storage account.')
        client = service.get_blob_client(PRIVATE_CONTRIBUTION_CONTAINER, name)
        download = client.download_blob(max_concurrency=1, connection_timeout=5, read_timeout=20)
        if download.size > max_bytes:
            raise ValueError('The contribution exceeds the file size limit.')
        document = BytesIO()
        for chunk in download.chunks():
            if document.tell() + len(chunk) > max_bytes:
                raise ValueError('The contribution exceeds the file size limit.')
            document.write(chunk)
        document.seek(0)
        return document
    except AzureError as error:
        raise RuntimeError('Storage could not return the contribution.') from error
    finally:
        service.close()


def upload_file(file_stream, original_filename, category, *, private=False):
    """
    Store a file by category and return its URL in the ``blob_url`` field.

    Args:
        file_stream: The file object / stream to upload.
        original_filename: The original name of the file.
        category: One of 'pyq', 'mst', 'assignment', 'book', 'notes'.
        private: Store a contribution in the authenticated container.

    Returns:
        dict with 'blob_url', 'blob_name', 'container' on success.
        None on failure.
    """
    container_name = CATEGORY_CONTAINER_MAP.get(category)
    if not container_name:
        logger.warning('Rejected a file with an unsupported storage category')
        return None

    blob_service = get_blob_service()
    if not blob_service:
        return None

    try:
        # Generate a unique blob name to prevent collisions
        unique_prefix = uuid.uuid4().hex
        safe_filename = secure_filename(original_filename) or 'document.pdf'
        blob_name = f"{unique_prefix}_{safe_filename}"

        # Get the container client and upload
        if private:
            container_name = PRIVATE_CONTRIBUTION_CONTAINER
            container_client = _private_contribution_container(blob_service)
        else:
            container_client = blob_service.get_container_client(container_name)
        blob_client = container_client.get_blob_client(blob_name)

        lower_filename = safe_filename.lower()
        if lower_filename.endswith('.pdf'):
            pdf_headers = ContentSettings(content_type='application/pdf', content_disposition='inline')
            blob_client.upload_blob(file_stream, overwrite=True, content_settings=pdf_headers)
        elif lower_filename.endswith(('.jpg', '.jpeg')):
            image_headers = ContentSettings(content_type='image/jpeg')
            blob_client.upload_blob(file_stream, overwrite=True, content_settings=image_headers)
        else:
            blob_client.upload_blob(file_stream, overwrite=True)

        # Keep a stable storage address even for files that require credentials.
        blob_url = blob_client.url

        return {
            "blob_url": blob_url,
            "blob_name": blob_name,
            "container": container_name,
        }

    except Exception:
        logger.exception('Could not upload the file to storage')
        return None
    finally:
        blob_service.close()


def delete_file(blob_url):
    """
    Ensure the file at the given storage URL is absent.

    Args:
        blob_url: The URL previously returned by upload_file.

    Returns:
        True on success, False on failure.
    """
    blob_service = get_blob_service()
    if not blob_service:
        return False

    try:
        # Parse container and blob name from the URL
        # URL format: https://<account>.blob.core.windows.net/<container>/<blob_name>
        url = urlsplit(blob_url)
        if url.scheme != 'https' or url.netloc != urlsplit(blob_service.url).netloc:
            logger.warning('Refused to delete a file outside the configured storage account')
            return False

        container_name, _, blob_name = unquote(url.path).lstrip('/').partition('/')
        if not container_name or not blob_name:
            return False

        container_client = blob_service.get_container_client(container_name)
        blob_client = container_client.get_blob_client(blob_name)
        blob_client.delete_blob(connection_timeout=5, read_timeout=10, retry_total=0)

        return True

    except ResourceNotFoundError as error:
        # A previous attempt may have deleted the blob before the DB commit.
        return error.error_code == 'BlobNotFound'
    except Exception:
        logger.exception('Could not delete the file from storage')
        return False
    finally:
        blob_service.close()


def list_files(container_name):
    """
    Lists all blobs in a given container.

    Args:
        container_name: Name of the Azure container.

    Returns:
        List of dicts with 'name', 'url', 'size', 'last_modified'.
    """
    blob_service = get_blob_service()
    if not blob_service:
        return []

    try:
        container_client = blob_service.get_container_client(container_name)
        blobs = container_client.list_blobs()

        result = []
        for blob in blobs:
            blob_url = f"https://{blob_service.account_name}.blob.core.windows.net/{container_name}/{blob.name}"
            result.append({
                "name": blob.name,
                "url": blob_url,
                "size": blob.size,
                "last_modified": str(blob.last_modified) if blob.last_modified else None,
            })

        return result

    except Exception:
        logger.exception('Could not list files in storage')
        return []
