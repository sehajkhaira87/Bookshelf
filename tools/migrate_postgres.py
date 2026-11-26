"""Copy a read-only PostgreSQL snapshot into an empty Bookshelf MySQL database.

The default command only checks connections and inventories. Use --copy to write
an exclusive local backup, import all known tables, and verify every copied value
before committing. Azure objects are not downloaded: their stored URLs are copied.
"""
from __future__ import annotations

import argparse
import base64
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import hashlib
import json
import math
import os
from pathlib import Path
import sys
from uuid import UUID, uuid4

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Parent tables precede their children. Every dynamic identifier is checked
# against this inventory before it can become part of an SQL statement.
TABLE_COLUMNS = {
    "users": (
        "id", "email", "name", "google_name", "preferred_name", "department",
        "urn", "crn", "semester_no", "profile_completed", "is_banned", "banned_at",
        "created_at", "updated_at", "password_hash", "role", "roles",
        "contributor_badge", "last_seen_at",
    ),
    "resources": (
        "id", "title", "category", "branch", "semester", "blob_url", "file_name",
        "file_size", "status", "uploaded_by", "subject_name", "created_at",
    ),
    "pyqs": (
        "id", "subject_code", "subject_name", "year", "blob_url", "original_filename",
        "file_size", "file_hash", "uploaded_by", "created_at", "updated_at", "import_source_key",
    ),
    "site_departments": ("code", "name", "icon", "created_by", "created_at", "icon_png"),
    "user_role_changes": (
        "id", "user_id", "previous_role", "new_role", "changed_by", "created_at",
        "previous_roles", "new_roles",
    ),
    "site_appearance": (
        "id", "dashboard_title", "dashboard_subtitle", "banner_text", "palette",
        "card_shape", "density", "revision", "updated_by", "updated_at", "snowfall_enabled", "pyq_preview_enabled",
    ),
    "official_announcement": (
        "id", "title", "body", "link_url", "active", "revision", "updated_by", "updated_at",
    ),
    "student_notifications": (
        "id", "title", "body", "link_url", "audience", "created_by", "created_at", "request_key",
    ),
    "student_notification_recipients": ("notification_id", "user_id", "read_at"),
    "user_warnings": (
        "id", "user_id", "message", "created_by", "created_at", "acknowledged_at",
    ),
}
PRIMARY_KEYS = {table: ("id",) for table in TABLE_COLUMNS}
PRIMARY_KEYS["site_departments"] = ("code",)
PRIMARY_KEYS["student_notification_recipients"] = ("notification_id", "user_id")
TARGET_ONLY_TABLES = frozenset({"audit_events", "ldap_account_links", "student_upload_categories", "resource_download_accounts"})
ROLE_COLUMNS = {
    "users": {"roles": "role"},
    "user_role_changes": {"previous_roles": "previous_role", "new_roles": "new_role"},
}
STAFF_ROLES = {"notification_head", "user_manager", "ui_editor"}
BATCH_SIZE = 250


class MigrationError(RuntimeError):
    """An actionable migration problem, safe to display without credentials."""


def _quote(table, column=None, postgres=False):
    if not postgres and column is None and table in TARGET_ONLY_TABLES:
        return f"`{table}`"
    if table not in TABLE_COLUMNS or (column is not None and column not in TABLE_COLUMNS[table]):
        raise MigrationError("An unrecognized table or column cannot be copied.")
    delimiter = '"' if postgres else '`'
    return delimiter + (column if column is not None else table) + delimiter


def _dict_rows(cursor):
    names = [item[0] for item in cursor.description]
    return [dict(row) if isinstance(row, dict) else dict(zip(names, row))
            for row in cursor.fetchall()]


def prepare_source(connection):
    """Pin a read-only, repeatable snapshot; no source row is ever written."""
    connection.set_session(readonly=True, isolation_level="REPEATABLE READ", autocommit=False)
    cursor = connection.cursor()
    try:
        cursor.execute("SET TIME ZONE 'UTC'")
    finally:
        cursor.close()


