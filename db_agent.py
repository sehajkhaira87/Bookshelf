"""
AGENT 2 — Database Agent
Handles all resource metadata operations in MySQL:
create table, add/get/update/delete resources.
"""

import logging
from contextlib import closing
from functools import wraps

from mysql.connector import Error, errorcode

from audit_service import record_audit
import contribution_categories
from library_search import RESOURCE_COLUMNS, place_order, search_condition
from mysql_db import connect, ensure_column, ensure_index, get_connection, in_clause, transaction


logger = logging.getLogger(__name__)

CONTRIBUTOR_NAME = """COALESCE(NULLIF(TRIM(u.preferred_name), ''),
    NULLIF(TRIM(u.google_name), ''), NULLIF(TRIM(u.name), ''))"""

DOWNLOAD_CATEGORIES = frozenset({'notes', 'assignment'})
DOWNLOAD_POINTS_SQL = '(SELECT COUNT(*) FROM resource_download_accounts d WHERE d.resource_id = resources.id)'
LIBRARY_RESOURCES = "removed_at IS NULL AND (status IS NULL OR status NOT IN ('pending', 'rejected'))"

UPLOAD_POINTS_SQL = f'''SELECT LOWER(TRIM(uploaded_by)) AS uploaded_by, COUNT(*) AS uploads
    FROM resources WHERE {LIBRARY_RESOURCES}
    GROUP BY LOWER(TRIM(uploaded_by))'''


def contribution_points(uploads, adjustment):
    # Removing uploads after an admin deduction must not leave a negative score.
    return f'GREATEST(0, COALESCE({uploads}, 0) + {adjustment})'


def _download_score_sql(points=DOWNLOAD_POINTS_SQL):
    # Fractional age gives new uploads 30 points with a 90-day half-life.
    return f"""{points} + COALESCE(30 * POW(0.5,
        GREATEST(0, TIMESTAMPDIFF(SECOND, created_at, UTC_TIMESTAMP())) / (90 * 86400e0)), 0)"""


def get_contribution_leaderboard(admin_emails):
    placeholders, excluded = in_clause(('admin', *admin_emails))
    with closing(connect()) as connection, transaction(connection) as cur:
        cur.execute(f'''WITH totals AS ({UPLOAD_POINTS_SQL}), profiles AS (
                SELECT LOWER(TRIM(email)) AS email, MIN(id) AS id
                FROM users GROUP BY LOWER(TRIM(email))
            ), scores AS (
                SELECT p.id, p.email, {contribution_points('t.uploads', 'a.points_adjustment')} AS points
                FROM profiles p JOIN users a ON a.id = p.id
                LEFT JOIN totals t ON t.uploaded_by = p.email
            )
            SELECT RANK() OVER (ORDER BY r.points DESC) AS place, r.points, r.email AS uploaded_by, u.id AS user_id,
                   {CONTRIBUTOR_NAME} AS contributor_name,
                   NULLIF(TRIM(u.department), '') AS department, u.semester_no, u.crn, u.banner,
                   COALESCE(s.best_days, 0) AS best_streak
            FROM scores r JOIN users u ON u.id = r.id
            LEFT JOIN student_streaks s ON s.user_id = u.id
            WHERE r.points > 0 AND r.email NOT IN ({placeholders})
            ORDER BY r.points DESC, contributor_name, u.id''', excluded)
        return cur.fetchall()


