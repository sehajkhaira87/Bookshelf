"""
AGENT 2 — Database Agent
Handles all resource metadata operations in MySQL:
create table, add/get/update/delete resources.
"""

import logging

from mysql.connector import Error, errorcode

from audit_service import record_audit
from mysql_db import ensure_column, get_connection, transaction


logger = logging.getLogger(__name__)


def get_resource_catalogue(category, branch=None, semester=None, search='', page=1):
    """Read a fresh, paginated student catalogue from verified uploads."""
    if category not in {'notes', 'assignment', 'book', 'mst'}:
        raise ValueError('Invalid resource category.')
    where = ['category = %s', 'status = %s', 'removed_at IS NULL']
    params = [category, 'verified']
    if branch:
        where.append('branch = %s')
        params.append(branch)
    if semester:
        where.append('semester = %s')
        params.append(int(semester))
    if search:
        term = '%' + search.replace('=', '==').replace('%', '=%').replace('_', '=_') + '%'
        where.append("(LOWER(title) LIKE LOWER(%s) ESCAPE '=' OR LOWER(subject_name) LIKE LOWER(%s) ESCAPE '=')")
        params.extend([term, term])
    clause = ' WHERE ' + ' AND '.join(where)
    conn = get_connection()
    if conn is None:
        raise RuntimeError('The resource library is unavailable.')
    try:
        with transaction(conn) as cur:
            cur.execute('SELECT COUNT(*) AS total FROM resources' + clause, params)
            total = cur.fetchone()['total']
            cur.execute('''SELECT id, title, category, branch, semester, subject_name,
                blob_url, file_name, file_size, created_at, uploaded_by,
                (SELECT COALESCE(NULLIF(TRIM(u.preferred_name), ''),
                                 NULLIF(TRIM(u.google_name), ''),
                                 NULLIF(TRIM(u.name), ''))
                 FROM users u
                 WHERE LOWER(TRIM(u.email)) = LOWER(TRIM(resources.uploaded_by))
                 ORDER BY u.id LIMIT 1) AS contributor_name,
                (SELECT u.contributor_badge FROM users u
                 WHERE LOWER(TRIM(u.email)) = LOWER(TRIM(resources.uploaded_by))
                   AND u.is_banned=FALSE
                 ORDER BY u.id LIMIT 1) AS contributor_badge
                FROM resources''' + clause +
                ' ORDER BY created_at DESC, id DESC LIMIT 50 OFFSET %s',
                [*params, (page - 1) * 50])
            return [dict(row) for row in cur.fetchall()], total
    finally:
        conn.close()


def create_resources_table():
    """Create the resource catalogue and migrate contribution history fields."""
    conn = get_connection()
    if not conn:
        return False

    try:
        with transaction(conn, dictionary=False) as cur:
            cur.execute("""CREATE TABLE IF NOT EXISTS resources (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            title VARCHAR(500) NOT NULL,
            category VARCHAR(50) NOT NULL,
            branch VARCHAR(50) NOT NULL,
            semester INTEGER NOT NULL,
            blob_url TEXT NOT NULL,
            file_name VARCHAR(500),
            file_size BIGINT,
            status VARCHAR(20) DEFAULT 'verified',
            uploaded_by VARCHAR(255) DEFAULT 'admin',
            subject_name VARCHAR(255),
            created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
            removed_at DATETIME(6),
            removal_requested_at DATETIME(6),
            removal_reason VARCHAR(1000),
            removal_declined_at DATETIME(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs""")
            for name, definition in (
                ('removed_at', 'DATETIME(6)'),
                ('removal_requested_at', 'DATETIME(6)'),
                ('removal_reason', 'VARCHAR(1000)'),
                ('removal_declined_at', 'DATETIME(6)'),
            ):
                try:
                    ensure_column(cur, 'resources', name, definition)
                except Error as error:
                    # Another worker may have added the column during startup.
                    if error.errno != errorcode.ER_DUP_FIELDNAME:
                        raise
            cur.execute("""SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.columns
                WHERE table_schema=DATABASE() AND table_name='resources' AND column_name='uploaded_by'""")
            if cur.fetchone()[0] < 255:
                cur.execute("ALTER TABLE resources MODIFY COLUMN uploaded_by VARCHAR(255) DEFAULT 'admin'")
        return True

    except Exception:
        logger.exception('Could not initialize the resource catalogue')
        return False
    finally:
        conn.close()


