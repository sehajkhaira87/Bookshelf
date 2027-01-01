"""Shared PYQ catalogue in the application's MySQL database."""
from contextlib import ExitStack
import hashlib
from datetime import date

from mysql.connector import IntegrityError
from audit_service import record_audit
from database import get_connection
from library_search import PYQ_COLUMNS, search_condition
from mysql_db import ensure_column, ensure_index, transaction


def query(sql, parameters=(), one=False, inserted_id=False, *, audit_event=None, actor_email=None, target_id=None,
          **details):
    """Read rows or execute a write in a committed MySQL transaction.

    Writes normally return the affected-row count; inserts can request the new ID.
    """
    conn = get_connection()
    if conn is None:
        raise RuntimeError("The PYQ database is unavailable.")
    try:
        with transaction(conn) as cur:
            cur.execute(sql, parameters)
            if cur.description:
                return cur.fetchone() if one else cur.fetchall()
            result = cur.lastrowid if inserted_id else cur.rowcount
            if result and audit_event:
                record_audit(cur, audit_event, actor_email=actor_email,
                             target_type='pyq', target_id=result if inserted_id else target_id, **details)
            return result
    finally:
        conn.close()


def create_pyq_schema():
    conn = get_connection()
    if conn is None:
        raise RuntimeError("The PYQ database is unavailable.")
    try:
        with transaction(conn, dictionary=False) as cur:
            cur.execute("""
        CREATE TABLE IF NOT EXISTS pyqs (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            subject_code VARCHAR(100) NOT NULL,
            subject_name VARCHAR(255) NOT NULL,
            year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 9999),
            blob_url TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            file_size BIGINT NOT NULL CHECK (file_size > 0),
            file_hash CHAR(64) NOT NULL UNIQUE,
            import_source_key VARCHAR(255) DEFAULT NULL,
            uploaded_by VARCHAR(255) NOT NULL,
            created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
            """)
            ensure_index(cur, "pyqs", "idx_pyqs_year_id", "year DESC, id DESC")
            ensure_index(cur, "pyqs", "idx_pyqs_subject_code", "subject_code")
            ensure_column(cur, "pyqs", "updated_at",
                          "DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)")
            ensure_column(cur, "pyqs", "import_source_key", "VARCHAR(255) DEFAULT NULL")
            ensure_index(cur, "pyqs", "idx_pyqs_import_source", "import_source_key", unique=True)
    finally:
        conn.close()


def validate_metadata(subject_code, subject_name, year):
    code = str(subject_code or '').strip()
    name = str(subject_name or '').strip()
    try:
        year = int(year)
    except (ValueError, TypeError):
        raise ValueError("Enter a valid exam year.")
    if not 1900 <= year <= date.today().year + 1:
        raise ValueError("Enter a valid exam year.")
    if not code or len(code) > 100 or not name or len(name) > 255:
        raise ValueError("Subject code and subject name are required (maximum 100 and 255 characters).")
    return code, name, year


def fingerprint(stream):
    stream.seek(0)
    digest = hashlib.sha256()
    size = 0
    header = stream.read(1024)
    if b'%PDF-' not in header:
        raise ValueError("Only PDF files are accepted.")
    stream.seek(0)
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        size += len(chunk)
        if size > 50 * 1024 * 1024:
            raise ValueError("PDFs must be 50 MB or smaller.")
        digest.update(chunk)
    stream.seek(0)
    return digest.hexdigest(), size