def get_contribution_history(admin_emails):
    """Return the database time and every upload with the facts that badges and holding times need."""
    fields = ('id', 'email', 'branch', 'semester', 'subject_name', 'status', 'created_at', 'removed_at')
    excluded = {'admin', *admin_emails}
    with closing(connect()) as connection, transaction(connection, dictionary=False) as cur:
        cur.execute('''SELECT id, LOWER(TRIM(uploaded_by)), branch, semester, subject_name,
                   COALESCE(status, 'verified'), created_at, removed_at FROM resources''')
        uploads = [dict(zip(fields, row)) for row in cur.fetchall()]
        cur.execute("""SELECT target_id, MIN(occurred_at) FROM audit_events
            WHERE event = 'resource.approval_decided' AND target_type = 'resource' GROUP BY target_id""")
        decided = dict(cur.fetchall())
        cur.execute('SELECT resource_id, COUNT(*) FROM resource_download_accounts GROUP BY resource_id')
        downloads = dict(cur.fetchall())
        # Opening your own upload does not count as helping someone.
        cur.execute("""SELECT r.id FROM resources r JOIN users u ON u.email = LOWER(TRIM(r.uploaded_by))
            JOIN resource_download_accounts d ON d.resource_id = r.id AND d.user_id = u.id""")
        own = {resource_id for resource_id, in cur.fetchall()}
        cur.execute('SELECT LOWER(TRIM(email)) FROM users')
        students = {email for email, in cur.fetchall()} - excluded
        cur.execute('SELECT UTC_TIMESTAMP(6)')
        now, = cur.fetchone()
    for upload in uploads:
        upload['decided_at'] = decided.get(upload['id'])
        upload['downloads'] = downloads.get(upload['id'], 0) - (upload['id'] in own)
        upload['is_student'] = upload['email'] in students
    return now, uploads


class ResourceLibraryUnavailable(RuntimeError):
    """A resource listing could not be read."""


def _recover_resource_listing(read):
    @wraps(read)
    def wrapped(*args, **kwargs):
        for attempt in range(2):
            try:
                return read(*args, **kwargs)
            except Error as error:
                missing_column = (error.errno == errorcode.ER_BAD_FIELD_ERROR
                                  and any(field in error.msg for field in ('pinned_at', 'download_count')))
                missing_table = (error.errno == errorcode.ER_NO_SUCH_TABLE
                                 and 'resource_download_accounts' in error.msg)
                if attempt or not (missing_column or missing_table):
                    raise ResourceLibraryUnavailable('Could not read the resource library.') from error
                # The read has closed its transaction before the upgrade takes metadata locks.
                logger.warning('Applying a missed resource schema upgrade before retrying the listing')
                if not create_resources_table():
                    raise ResourceLibraryUnavailable('Could not upgrade the resource library.') from error
    return wrapped


@_recover_resource_listing
def get_resource_catalogue(category, branch=None, semester=None, search='', page=1):
    """Read a fresh, paginated student catalogue from verified uploads."""
    if category not in {'notes', 'assignment', 'book', 'mst'}:
        raise ValueError('Invalid resource category.')
    where = ['category = %s', 'status = %s', 'removed_at IS NULL']
    params = [category, 'verified']
    if branch == 'as':
        # The old first-year dashboard linked to semesters 1 and 2 across branches.
        where.append('(branch = %s OR semester IN (1, 2))')
        params.append(branch)
    elif branch:
        where.append('branch = %s')
        params.append(branch)
    if semester and branch != 'as':
        where.append('semester = %s')
        params.append(int(semester))
        if not branch:
            where.append("branch <> 'as'")
    if search:
        condition, values = search_condition(search, 'resources', RESOURCE_COLUMNS,
                                             branch_column='branch', semester_column='semester')
        where.append(condition)
        params.extend(values)
    clause = ' WHERE ' + ' AND '.join(where)
    ranking_fields = ''
    sort_columns = ['created_at', 'id']
    if category in DOWNLOAD_CATEGORIES:
        ranking_fields += f', {_download_score_sql()} AS download_score'
        sort_columns.insert(0, 'download_score')
    if category == 'notes':
        ranking_fields += ', pinned_at'
        sort_columns.insert(0, 'pinned_at')
    page_order = ', '.join(f'{column} DESC' for column in sort_columns)
    result_order = ', '.join(f'r.{column} DESC' for column in sort_columns)
    requested_place, place_values = place_order(search) if search else ('', [])
    if requested_place:
        # A semester or department typed in the search comes before pins and downloads.
        ranking_fields += f', {requested_place} AS requested_place'
        page_order = 'requested_place DESC, ' + page_order
        result_order = 'r.requested_place DESC, ' + result_order
    conn = get_connection()
    if conn is None:
        raise ResourceLibraryUnavailable('The resource library is unavailable.')
    try:
        with transaction(conn) as cur:
            cur.execute('SELECT COUNT(*) AS total FROM resources' + clause, params)
            total = cur.fetchone()['total']
            cur.execute(f'''SELECT r.*, {CONTRIBUTOR_NAME} AS contributor_name,
                    DATE(CONVERT_TZ(r.created_at, '+00:00', '+05:30')) AS upload_date,
                    NULLIF(TRIM(u.urn), '') AS contributor_urn,
                    CASE WHEN u.is_banned=FALSE THEN u.contributor_badge END AS contributor_badge
                FROM (SELECT id, title, category, branch, semester, subject_name,
                          blob_url, file_name, file_size, created_at, uploaded_by{ranking_fields}
                      FROM resources {clause}
                      ORDER BY {page_order} LIMIT 50 OFFSET %s) r
                LEFT JOIN users u ON u.id = (
                    SELECT MIN(profile.id) FROM users profile
                    WHERE LOWER(TRIM(profile.email)) = LOWER(TRIM(r.uploaded_by))
                )
                ORDER BY {result_order}''',
                [*place_values, *params, (page - 1) * 50])
            return [dict(row) for row in cur.fetchall()], total
    finally:
        conn.close()


