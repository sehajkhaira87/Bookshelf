"""Prepare a fresh Bookshelf database and account on an existing AWS RDS MySQL server.

This does not create AWS resources. Both connections verify the RDS certificate
and endpoint. PostgreSQL source settings are preserved for the one-time copy.
"""
import argparse
from getpass import getpass
import os
from pathlib import Path
import re
import secrets
import shutil
import tempfile

from setup_mysql import SetupError, backup_environment, quote_identifier, safe_name, valid_port


PROJECT_ROOT = Path(__file__).resolve().parent
RDS_ENDPOINT = re.compile(
    r'^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+'
    r'rds\.amazonaws\.com(?:\.cn)?$', re.IGNORECASE,
)


def endpoint(value):
    """Use the actual AWS endpoint, without a URL, port, or custom alias."""
    if not RDS_ENDPOINT.fullmatch(value):
        raise argparse.ArgumentTypeError(
            'Use the actual RDS endpoint ending in .rds.amazonaws.com '
            '(or .rds.amazonaws.com.cn), without a URL scheme or port.'
        )
    return value.lower()


def certificate_file(value):
    try:
        path = Path(value).expanduser().resolve(strict=True)
        if not path.is_file():
            raise OSError
    except (OSError, RuntimeError, ValueError) as exc:
        raise argparse.ArgumentTypeError('Choose an existing AWS RDS CA bundle file.') from exc
    return path


def parser():
    arguments = argparse.ArgumentParser(description=__doc__)
    arguments.add_argument('--host', required=True, type=endpoint,
                           help='Existing RDS MySQL endpoint, without a scheme or port.')
    arguments.add_argument('--ssl-ca', required=True, type=certificate_file,
                           help='Existing AWS RDS CA certificate bundle (.pem).')
    arguments.add_argument('--port', default=3306, type=valid_port)
    arguments.add_argument('--admin-user', default='admin',
                           help='RDS master account. Its password is prompted privately.')
    arguments.add_argument('--database', default='bookshelf', type=lambda value: safe_name(value, 64),
                           help='New, unused database name (default: bookshelf).')
    arguments.add_argument('--app-user', default='bookshelf_app', type=lambda value: safe_name(value, 32),
                           help='New, unused application account (default: bookshelf_app).')
    return arguments


def tls_options(arguments):
    return {
        'host': arguments.host,
        'port': arguments.port,
        # Forward slashes also keep Windows paths unambiguous in dotenv files.
        'ssl_ca': arguments.ssl_ca.as_posix(),
        'ssl_verify_cert': True,
        'ssl_verify_identity': True,
        'ssl_disabled': False,
        'charset': 'utf8mb4',
        'connection_timeout': 15,
        'buffered': True,
    }


def require_tls(connection):
    cursor = connection.cursor()
    try:
        cursor.execute("SHOW SESSION STATUS LIKE 'Ssl_cipher'")
        row = cursor.fetchone()
        if not row or not row[1]:
            raise SetupError('The server connection did not negotiate TLS. Check the RDS endpoint and CA bundle.')
    finally:
        cursor.close()


def stage_environment(environment, values, set_key):
    """Store generated credentials before DDL, alongside the original environment."""
    descriptor, filename = tempfile.mkstemp(prefix='.env.mysql-setup-', dir=environment.parent)
    os.close(descriptor)
    staged = Path(filename)
    try:
        if environment.exists():
            shutil.copyfile(environment, staged)
        for name, value in values.items():
            written, _, _ = set_key(str(staged), name, str(value), quote_mode='always')
            if not written:
                raise SetupError('Could not prepare the MySQL settings in the local .env file.')
    except BaseException:
        staged.unlink(missing_ok=True)
        raise
    return staged


