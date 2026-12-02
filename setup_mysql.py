"""Create a fresh local MySQL database and save its app credentials in .env."""
import argparse
from datetime import datetime, timezone
from getpass import getpass
import os
from pathlib import Path
import re
import secrets
import shutil
import tempfile


PROJECT_ROOT = Path(__file__).resolve().parent
IDENTIFIER = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
LOCAL_ACCOUNT_HOSTS = ('localhost', '127.0.0.1')


class SetupError(RuntimeError):
    """A setup problem that can be explained without printing credentials."""


def safe_name(value, maximum):
    if not IDENTIFIER.fullmatch(value) or len(value) > maximum:
        raise argparse.ArgumentTypeError(
            f'Use 1-{maximum} letters, numbers, or underscores, starting with a letter or underscore.'
        )
    return value


def quote_identifier(value):
    """Names are validated before becoming part of a SQL statement."""
    safe_name(value, 64)
    return '`' + value + '`'


def valid_port(value):
    try:
        port = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError('Use a port number from 1 to 65535.') from exc
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError('Use a port number from 1 to 65535.')
    return port


def parser():
    arguments = argparse.ArgumentParser(description=__doc__)
    arguments.add_argument('--host', default='127.0.0.1', choices=('127.0.0.1', 'localhost'),
                           help='Local MySQL server (default: 127.0.0.1).')
    arguments.add_argument('--port', default=3306, type=valid_port,
                           help='MySQL port (default: 3306).')
    arguments.add_argument('--admin-user', default='root',
                           help='MySQL administrator account (default: root). Password is prompted privately.')
    arguments.add_argument('--admin-socket',
                           help='Unix socket for the administrator connection (the app still uses TCP).')
    arguments.add_argument('--database', default='bookshelf', type=lambda value: safe_name(value, 64),
                           help='New, unused MySQL database name (default: bookshelf).')
    arguments.add_argument('--app-user', default='bookshelf_app', type=lambda value: safe_name(value, 32),
                           help='New, unused application account name (default: bookshelf_app).')
    return arguments


def backup_environment(path):
    """Keep the previous .env exactly as it was; never overwrite an older backup."""
    if not path.exists():
        return None
    backup = path.with_name('.env.postgres-backup')
    if backup.exists():
        timestamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        backup = path.with_name(f'.env.postgres-backup-{timestamp}-{secrets.token_hex(4)}')
    with path.open('rb') as original, backup.open('xb') as saved:
        shutil.copyfileobj(original, saved)
    return backup


def stage_environment(path, values, set_key):
    """Prepare credentials separately; publish them only after provisioning succeeds."""
    descriptor, filename = tempfile.mkstemp(prefix='.env.mysql-setup-', dir=PROJECT_ROOT)
    os.close(descriptor)
    staged = Path(filename)
    try:
        if path.exists():
            shutil.copyfile(path, staged)
        for name, value in values.items():
            written, _, _ = set_key(str(staged), name, str(value), quote_mode='always')
            if not written:
                raise SetupError('Could not prepare the MySQL settings in the local .env file.')
    except BaseException:
        staged.unlink(missing_ok=True)
        raise
    return staged