def source_inventory(connection):
    cursor = connection.cursor()
    try:
        cursor.execute("""SELECT table_name FROM information_schema.tables
            WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name""")
        tables = [row["table_name"] for row in _dict_rows(cursor)]
        unknown = sorted(set(tables) - TABLE_COLUMNS.keys())
        if unknown:
            raise MigrationError("Unknown public source tables: " + ", ".join(unknown) +
                                 ". Add an explicit mapping before migration.")
        if not tables:
            raise MigrationError("The source has no public Bookshelf tables. Check PG_DATABASE/DB_NAME.")
        cursor.execute("""SELECT table_name, column_name, data_type, udt_name
            FROM information_schema.columns WHERE table_schema='public'
            ORDER BY table_name, ordinal_position""")
        inventory = {table: {"columns": [], "types": {}} for table in TABLE_COLUMNS if table in tables}
        for row in _dict_rows(cursor):
            table, column = row["table_name"], row["column_name"]
            if table not in inventory:  # Views are not base tables and are not imported.
                continue
            if column not in TABLE_COLUMNS[table]:
                raise MigrationError(f"Unknown source column {table}.{column}; add a mapping before migration.")
            inventory[table]["columns"].append(column)
            inventory[table]["types"][column] = {
                "data_type": row["data_type"], "udt_name": row["udt_name"],
            }
        for table, info in inventory.items():
            if not set(PRIMARY_KEYS[table]).issubset(info["columns"]):
                raise MigrationError(f"Source {table} is missing its primary-key columns.")
            cursor.execute(f"SELECT COUNT(*) FROM public.{_quote(table, postgres=True)}")
            info["count"] = int(cursor.fetchone()[0])
        return inventory
    finally:
        cursor.close()


def target_inventory(connection):
    cursor = connection.cursor(dictionary=True, buffered=True)
    try:
        cursor.execute("""SELECT table_name AS table_name FROM information_schema.tables
            WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name""")
        tables = [row["table_name"] for row in _dict_rows(cursor)]
        unknown = sorted(set(tables) - TABLE_COLUMNS.keys() - TARGET_ONLY_TABLES)
        if unknown:
            raise MigrationError("Use a dedicated MySQL target: it contains unrelated tables " + ", ".join(unknown) + ".")
        cursor.execute("""SELECT table_name AS table_name, column_name AS column_name,
            data_type AS data_type, is_nullable AS is_nullable,
            column_default AS column_default, extra AS extra
            FROM information_schema.columns WHERE table_schema=DATABASE()
            ORDER BY table_name, ordinal_position""")
        inventory = {table: {} for table in tables}
        for row in _dict_rows(cursor):
            if row["table_name"] in inventory:
                inventory[row["table_name"]][row["column_name"]] = row
        return inventory
    finally:
        cursor.close()


def require_empty_target(connection, inventory):
    cursor = connection.cursor(buffered=True)
    try:
        for table in inventory:
            cursor.execute(f"SELECT COUNT(*) FROM {_quote(table)}")
            if int(cursor.fetchone()[0]):
                raise MigrationError(f"MySQL table {table} contains data. Choose a new empty target database.")
    finally:
        cursor.close()


def serialize_value(value):
    """Tag snapshot values so dates, bytes, decimals and arrays can be restored."""
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "bool", "value": value}
    if isinstance(value, int):
        return {"type": "int", "value": value}
    if isinstance(value, float):
        return {"type": "float", "value": repr(value)}
    if isinstance(value, str):
        return {"type": "str", "value": value}
    if isinstance(value, datetime):
        return {"type": "datetime", "value": value.isoformat()}
    if isinstance(value, date):
        return {"type": "date", "value": value.isoformat()}
    if isinstance(value, time):
        return {"type": "time", "value": value.isoformat()}
    if isinstance(value, timedelta):
        return {"type": "timedelta", "value": value // timedelta(microseconds=1)}
    if isinstance(value, Decimal):
        return {"type": "decimal", "value": str(value)}
    if isinstance(value, UUID):
        return {"type": "uuid", "value": str(value)}
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"type": "bytes", "value": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, (list, tuple)):
        return {"type": "array", "value": [serialize_value(item) for item in value]}
    if isinstance(value, dict):
        return {"type": "object", "value": {key: serialize_value(item) for key, item in value.items()}}
    raise MigrationError("The snapshot contains an unsupported Python value type: " + type(value).__name__)