def main(argv=None):
    arguments = parser().parse_args(argv)
    try:
        import mysql.connector
        from dotenv import set_key
    except ImportError:
        print('Install the project dependencies first: python -m pip install -r requirements.txt')
        return 1

    connection = cursor = staged = None
    ddl_started = False
    stage = 'connecting securely to RDS MySQL'
    try:
        admin_password = getpass(f'RDS MySQL password for {arguments.admin_user}: ')
        connection = mysql.connector.connect(
            **tls_options(arguments), user=arguments.admin_user,
            password=admin_password, autocommit=True,
        )
        admin_password = None
        require_tls(connection)
        cursor = connection.cursor()
        stage = 'checking the MySQL server and existing accounts'
        cursor.execute('SELECT VERSION(), @@default_storage_engine')
        version, engine = cursor.fetchone()
        match = re.match(r'^(\d+)\.(\d+)', version)
        if 'mariadb' in version.lower() or not match or tuple(map(int, match.groups())) < (8, 4):
            raise SetupError('Bookshelf requires RDS MySQL 8.4 or newer; choose MySQL 8.4 LTS.')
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
        app_password = 'Aa1!' + secrets.token_urlsafe(32)
        stage = 'preparing the application settings'
        staged = stage_environment(environment, {
            'MYSQL_HOST': arguments.host,
            'MYSQL_PORT': arguments.port,
            'MYSQL_DATABASE': arguments.database,
            'MYSQL_USER': arguments.app_user,
            'MYSQL_PASSWORD': app_password,
            'MYSQL_SSL_CA': arguments.ssl_ca.as_posix(),
        }, set_key)

        stage = 'creating the MySQL database'
        ddl_started = True
        cursor.execute(f'CREATE DATABASE {quote_identifier(arguments.database)} '
                       'CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs')
        stage = 'creating the application account'
        cursor.execute('CREATE USER %s@%s IDENTIFIED BY %s REQUIRE SSL',
                       (arguments.app_user, '%', app_password))
        stage = 'granting application privileges'
        cursor.execute('GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES '
                       f'ON {quote_identifier(arguments.database)}.* TO %s@%s',
                       (arguments.app_user, '%'))

        stage = 'checking the new application connection'
        check = mysql.connector.connect(
            **tls_options(arguments), user=arguments.app_user,
            password=app_password, database=arguments.database,
        )
        try:
            require_tls(check)
        finally:
            check.close()

        stage = 'saving the MySQL settings'
        staged.replace(environment)
        staged = None
        print(f'Created RDS MySQL database "{arguments.database}" and application user "{arguments.app_user}".')
        print('The generated application password is saved privately in .env; the administrator password was not saved.')
        if backup:
            print(f'Your previous .env is backed up in {backup.name}.')
        print('Existing DB_* / PG_* source settings were preserved. Both RDS connections verified TLS and the server identity.')
        print('The new database has no tables yet. Next: python tools/migrate_postgres.py --check')
        return 0
    except SetupError as exc:
        print(f'Setup stopped: {exc}')
        return 1
    except mysql.connector.Error as exc:
        # MySQL messages can contain SQL and passwords; display only its code.
        print(f'RDS MySQL setup failed while {stage} (MySQL error {exc.errno}).')
        print('Check the endpoint, security group, network route, CA bundle, administrator credentials, and account privileges.')
        return 1
    except OSError:
        print(f'Setup could not read or save a local file while {stage}. Check the project folder permissions.')
        return 1
    except (KeyboardInterrupt, EOFError):
        print('\nSetup cancelled.')
        return 1
    finally:
        for resource in (cursor, connection):
            if resource is not None:
                try:
                    resource.close()
                except mysql.connector.Error:
                    pass
        if staged is not None:
            print(f'Prepared application settings are retained in {staged.name}. The main .env was not replaced.')
        if ddl_started and staged is not None:
            print('MySQL database/account creation commits immediately. Some objects may already exist; '
                  'review them before retrying. Setup did not delete or reset any database or account.')


if __name__ == '__main__':
    raise SystemExit(main())