def add_resource(title, category, branch, semester, blob_url,
                 file_name=None, file_size=None, status="verified",
                 uploaded_by="admin", subject_name=None):
    """
    Inserts a new resource record into the database.

    Returns:
        The new resource ID on success, None on failure.
    """
    conn = get_connection()
    if not conn:
        return None

    try:
        insert_query = """
        INSERT INTO resources 
            (title, category, branch, semester, blob_url, 
             file_name, file_size, status, uploaded_by, subject_name)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        with transaction(conn, dictionary=False) as cur:
            cur.execute(insert_query, (
                title, category, branch, int(semester), blob_url,
                file_name, file_size, status, uploaded_by, subject_name
            ))
            resource_id = cur.lastrowid
            record_audit(cur, 'resource.uploaded', actor_email=uploaded_by, target_type='resource',
                         target_id=resource_id, category=category, to_status=status)
        return resource_id

    except Exception:
        logger.exception('Could not save the resource record')
        return None
    finally:
        conn.close()


def get_resources(category=None, branch=None, semester=None, status=None, *, limit=None):
    """
    Fetches resources with optional filters.

    Returns:
        List of resource dicts, or empty list on failure.
    """
    conn = get_connection()
    if not conn:
        return []

    try:
        query = "SELECT id, title, category, branch, semester, blob_url, file_name, file_size, status, uploaded_by, subject_name, created_at FROM resources WHERE removed_at IS NULL"
        params = []

        if category:
            query += " AND category = %s"
            params.append(category)
        if branch:
            query += " AND branch = %s"
            params.append(branch)
        if semester:
            query += " AND semester = %s"
            params.append(int(semester))
        if status:
            query += " AND status = %s"
            params.append(status)

        query += " ORDER BY created_at DESC"
        if limit is not None:
            query += " LIMIT %s"
            params.append(limit)

        with transaction(conn, dictionary=False) as cur:
            cur.execute(query, params)
            rows = cur.fetchall()

        resources = []
        for row in rows:
            resources.append({
                "id": row[0],
                "title": row[1],
                "category": row[2],
                "branch": row[3],
                "semester": row[4],
                "blob_url": row[5],
                "file_name": row[6],
                "file_size": row[7],
                "status": row[8],
                "uploaded_by": row[9],
                "subject_name": row[10],
                "created_at": str(row[11]) if row[11] else None,
            })

        return resources

    except Exception:
        logger.exception('Could not load resources')
        return []
    finally:
        conn.close()


def get_resource_by_id(resource_id):
    """
    Fetches a single resource by its ID.

    Returns:
        Resource dict or None.
    """
    conn = get_connection()
    if not conn:
        return None

    try:
        with transaction(conn, dictionary=False) as cur:
            cur.execute(
                "SELECT id, title, category, branch, semester, blob_url, file_name, file_size, status, uploaded_by, subject_name, created_at FROM resources WHERE id = %s AND removed_at IS NULL",
                (resource_id,)
            )
            row = cur.fetchone()

        if not row:
            return None

        return {
            "id": row[0],
            "title": row[1],
            "category": row[2],
            "branch": row[3],
            "semester": row[4],
            "blob_url": row[5],
            "file_name": row[6],
            "file_size": row[7],
            "status": row[8],
            "uploaded_by": row[9],
            "subject_name": row[10],
            "created_at": str(row[11]) if row[11] else None,
        }

    except Exception:
        logger.exception('Could not load a resource record')
        return None
    finally:
        conn.close()


def update_resource_status(resource_id, new_status):
    """Set an explicit resource status and return whether it could be saved."""
    if new_status not in ("verified", "unverified"):
        return False

    from contribution_service import ContributionUnavailable, set_resource_status

    try:
        return set_resource_status(resource_id, new_status)
    except ContributionUnavailable:
        logger.exception('Could not update resource status for %s', resource_id)
        return False


def delete_resource(resource_id):
    """
    Deletes a resource record from the database.

    Returns:
        The blob_url of the deleted resource (for cleanup), or None on failure.
    """
    conn = get_connection()
    if not conn:
        return None

    try:
        with transaction(conn, dictionary=False) as cur:
            # Lock the record while obtaining its blob URL for Azure cleanup.
            cur.execute("SELECT blob_url FROM resources WHERE id = %s FOR UPDATE", (resource_id,))
            row = cur.fetchone()
            if not row:
                print(f"[DBAgent] Resource {resource_id} not found.")
                return None
            blob_url = row[0]
            cur.execute("DELETE FROM resources WHERE id = %s", (resource_id,))
        print(f"[DBAgent] Resource {resource_id} deleted from database.")
        return blob_url

    except Exception as e:
        print(f"[DBAgent] Error deleting resource: {e}")
        return None
    finally:
        conn.close()


def get_resource_stats():
    """
    Returns aggregate stats for the admin dashboard.

    Returns:
        Dict with total counts by category and status.
    """
    conn = get_connection()
    if not conn:
        return {}

    try:
        with transaction(conn, dictionary=False) as cur:
            cur.execute("SELECT COUNT(*) FROM resources WHERE removed_at IS NULL")
            total = cur.fetchone()[0]

            cur.execute("SELECT category, COUNT(*) FROM resources WHERE removed_at IS NULL GROUP BY category")
            by_category = dict(cur.fetchall())

            cur.execute("SELECT status, COUNT(*) FROM resources WHERE removed_at IS NULL GROUP BY status")
            by_status = dict(cur.fetchall())

        return {
            "total": total,
            "by_category": by_category,
            "by_status": by_status,
        }

    except Exception:
        logger.exception('Could not load resource statistics')
        return {}
    finally:
        conn.close()
