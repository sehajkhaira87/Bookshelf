"""MySQL connections and small SQL helpers shared by all Bookshelf services."""
from contextlib import contextmanager
import json
import logging
import os
import re

import mysql.connector
from mysql.connector.constants import ClientFlag
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)
IDENTIFIER = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')


def connection_options():
    """Prefer MYSQL_*; legacy DB_* is accepted only with DB_ENGINE=mysql.

    This prevents an old PostgreSQL .env from being used as a MySQL target.
    Environment variables are read on each connection so setup/tests can supply
    credentials without reloading modules.
    """
    legacy = os.getenv('DB_ENGINE', '').lower() == 'mysql'

    def setting(name, old_name, default=None):
        value = os.getenv(name)
        if value is None and legacy:
            value = os.getenv(old_name)
        return default if value is None else value

    user = setting('MYSQL_USER', 'DB_USER')
    database = setting('MYSQL_DATABASE', 'DB_NAME')
    if not user or not database:
        raise ValueError('Configure MYSQL_USER and MYSQL_DATABASE using setup_mysql.py first.')
    options = dict(
        host=setting('MYSQL_HOST', 'DB_HOST', '127.0.0.1'),
        port=int(setting('MYSQL_PORT', 'DB_PORT', '3306')),
        user=user,
        password=setting('MYSQL_PASSWORD', 'DB_PASSWORD', ''),
        database=database,
        charset='utf8mb4',
        collation='utf8mb4_0900_as_cs',
        time_zone='+00:00',
        autocommit=False,
        buffered=True,
        connection_timeout=10,
        # UPDATE returns matched rows, including a row whose values are unchanged.
        client_flags=[ClientFlag.FOUND_ROWS],
    )
    ca = os.getenv('MYSQL_SSL_CA')
    if ca:
        options.update(ssl_ca=ca, ssl_verify_cert=True, ssl_verify_identity=True)
    return options


def connect():
    """Connect or raise; command-line tools need errors instead of silent failure."""
    return mysql.connector.connect(**connection_options())


def get_connection():
    """Connect for application services, preserving their unavailable-DB contract."""
    try:
        return connect()
    except (mysql.connector.Error, ValueError):
        # Avoid logging connection arguments or passwords.
        logger.error('MySQL is unavailable. Check MYSQL_* configuration and the MySQL service.')
        return None


@contextmanager
def transaction(connection, dictionary=True):
    """Commit related changes together; roll them back if any operation fails."""
    cursor = connection.cursor(dictionary=dictionary, buffered=True)
    try:
        yield cursor
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
    finally:
        cursor.close()


def quote_identifier(value):
    if not IDENTIFIER.fullmatch(value):
        raise ValueError('Invalid SQL identifier.')
    return '`' + value + '`'


def ensure_column(cursor, table, name, definition):
    """MySQL has no ADD COLUMN IF NOT EXISTS: inspect metadata before altering."""
    cursor.execute('''SELECT COUNT(*) FROM information_schema.columns
        WHERE table_schema=DATABASE() AND table_name=%s AND column_name=%s''', (table, name))
    row = cursor.fetchone()
    count = next(iter(row.values())) if isinstance(row, dict) else row[0]
    if not count:
        cursor.execute(f'ALTER TABLE {quote_identifier(table)} ADD COLUMN {quote_identifier(name)} {definition}')


def ensure_index(cursor, table, name, columns, *, unique=False):
    """Create a missing index; a requested unique index must enforce uniqueness."""
    cursor.execute('''SELECT COUNT(*) FROM information_schema.statistics
        WHERE table_schema=DATABASE() AND table_name=%s AND index_name=%s''', (table, name))
    row = cursor.fetchone()
    count = next(iter(row.values())) if isinstance(row, dict) else row[0]
    if not count:
        kind = 'UNIQUE ' if unique else ''
        cursor.execute(f'CREATE {kind}INDEX {quote_identifier(name)} ON {quote_identifier(table)} ({columns})')
    elif unique:
        cursor.execute('''SELECT COUNT(*) FROM information_schema.statistics
            WHERE table_schema=DATABASE() AND table_name=%s AND index_name=%s
            AND non_unique=1''', (table, name))
        row = cursor.fetchone()
        non_unique = next(iter(row.values())) if isinstance(row, dict) else row[0]
        if non_unique:
            raise ValueError(f'Existing index {name} must be unique before continuing.')


def in_clause(values):
    """Return parameter placeholders and values; empty IN lists match nothing.

    Callers must omit NOT IN entirely for an empty exclusion list.
    """
    values = tuple(values)
    return ', '.join(['%s'] * len(values)) or 'NULL', values


def decode_roles(value):
    """Decode MySQL JSON without turning corrupt/null grants into student access."""
    if isinstance(value, (str, bytes, bytearray)):
        try:
            value = json.loads(value)
        except (ValueError, TypeError, UnicodeDecodeError):
            return None
    return value if isinstance(value, list) else None