def main():
    arguments = parser().parse_args()
    try:
        import mysql.connector
        from dotenv import set_key
    except ImportError:
        print('Install the project dependencies first: python -m pip install -r requirements.txt')
        return 1

    connection = None
    cursor = None
    staged = None
    ddl_started = False
    stage = 'connecting to the local MySQL server'
    try:
        admin_password = getpass(f'MySQL password for {arguments.admin_user}: ')
        admin_endpoint = {'host': arguments.host, 'port': arguments.port}
        if arguments.admin_socket:
            admin_endpoint = {'unix_socket': arguments.admin_socket}
        connection = mysql.connector.connect(
            **admin_endpoint, user=arguments.admin_user,
            password=admin_password, charset='utf8mb4', autocommit=True,
            buffered=True, connection_timeout=10,
        )
        # Only the generated application password is written to disk.
        admin_password = None
        cursor = connection.cursor()
        stage = 'checking the MySQL server and existing accounts'
        cursor.execute('SELECT VERSION(), @@default_storage_engine')
        version, engine = cursor.fetchone()
        match = re.match(r'^(\d+)\.(\d+)', version)
        if 'mariadb' in version.lower() or not match or tuple(map(int, match.groups())) < (8, 4):
            raise SetupError('Bookshelf requires MySQL 8.4 or newer. Install MySQL 8.4 LTS for this project.')
        if engine.lower() != 'innodb':
            raise SetupError('Set the MySQL default storage engine to InnoDB before running setup.')
        cursor.execute('SELECT SCHEMA_NAME FROM information_schema.schemata WHERE SCHEMA_NAME=%s',
                       (arguments.database,))
        if cursor.fetchone():
            raise SetupError('This MySQL database already exists. Choose an unused name with --database.')
        cursor.execute('SELECT Host FROM mysql.user WHERE User=%s', (arguments.app_user,))
        if cursor.fetchall():
            raise SetupError('This MySQL application user already exists. Choose an unused name with --app-user.')

        environment = PROJECT_ROOT / '.env'
        stage = 'backing up the current .env file'
        backup = backup_environment(environment)
        # Include each character category required by common server policies.
        app_password = 'Aa1!' + secrets.token_urlsafe(32)
        stage = 'preparing the application settings'
        staged = stage_environment(environment, {
            'MYSQL_HOST': arguments.host,
            'MYSQL_PORT': arguments.port,
            'MYSQL_DATABASE': arguments.database,
            'MYSQL_USER': arguments.app_user,
            'MYSQL_PASSWORD': app_password,
        }, set_key)

        stage = 'creating the MySQL database'
        ddl_started = True
        cursor.execute(f'CREATE DATABASE {quote_identifier(arguments.database)} '
                       'CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs')
        for account_host in LOCAL_ACCOUNT_HOSTS:
            stage = f'creating the application account for {account_host}'
            cursor.execute('CREATE USER %s@%s IDENTIFIED BY %s',
                           (arguments.app_user, account_host, app_password))
            stage = f'granting application privileges for {account_host}'
            cursor.execute('GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES '
                           f'ON {quote_identifier(arguments.database)}.* TO %s@%s',
                           (arguments.app_user, account_host))

        stage = 'checking the new application connection'
        check = mysql.connector.connect(
            host=arguments.host, port=arguments.port, user=arguments.app_user,
            password=app_password, database=arguments.database,
            connection_timeout=10, charset='utf8mb4',
        )
        check.close()
        stage = 'saving the MySQL settings'
        staged.replace(environment)
        staged = None
        print(f'Created local MySQL database "{arguments.database}" and application user "{arguments.app_user}".')
        print('The generated application password is saved privately in .env; the administrator password was not saved.')
        if backup:
            print(f'Your previous .env is backed up in {backup.name}.')
        print('MYSQL_* settings are ready. Other settings were preserved.')
        print('To create the Bookshelf tables, run python init_db.py.')
        return 0
    except SetupError as exc:
        print(f'Setup stopped: {exc}')
        return 1
    except mysql.connector.Error as exc:
        # Server messages can contain SQL/account details; do not echo them.
        print(f'MySQL setup failed while {stage} (MySQL error {exc.errno}).')
        print('Check the MySQL service, port, administrator credentials, and account privileges.')
        return 1
    except OSError:
        print(f'Setup could not read or save a local file while {stage}. Check the project folder permissions.')
        return 1
    except (KeyboardInterrupt, EOFError):
        print('\nSetup cancelled.')
        return 1
    finally:
        if cursor is not None:
            cursor.close()
        if connection is not None:
            connection.close()
        if staged is not None:
            print(f'Prepared application settings are retained in {staged.name}. The main .env was not replaced.')
        if ddl_started and staged is not None:
            print('MySQL database/account creation commits immediately. Some objects may already exist; '
                  'review them before retrying. Setup did not delete or reset any database or account.')


if __name__ == '__main__':
    raise SystemExit(main())