def import_pdf(stream, filename, subject_code, subject_name, year, actor):
    from storage_agent import upload_file, delete_file
    code, name, year = validate_metadata(subject_code, subject_name, year)
    if not filename.lower().endswith('.pdf'):
        raise ValueError("Only PDF files are accepted.")
    digest, size = fingerprint(stream)
    existing = query('SELECT id FROM pyqs WHERE file_hash = %s', (digest,), one=True)
    if existing:
        return existing['id'], False
    result = upload_file(stream, filename, 'pyq')
    if not result or not result.get('blob_url'):
        raise RuntimeError("The PDF could not be saved to storage.")
    url = result['blob_url']
    try:
        paper_id = query("""INSERT INTO pyqs
            (subject_code, subject_name, year, blob_url, original_filename,
             file_size, file_hash, uploaded_by)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
            (code, name, year, url, filename, size, digest, actor), inserted_id=True,
            audit_event='pyq.uploaded', actor_email=actor, title=f'{code} - {name}')
    except IntegrityError as exc:
        if exc.errno == 1062:
            # Another uploader may save the same hash after the first SELECT.
            # Keep that record, remove this upload, and report the duplicate.
            if not delete_file(url):
                raise RuntimeError("Duplicate detected and file cleanup failed.") from exc
            return None, False
        if not delete_file(url):
            raise RuntimeError("Database save and file cleanup both failed.") from exc
        raise
    except Exception as error:
        # A lost connection can prevent the client from seeing a successful commit.
        try:
            saved = query('SELECT id, blob_url FROM pyqs WHERE file_hash = %s', (digest,), one=True)
        except Exception:
            raise RuntimeError("Could not confirm the database save. The PDF was retained in storage.") from error
        if saved and saved['blob_url'] == url:
            return int(saved['id']), True
        if not delete_file(url):
            raise RuntimeError("Database save and file cleanup both failed.") from error
        if saved:
            return int(saved['id']), False
        raise
    return int(paper_id), True


def list_pyqs(search='', year=None, page=1):
    conditions, params = [], []
    if search:
        condition, values = search_condition(search, 'pyqs', PYQ_COLUMNS, year_column='year')
        conditions.append(condition)
        params.extend(values)
    if year:
        conditions.append('year = %s')
        params.append(year)
    where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
    total = query('SELECT COUNT(*) AS total FROM pyqs' + where, params, one=True)['total']
    rows = query("SELECT *, CONCAT(subject_code, ' - ', subject_name) AS title FROM pyqs" +
                 where + ' ORDER BY year DESC, id DESC LIMIT 50 OFFSET %s',
                 [*params, (page - 1) * 50])
    return rows, total


def get_pyq_summary():
    """Read the shared archive, including papers saved by the independent uploader."""
    rows = query('SELECT year, COUNT(*) AS total FROM pyqs GROUP BY year ORDER BY year DESC')
    years = [row['year'] for row in rows]
    return {'total': sum(row['total'] for row in rows), 'years': years,
            'oldest_year': min(years) if years else None,
            'newest_year': max(years) if years else None}


def rename_pyq(paper_id, subject_name, expected_name):
    """Rename one paper without changing its file, code, year or import identity."""
    name = ' '.join(str(subject_name or '').split())
    if not name or len(name) > 255 or any(ord(character) < 32 for character in name):
        raise ValueError('Enter a subject name between 1 and 255 characters.')
    row = query('''UPDATE pyqs SET subject_name=%s, updated_at=CURRENT_TIMESTAMP
        WHERE id=%s AND CAST(subject_name AS BINARY)=CAST(%s AS BINARY)''',
        (name, paper_id, expected_name), audit_event='pyq.renamed', target_id=paper_id,
        from_title=expected_name, to_title=name)
    return bool(row)


class PaperStorageError(RuntimeError):
    """A paper's file could not be removed from storage."""


def delete_pyq(paper_id):
    from storage_agent import remove_file

    conn = get_connection()
    if conn is None:
        raise RuntimeError('The PYQ database is unavailable.')
    try:
        with ExitStack() as staged, transaction(conn) as cur:
            cur.execute("""SELECT blob_url, CONCAT(subject_code, ' - ', subject_name) AS title
                FROM pyqs WHERE id=%s FOR UPDATE""", (paper_id,))
            paper = cur.fetchone()
            if not paper:
                return False
            cur.execute('DELETE FROM pyqs WHERE id=%s', (paper_id,))
            record_audit(cur, 'pyq.deleted', target_type='pyq', target_id=paper_id, title=paper['title'])
            staged.enter_context(remove_file(paper['blob_url']))
            return True
    except OSError as error:
        raise PaperStorageError('File removal failed. The paper is available for another attempt.') from error
    finally:
        conn.close()
