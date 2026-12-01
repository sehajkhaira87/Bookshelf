"""Copy existing Azure uploads to disk and update their Bookshelf MySQL references."""

import argparse
from contextlib import ExitStack, closing
from hashlib import sha256
import os
from pathlib import Path
import sys
from tempfile import SpooledTemporaryFile
from urllib.parse import unquote, urlsplit

from dotenv import dotenv_values
from mysql.connector import Error as MySQLError
from werkzeug.utils import secure_filename


PROJECT_DIRECTORY = Path(__file__).resolve().parents[1]
if str(PROJECT_DIRECTORY) not in sys.path:
    sys.path.insert(0, str(PROJECT_DIRECTORY))

from mysql_db import connect, transaction
from storage_agent import CATEGORY_CONTAINER_MAP, PRIVATE_CONTRIBUTION_CONTAINER, local_storage_url, store_file
from storage_paths import data_directory


AZURE_PUBLIC_HOST = 'bookshelf1.blob.core.windows.net'
ASSET_QUERIES = {
    'resources': "SELECT id, category, blob_url, file_name FROM resources WHERE removed_at IS NULL AND blob_url LIKE 'http%'",
    'pyqs': "SELECT id, 'pyq' AS category, blob_url, original_filename AS file_name FROM pyqs WHERE blob_url LIKE 'http%'",
}


class MigrationError(RuntimeError):
    """A migration failure whose message contains no credentials or file URLs."""


def _managed_location(reference, category, configured_host):
    try:
        url = urlsplit(reference)
        container, separator, name = unquote(url.path).lstrip('/').partition('/')
        host = url.hostname
        if not (container == PRIVATE_CONTRIBUTION_CONTAINER
                or host and (host == configured_host or host.endswith('.blob.core.windows.net'))):
            return None  # Links to other websites remain linked from the catalogue.
        allowed_containers = {CATEGORY_CONTAINER_MAP.get(category)}
        if category in CATEGORY_CONTAINER_MAP and category != 'pyq':
            allowed_containers.add(PRIVATE_CONTRIBUTION_CONTAINER)
        if (url.scheme != 'https' or not host or url.port not in (None, 443) or url.username or url.password
                or container not in allowed_containers or not separator or not name):
            raise ValueError
        return host, container, name
    except (TypeError, ValueError) as error:
        raise MigrationError('A catalogue file has an invalid or mismatched Azure address.') from error


def _configured_host(connection_string):
    options = dict(field.split('=', 1) for field in connection_string.split(';') if '=' in field)
    if options.get('BlobEndpoint'):
        return urlsplit(options['BlobEndpoint']).hostname
    if options.get('AccountName'):
        return f"{options['AccountName']}.blob.{options.get('EndpointSuffix', 'core.windows.net')}"
    return None


class AzureArchive:
    def __init__(self, stack, connection_string):
        try:
            from azure.storage.blob import BlobServiceClient
        except ImportError as error:
            raise MigrationError('Install requirements-migration.txt to copy Azure files.') from error
        self.stack = stack
        self.service_type = BlobServiceClient
        self.clients = {}
        if connection_string:
            try:
                client = BlobServiceClient.from_connection_string(connection_string, retry_total=2)
                self.clients[urlsplit(client.url).hostname] = stack.enter_context(client)
            except ValueError as error:
                raise MigrationError('Check the previous Azure connection string.') from error

    def copy(self, location, destination):
        host, container, name = location
        if host not in self.clients:
            if host != AZURE_PUBLIC_HOST or container == PRIVATE_CONTRIBUTION_CONTAINER:
                raise MigrationError('Configure the Azure connection string for this file’s account.')
            client = self.service_type(account_url=f'https://{AZURE_PUBLIC_HOST}', retry_total=2)
            self.clients[host] = self.stack.enter_context(client)
        client = self.clients[host].get_blob_client(container, name)
        download = client.download_blob(max_concurrency=1, connection_timeout=5, read_timeout=30)
        with SpooledTemporaryFile(max_size=1024 * 1024, dir=data_directory()) as document:
            for chunk in download.chunks():
                document.write(chunk)
            if not document.tell() or document.tell() != download.size:
                raise MigrationError('Azure returned an incomplete or empty file.')
            document.seek(0)
            store_file(document, destination)


def _plan(connection, configured_host):
    assets = []
    with closing(connection.cursor(dictionary=True)) as cursor:
        for table, query in ASSET_QUERIES.items():
            cursor.execute(query)
            for row in cursor:
                try:
                    location = _managed_location(row['blob_url'], row['category'], configured_host)
                except MigrationError as error:
                    raise MigrationError(f'{table} record {row["id"]}: {error}') from error
                if location:
                    assets.append((table, row, location))
    connection.rollback()
    return assets


def _copy_files(connection, archive, assets):
    copied = 0
    for table, row, location in assets:
        label = f'{table} record {row["id"]}'
        _, container, name = location
        stem, suffix = os.path.splitext(secure_filename(row['file_name'] or name.rsplit('/', 1)[-1]))
        if table == 'pyqs' and not suffix:
            suffix = '.pdf'
        # Stable keys let a rerun safely retry a copy whose database update failed.
        digest = sha256(row['blob_url'].encode()).hexdigest()[:16]
        destination = local_storage_url(
            row['category'], f'migrated-{table}-{row["id"]}-{digest}-{stem[:130] or "document"}{suffix[:16]}',
            private=container == PRIVATE_CONTRIBUTION_CONTAINER,
        )
        try:
            archive.copy(location, destination)
        except MigrationError as error:
            raise MigrationError(f'{label}: {error}') from error
        except Exception as error:
            raise MigrationError(f'Could not copy {label}. Check Azure access and free disk space.') from error
        active = ' AND removed_at IS NULL' if table == 'resources' else ''
        with transaction(connection, dictionary=False) as cursor:
            cursor.execute(f'''UPDATE {table} SET blob_url=%s
                WHERE id=%s AND CAST(blob_url AS BINARY)=CAST(%s AS BINARY){active}''',
                (destination, row['id'], row['blob_url']))
            if cursor.rowcount != 1:
                raise MigrationError(f'{label} changed during migration. Stop the old app and rerun the migration.')
        copied += 1
    return copied


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-env', type=Path,
                        help='Optional environment file containing the old s_connection_string only for Azure access.')
    parser.add_argument('--copy', action='store_true',
                        help='Copy the files and update their MySQL references. The default reports counts only.')
    options = parser.parse_args(argv)
    try:
        connection_string = os.getenv('s_connection_string', '')
        if options.source_env:
            if not options.source_env.is_file():
                raise MigrationError('The Azure environment file could not be found.')
            connection_string = dotenv_values(options.source_env).get('s_connection_string') or ''
        with closing(connect()) as connection:
            assets = _plan(connection, _configured_host(connection_string))
            if not options.copy or not assets:
                print(f'{len(assets)} Azure files found in the configured MySQL database.')
                return 0
            directory = data_directory()
            directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            with ExitStack() as stack:
                count = _copy_files(connection, AzureArchive(stack, connection_string), assets)
            print(f'Copied {count} files to {directory} and updated their MySQL references.')
    except MigrationError as error:
        print(f'Migration stopped. {error}', file=sys.stderr)
        return 1
    except (MySQLError, OSError, ValueError) as error:
        print(f'Migration stopped due to {type(error).__name__}. Check the database and storage configuration.',
              file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