def deserialize_value(tag):
    kind, value = tag["type"], tag.get("value")
    decoders = {
        "null": lambda: None, "bool": lambda: bool(value), "int": lambda: int(value),
        "float": lambda: float(value), "str": lambda: value,
        "datetime": lambda: datetime.fromisoformat(value), "date": lambda: date.fromisoformat(value),
        "time": lambda: time.fromisoformat(value), "timedelta": lambda: timedelta(microseconds=value),
        "decimal": lambda: Decimal(value), "uuid": lambda: UUID(value),
        "bytes": lambda: base64.b64decode(value, validate=True),
        "array": lambda: [deserialize_value(item) for item in value],
        "object": lambda: {key: deserialize_value(item) for key, item in value.items()},
    }
    if kind not in decoders:
        raise MigrationError("The snapshot contains an unsupported type tag.")
    return decoders[kind]()


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def create_snapshot(connection, inventory, backup_dir):
    backup_dir = Path(backup_dir)
    try:
        backup_dir.mkdir(parents=True, exist_ok=False)
    except FileExistsError as exc:
        raise MigrationError("The backup directory already exists. Choose a new directory; backups are never overwritten.") from exc
    manifest = {
        "format": "bookshelf-postgres-snapshot-v1", "created_at": datetime.now(timezone.utc).isoformat(),
        "source_schema": "public", "source_read_only": True, "tables": {},
        "note": "Azure URLs and metadata are backed up; external Azure files are not downloaded.",
    }
    cursor = connection.cursor()
    try:
        for table, info in inventory.items():
            columns = ", ".join(_quote(table, column, postgres=True) for column in info["columns"])
            order = ", ".join(_quote(table, column, postgres=True) for column in PRIMARY_KEYS[table])
            cursor.execute(f"SELECT {columns} FROM public.{_quote(table, postgres=True)} ORDER BY {order}")
            digest, count = hashlib.sha256(), 0
            path = backup_dir / (table + ".ndjson")
            with path.open("xb") as handle:
                while True:
                    rows = cursor.fetchmany(BATCH_SIZE)
                    if not rows:
                        break
                    for row in rows:
                        row = dict(row) if isinstance(row, dict) else dict(zip(info["columns"], row))
                        payload = (_json({column: serialize_value(row[column]) for column in info["columns"]}) + "\n").encode("utf-8")
                        handle.write(payload)
                        digest.update(payload)
                        count += 1
            if count != info["count"]:
                raise MigrationError(f"Source count changed inside the snapshot for {table}; no data was imported.")
            manifest["tables"][table] = {
                **info, "count": count, "file": path.name, "sha256": digest.hexdigest(),
            }
        with (backup_dir / "manifest.json").open("x", encoding="utf-8") as handle:
            json.dump(manifest, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
    finally:
        cursor.close()
    return manifest


def _roles(value, legacy_role):
    if value is None:
        return [legacy_role] if legacy_role in STAFF_ROLES else []
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError as exc:
            raise MigrationError("A source role array is malformed. Repair it explicitly before migration.") from exc
    if not isinstance(value, (list, tuple)):
        raise MigrationError("A source role array is malformed. Repair it explicitly before migration.")
    return list(value)


def mapped_columns(table, source_info, target_info):
    if table not in TABLE_COLUMNS:
        raise MigrationError("An unknown table cannot be mapped.")
    columns = list(source_info["columns"])
    for column in ROLE_COLUMNS.get(table, {}):
        if column not in columns:
            columns.append(column)
    missing = set(columns) - target_info.keys()
    if missing:
        raise MigrationError(f"MySQL {table} is missing columns: " + ", ".join(sorted(missing)) + ". Initialize the current schema first.")
    for column, metadata in target_info.items():
        if column in columns:
            continue
        extra = str(metadata.get("extra") or "").lower()
        if metadata["is_nullable"] == "NO" and metadata["column_default"] is None and "generated" not in extra and "auto_increment" not in extra:
            raise MigrationError(f"Source {table} is missing required target column {column}; add an explicit mapping.")
    return columns


def map_row(table, row, columns, target_info):
    row = dict(row)
    for column, legacy in ROLE_COLUMNS.get(table, {}).items():
        row[column] = _roles(row.get(column), row.get(legacy))
    mapped = []
    for column in columns:
        value = row[column]
        if table == "pyqs" and column == "import_source_key" and value is not None:
            if not isinstance(value, str) or len(value) > 255:
                raise MigrationError("Source pyqs.import_source_key must be text of at most 255 characters; "
                                     "extend the target column before migrating. No import key was truncated.")
        if isinstance(value, datetime) and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        elif isinstance(value, (memoryview, bytearray)):
            value = bytes(value)
        elif isinstance(value, UUID):
            value = str(value)
        elif isinstance(value, bool):
            value = int(value)
        if target_info[column]["data_type"].lower() == "json" and value is not None:
            # PostgreSQL arrays and JSON values become an explicit JSON document.
            value = _json(value)
        if isinstance(value, float) and not math.isfinite(value):
            raise MigrationError(f"Source {table}.{column} contains a non-finite number MySQL cannot preserve.")
        mapped.append(value)
    return tuple(mapped)


class _RowDigest:
    """An order-independent digest of all row values, with bounded memory."""
    def __init__(self):
        self.count = 0
        self.total = 0

    def add(self, values, columns, metadata):
        canonical = []
        for column, value in zip(columns, values):
            if metadata[column]["data_type"].lower() == "json" and isinstance(value, (str, bytes, bytearray)):
                value = json.loads(value)
            if isinstance(value, (memoryview, bytearray)):
                value = bytes(value)
            if isinstance(value, bool):
                value = int(value)
            canonical.append(serialize_value(value))
        row_hash = hashlib.sha512(_json(canonical).encode("utf-8")).digest()
        self.total = (self.total + int.from_bytes(row_hash, "big")) % (1 << 512)
        self.count += 1

    def hexdigest(self):
        return hashlib.sha256(str(self.count).encode("ascii") + b":" + self.total.to_bytes(64, "big")).hexdigest()


def copy_snapshot(target_connection, manifest, backup_dir, target_info):
    """Insert and verify one whole snapshot, then commit once or roll it all back."""
    backup_dir = Path(backup_dir)
    unknown = set(manifest.get("tables", {})) - TABLE_COLUMNS.keys()
    if unknown or manifest.get("format") != "bookshelf-postgres-snapshot-v1":
        raise MigrationError("The snapshot format or table inventory is not supported.")
    target_connection.rollback()  # Finish this tool's metadata reads before BEGIN.
    target_connection.start_transaction(isolation_level="SERIALIZABLE")
    cursor = target_connection.cursor(buffered=True)
    results = {}
    try:
        require_empty_target(target_connection, target_info)
        for table in TABLE_COLUMNS:
            if table not in manifest["tables"]:
                continue
            info = manifest["tables"][table]
            if info.get("file") != table + ".ndjson":
                raise MigrationError("The snapshot contains an invalid backup filename.")
            if table not in target_info:
                raise MigrationError(f"MySQL {table} does not exist. Initialize the schema with seed=False first.")
            columns = mapped_columns(table, info, target_info[table])
            column_sql = ", ".join(_quote(table, column) for column in columns)
            insert = f"INSERT INTO {_quote(table)} ({column_sql}) VALUES ({', '.join(['%s'] * len(columns))})"
            expected, file_digest, batch = _RowDigest(), hashlib.sha256(), []
            with (backup_dir / info["file"]).open("rb") as handle:
                for line in handle:
                    file_digest.update(line)
                    row = {key: deserialize_value(tag) for key, tag in json.loads(line).items()}
                    values = map_row(table, row, columns, target_info[table])
                    expected.add(values, columns, target_info[table])
                    batch.append(values)
                    if len(batch) >= BATCH_SIZE:
                        cursor.executemany(insert, batch)
                        batch.clear()
                if batch:
                    cursor.executemany(insert, batch)
            if file_digest.hexdigest() != info["sha256"] or expected.count != info["count"]:
                raise MigrationError(f"Backup integrity verification failed for {table}; the import was rolled back.")
            cursor.execute(f"SELECT {column_sql} FROM {_quote(table)}")
            actual = _RowDigest()
            while True:
                rows = cursor.fetchmany(BATCH_SIZE)
                if not rows:
                    break
                for row in rows:
                    values = tuple(row[column] for column in columns) if isinstance(row, dict) else row
                    actual.add(values, columns, target_info[table])
            if expected.count != actual.count or expected.hexdigest() != actual.hexdigest():
                raise MigrationError(f"Full-value verification failed for {table}; the import was rolled back.")
            results[table] = {"count": actual.count, "columns": columns, "value_sha256": actual.hexdigest()}
        target_connection.commit()
    except BaseException as exc:
        target_connection.rollback()
        if isinstance(exc, MigrationError) or not isinstance(exc, Exception):
            raise
        code = getattr(exc, "errno", None)
        detail = f" (MySQL error {code})" if code else ""
        raise MigrationError("Import failed" + detail + "; all target inserts were rolled back. The PostgreSQL source and backup are preserved.") from exc
    finally:
        cursor.close()
    return results


def migrate(source_connection, target_connection, backup_dir):
    """Public integration API: caller supplies an initialized, empty MySQL target.

    Connections remain open. No schema or seed operations happen in this function.
    The source snapshot transaction is released with rollback after use.
    """
    if getattr(target_connection, "in_transaction", False):
        raise MigrationError("Start migration with a MySQL connection that has no active transaction.")
    prepare_source(source_connection)
    try:
        inventory = source_inventory(source_connection)
        target_info = target_inventory(target_connection)
        require_empty_target(target_connection, target_info)
        for table, info in inventory.items():
            if table not in target_info:
                raise MigrationError(f"MySQL {table} is missing. Initialize its schema with seed=False first.")
            mapped_columns(table, info, target_info[table])
        manifest = create_snapshot(source_connection, inventory, backup_dir)
        verification = copy_snapshot(target_connection, manifest, backup_dir, target_info)
        receipt = {"committed_at": datetime.now(timezone.utc).isoformat(), "tables": verification}
        try:
            with (Path(backup_dir) / "verification.json").open("x", encoding="utf-8") as handle:
                json.dump(receipt, handle, indent=2)
                handle.write("\n")
        except OSError:
            receipt["warning"] = "Import committed and verified, but verification.json could not be written. Preserve the snapshot directory."
        return {"backup_dir": str(Path(backup_dir).resolve()), **receipt}
    except BaseException:
        target_connection.rollback()
        raise
    finally:
        source_connection.rollback()


def source_options(source_env):
    from dotenv import dotenv_values
    source_env = Path(source_env)
    if not source_env.is_file():
        raise MigrationError("The source environment file does not exist. Supply --source-env with your PostgreSQL .env backup.")
    values = dotenv_values(source_env)

    def value(pg_name, old_name=None, default=None):
        result = os.environ.get(pg_name)
        if result is None:
            result = values.get(pg_name)
        if result is None and old_name:
            result = values.get(old_name)
        return default if result is None else result

    database = value("PG_DATABASE", "DB_NAME") or value("PG_DBNAME")
    user = value("PG_USER", "DB_USER")
    if not database or not user:
        raise MigrationError("Configure source PG_DATABASE/PG_USER or original DB_NAME/DB_USER in --source-env.")
    try:
        port = int(value("PG_PORT", "DB_PORT", "5432"))
    except ValueError as exc:
        raise MigrationError("The PostgreSQL source port must be a number.") from exc
    return {
        "host": value("PG_HOST", "DB_HOST", "127.0.0.1"), "port": port,
        "user": user, "password": value("PG_PASSWORD", "DB_PASSWORD", ""), "dbname": database,
        "sslmode": value("PG_SSLMODE", "DB_SSLMODE", "prefer"), "connect_timeout": 15,
        "application_name": "bookshelf_mysql_migration",
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Check connections and table inventory without changing schemas (default).")
    mode.add_argument("--copy", action="store_true", help="Initialize an empty target schema, back up PostgreSQL, then copy and verify all rows.")
    parser.add_argument("--source-env", type=Path, default=ROOT / ".env", help="Original PostgreSQL environment file; PG_* variables override its DB_* values.")
    parser.add_argument("--backup-dir", type=Path, help="New snapshot directory, which must not already exist (default: output/migration/<UTC timestamp>).")
    args = parser.parse_args(argv)
    source = target = None
    try:
        try:
            import psycopg2
        except ImportError as exc:
            raise MigrationError("Install the one-time migration driver: python -m pip install -r requirements-migration.txt") from exc
        from mysql_db import connect
        options = source_options(args.source_env)
        try:
            source = psycopg2.connect(**options)
        except Exception as exc:
            raise MigrationError("PostgreSQL connection failed. Check the source PG_* / DB_* settings and server connectivity.") from exc
        try:
            target = connect()
        except Exception as exc:
            raise MigrationError("MySQL connection failed. Complete setup_mysql.py and check MYSQL_* settings and the local service.") from exc
        prepare_source(source)
        inventory = source_inventory(source)
        target_info = target_inventory(target)
        require_empty_target(target, target_info)
        print("Read-only PostgreSQL snapshot inventory:")
        for table, info in inventory.items():
            print(f"  {table}: {info['count']} rows, {len(info['columns'])} columns")
        source.rollback()
        target.rollback()
        if not args.copy:
            print("Check complete. No schema or data was changed. Use --copy when ready to import into this empty MySQL target.")
            return 0
        target.close()
        target = None
        from init_db import initialize_schema
        initialize_schema(seed=False)
        target = connect()
        backup_dir = args.backup_dir or ROOT / "output" / "migration" / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + "-" + uuid4().hex[:8])
        result = migrate(source, target, backup_dir)
        print("All copied values and counts verified; MySQL transaction committed.")
        print("Snapshot and verification receipt: " + result["backup_dir"])
        if "warning" in result:
            print(result["warning"])
        print("Azure files remain in Azure; their existing URLs were copied.")
        print("Missing default settings/departments can be seeded separately; imported rows were not modified.")
        return 0
    except MigrationError as exc:
        print("Migration stopped: " + str(exc), file=sys.stderr)
        return 1
    except Exception:
        print("Migration stopped. Check configuration, dependencies, schema compatibility, and writable backup storage. No source data was changed.", file=sys.stderr)
        return 1
    finally:
        if source is not None:
            source.close()
        if target is not None:
            target.close()


if __name__ == "__main__":
    raise SystemExit(main())