def create_resources_table(*, seed=True):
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
            download_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
            pinned_at DATETIME(6),
            status VARCHAR(20) DEFAULT 'verified',
            uploaded_by VARCHAR(255) DEFAULT 'admin',
            subject_name VARCHAR(255),
            created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
            verification_reason VARCHAR(1000),
            removed_at DATETIME(6),
            removal_requested_at DATETIME(6),
            removal_reason VARCHAR(1000),
            removal_declined_at DATETIME(6),
            INDEX idx_resources_approval_queue (status, removed_at, created_at, id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs""")
            for name, definition in (
                ('download_count', 'BIGINT UNSIGNED NOT NULL DEFAULT 0'),
                ('pinned_at', 'DATETIME(6)'),
                ('verification_reason', 'VARCHAR(1000)'),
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
            try:
                ensure_index(cur, 'resources', 'idx_resources_approval_queue', 'status, removed_at, created_at, id')
            except Error as error:
                if error.errno != errorcode.ER_DUP_KEYNAME:
                    raise
            cur.execute("""SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.columns
                WHERE table_schema=DATABASE() AND table_name='resources' AND column_name='uploaded_by'""")
            if cur.fetchone()[0] < 255:
                cur.execute("ALTER TABLE resources MODIFY COLUMN uploaded_by VARCHAR(255) DEFAULT 'admin'")
            cur.execute("""CREATE TABLE IF NOT EXISTS resource_download_accounts (
                resource_id BIGINT NOT NULL,
                user_id BIGINT NOT NULL,
                PRIMARY KEY (resource_id, user_id),
                FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB""")
            contribution_categories.create_schema(cur, seed=seed)
        return True

    except Exception:
        logger.exception('Could not initialize the resource catalogue')
        return False
    finally:
        conn.close()


def add_resource(title, category, branch, semester, blob_url,
                 file_name=None, file_size=None, status="verified",
                 uploaded_by="admin", subject_name=None, *, student_upload=False):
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
            if student_upload:
                contribution_categories.require_enabled_at_save(cur, category)
            cur.execute(insert_query, (
                title, category, branch, int(semester), blob_url,
                file_name, file_size, status, uploaded_by, subject_name
            ))
            resource_id = cur.lastrowid
            record_audit(cur, 'resource.uploaded', actor_email=uploaded_by, target_type='resource',
                         target_id=resource_id, category=category, to_status=status)
        return resource_id

    except contribution_categories.UploadsPaused:
        raise
    except Exception:
        logger.exception('Could not save the resource record')
        return None
    finally:
        conn.close()


def record_resource_download(resource_id, user_id, email=''):
    """Count a download and credit an active account once, in the same transaction."""
    with closing(connect()) as conn, transaction(conn, dictionary=False) as cur:
        cur.execute("""UPDATE resources SET download_count = download_count + 1
            WHERE id = %s AND category IN ('notes', 'assignment')
              AND status = 'verified' AND removed_at IS NULL""", (resource_id,))
        if not cur.rowcount:
            return False
        if user_id is not None or email:
            cur.execute("""INSERT INTO resource_download_accounts (resource_id, user_id)
                SELECT %s, id FROM users WHERE is_banned = FALSE
                    AND (id = %s OR (%s IS NULL AND email = %s))
                ON DUPLICATE KEY UPDATE user_id = resource_download_accounts.user_id""",
                (resource_id, user_id, user_id, email))
    return True


def set_note_pin(resource_id, pinned, actor_email):
    """Set a note's pin and log the change once, even if the form is retried."""
    with closing(connect()) as conn, transaction(conn) as cur:
        cur.execute("""SELECT pinned_at, status FROM resources
            WHERE id = %s AND category = 'notes' AND removed_at IS NULL FOR UPDATE""", (resource_id,))
        note = cur.fetchone()
        if not note or (pinned and note['status'] != 'verified'):
            return False
        if (note['pinned_at'] is not None) != pinned:
            cur.execute("UPDATE resources SET pinned_at = IF(%s, UTC_TIMESTAMP(6), NULL) WHERE id = %s",
                        (pinned, resource_id))
            record_audit(cur, 'resource.pinned' if pinned else 'resource.unpinned', actor_email=actor_email,
                         target_type='resource', target_id=resource_id, category='notes')
    return True


@_recover_resource_listing
def get_resources(category=None, branch=None, semester=None, status=None, *, limit=None, admin_library=False):
    """Fetch matching resources or raise ResourceLibraryUnavailable on a database failure."""
    conn = get_connection()
    if not conn:
        raise ResourceLibraryUnavailable('The resource library is unavailable.')

    try:
        fields = 'id, title, category, branch, semester, blob_url, file_name, file_size, status, uploaded_by, subject_name, created_at'
        if admin_library:
            fields += f', pinned_at, download_count, {DOWNLOAD_POINTS_SQL} AS download_points'
        query = f'SELECT {fields} FROM resources WHERE {LIBRARY_RESOURCES}'
        params = []

        if category:
            query += " AND category = %s"
            params.append(category)
        if branch == 'as':
            query += ' AND (branch = %s OR semester IN (1, 2))'
            params.append(branch)
        elif branch:
            query += " AND branch = %s"
            params.append(branch)
        if semester and branch != 'as':
            query += " AND semester = %s"
            try:
                params.append(int(semester))
            except (TypeError, ValueError):
                return []
            if not branch:
                query += " AND branch <> 'as'"
        if status:
            query += " AND status = %s"
            params.append(status)

        ordering = ''
        if admin_library or category in DOWNLOAD_CATEGORIES:
            score = _download_score_sql('download_points' if admin_library else DOWNLOAD_POINTS_SQL)
            ordering = f'{score} DESC, '
        if admin_library or category == 'notes':
            ordering = 'pinned_at DESC, ' + ordering
        query += f' ORDER BY {ordering}created_at DESC, id DESC'
        if limit is not None:
            query += " LIMIT %s"
            params.append(limit)

        with transaction(conn) as cur:
            cur.execute(query, params)
            rows = cur.fetchall()

        for row in rows:
            if row['created_at']:
                row['created_at'] = str(row['created_at'])
        return rows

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
            cur.execute(f'SELECT COUNT(*) FROM resources WHERE {LIBRARY_RESOURCES}')
            total = cur.fetchone()[0]

            cur.execute(f'SELECT category, COUNT(*) FROM resources WHERE {LIBRARY_RESOURCES} GROUP BY category')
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
