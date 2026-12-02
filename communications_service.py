"""Official announcements and private, persistent student notifications."""
from contextlib import contextmanager
from datetime import timezone
import re
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from mysql.connector import Error, IntegrityError, errorcode
from audit_service import record_audit
from mysql_db import ensure_column, ensure_index, get_connection, in_clause, transaction as database_transaction


CONTRIBUTION_ON_HOLD_TITLE = 'Contribution on hold'
CONTRIBUTION_ON_HOLD_DESCRIPTION = 'was put on hold and hidden from the resource library.'


@contextmanager
def transaction():
    conn = get_connection()
    if conn is None:
        raise RuntimeError('Communications are temporarily unavailable.')
    try:
        with database_transaction(conn) as cur:
            yield cur
    finally:
        conn.close()


def create_schema(seed=True):
    with transaction() as cur:
        cur.execute('''
            CREATE TABLE IF NOT EXISTS official_announcement (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                title VARCHAR(160) NOT NULL DEFAULT '',
                body VARCHAR(2000) NOT NULL DEFAULT '',
                link_url VARCHAR(2000) NOT NULL DEFAULT '',
                active BOOLEAN NOT NULL DEFAULT FALSE,
                revision BIGINT NOT NULL DEFAULT 0,
                updated_by VARCHAR(255),
                updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
        ''')
        if seed:
            cur.execute('''INSERT INTO official_announcement (id) VALUES (1)
                ON DUPLICATE KEY UPDATE id=id''')
        cur.execute('''
            CREATE TABLE IF NOT EXISTS student_notifications (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(160) NOT NULL,
                body VARCHAR(2000) NOT NULL,
                link_url VARCHAR(2000) NOT NULL DEFAULT '',
                audience VARCHAR(20) NOT NULL CHECK (audience IN ('all', 'selected')),
                created_by VARCHAR(255) NOT NULL,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
                is_moderation BOOLEAN NOT NULL DEFAULT FALSE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
        ''')
        try:
            ensure_column(cur, 'student_notifications', 'is_moderation', 'BOOLEAN NOT NULL DEFAULT FALSE')
        except Error as exc:
            if exc.errno != errorcode.ER_DUP_FIELDNAME:
                raise
        cur.execute('''
            CREATE TABLE IF NOT EXISTS student_notification_recipients (
                notification_id BIGINT NOT NULL,
                user_id BIGINT NOT NULL,
                read_at DATETIME(6),
                PRIMARY KEY (notification_id, user_id),
                FOREIGN KEY (notification_id) REFERENCES student_notifications(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
        ''')
        ensure_index(cur, 'student_notification_recipients', 'idx_notification_inbox',
                     'user_id, notification_id DESC')
        ensure_index(cur, 'student_notification_recipients', 'idx_notification_unread',
                     'user_id, read_at')


def _utc(value):
    """MySQL DATETIME values are stored in UTC and returned without a timezone."""
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def student_exclusion(admin_emails):
    """Exclude private staff and administrators from student directories/audiences."""
    placeholders, emails = in_clause(str(email).lower() for email in admin_emails)
    clause = ' AND is_hidden_from_admin=FALSE'
    if emails:
        clause += f' AND LOWER(email) NOT IN ({placeholders})'
    return clause, emails


def valid_link(value):
    value = str(value or '').strip()
    if not value:
        return ''
    if len(value) > 2000 or any(ord(c) < 32 for c in value) or '\\' in value:
        raise ValueError('Enter a valid website link.')
    parts = urlsplit(value)
    if value.startswith('/') and not value.startswith('//'):
        return value
    if parts.scheme in ('https', 'http') and parts.hostname and not parts.username and not parts.password:
        return value
    raise ValueError('Links must start with https://, http://, or a single /.')


def content(title, body, link_url):
    title, body = str(title or '').strip(), str(body or '').strip()
    if not 1 <= len(title) <= 160 or not 1 <= len(body) <= 2000 or '\x00' in title + body:
        raise ValueError('Enter a title (up to 160 characters) and a message (up to 2,000 characters).')
    return title, body, valid_link(link_url)


def announcement(include_hidden=False):
    with transaction() as cur:
        cur.execute('SELECT title, body, link_url, active, revision FROM official_announcement WHERE id = 1')
        row = cur.fetchone()
        if row and (include_hidden or row['active']):
            row = dict(row)
            row['active'] = bool(row['active'])
            return row
        return None


def save_announcement(title, body, link_url, actor, revision):
    title, body, link_url = content(title, body, link_url)
    with transaction() as cur:
        cur.execute('''UPDATE official_announcement SET title=%s, body=%s, link_url=%s,
            active=TRUE, updated_by=%s, updated_at=CURRENT_TIMESTAMP(6), revision=revision+1
            WHERE id=1 AND revision=%s''', (title, body, link_url, actor, int(revision)))
        if cur.rowcount != 1:
            raise ValueError('The announcement changed. Reload this page before saving.')
        record_audit(cur, 'announcement.saved', actor_email=actor, target_type='announcement', target_id=1)


def remove_announcement(actor, revision):
    with transaction() as cur:
        cur.execute('''UPDATE official_announcement SET active=FALSE, revision=revision+1,
            updated_by=%s, updated_at=CURRENT_TIMESTAMP(6) WHERE id=1 AND revision=%s''',
            (actor, int(revision)))
        if cur.rowcount != 1:
            raise ValueError('The announcement changed. Reload this page before removing it.')
        record_audit(cur, 'announcement.removed', actor_email=actor, target_type='announcement', target_id=1)


def find_students(term, admin_emails):
    term = str(term or '').strip()[:200]
    pattern = '%' + term.replace('!', '!!').replace('%', '!%').replace('_', '!_') + '%'
    exclusion, emails = student_exclusion(admin_emails)
    with transaction() as cur:
        cur.execute('''SELECT id, email, COALESCE(NULLIF(preferred_name, ''), google_name, name, 'Student') AS name,
            department, semester_no FROM users WHERE is_banned=FALSE''' + exclusion + '''
            AND (LOWER(email) LIKE LOWER(%s) ESCAPE '!' OR LOWER(preferred_name) LIKE LOWER(%s) ESCAPE '!'
                 OR LOWER(google_name) LIKE LOWER(%s) ESCAPE '!' OR LOWER(name) LIKE LOWER(%s) ESCAPE '!'
                 OR LOWER(urn) LIKE LOWER(%s) ESCAPE '!' OR LOWER(crn) LIKE LOWER(%s) ESCAPE '!')
            ORDER BY id DESC LIMIT 50''', emails + tuple([pattern] * 6))
        return [dict(row) for row in cur.fetchall()]


def send_notification(title, body, link_url, audience, recipients, actor, request_key, admin_emails):
    title, body, link_url = content(title, body, link_url)
    key = str(UUID(str(request_key)))
    if audience not in ('all', 'selected'):
        raise ValueError('Choose all students or selected students.')
    try:
        ids = sorted({int(value) for value in recipients}) if audience == 'selected' else []
    except (TypeError, ValueError):
        raise ValueError('Select valid students.') from None
    if audience == 'selected' and (not ids or ids[0] <= 0 or ids[-1] > 9223372036854775807 or len(ids) > 500):
        raise ValueError('Select between 1 and 500 students.')
    with transaction() as cur:
        # A repeated form submission returns the original send; it cannot send twice.
        try:
            cur.execute('''INSERT INTO student_notifications (title, body, link_url, audience, created_by, request_key)
                VALUES (%s,%s,%s,%s,%s,%s)''', (title, body, link_url, audience, actor, key))
        except IntegrityError as exc:
            if exc.errno != 1062:
                raise
            # A competing insert waits for the first send to commit or roll back.
            # The recipient count is only read once the original send is visible.
            cur.execute('''SELECT n.id, COUNT(r.user_id) AS total FROM student_notifications n
                LEFT JOIN student_notification_recipients r ON n.id=r.notification_id
                WHERE n.request_key=%s GROUP BY n.id''', (key,))
            original = cur.fetchone()
            if original is None:
                raise
            return original['total']
        notification_id = cur.lastrowid
        exclusion, emails = student_exclusion(admin_emails)
        placeholders, recipient_ids = in_clause(ids)
        clause = f' AND id IN ({placeholders})' if audience == 'selected' else ''
        cur.execute('''INSERT INTO student_notification_recipients (notification_id, user_id)
            SELECT %s, id FROM users WHERE is_banned=FALSE''' + exclusion + clause,
            (notification_id,) + emails + recipient_ids)
        count = cur.rowcount
        if not count or (audience == 'selected' and count != len(ids)):
            raise ValueError('One or more recipients are unavailable. Refresh your selection and try again.')
        record_audit(cur, 'notification.sent', actor_email=actor, target_type='notification',
                     target_id=notification_id, scope=audience, recipient_count=count)
        return count


def add_contribution_notice(cursor, owner_email, title, body, actor_email):
    """Notify the owner with the same transaction as the moderation action."""
    email = str(owner_email or '').strip().casefold()
    if '@' not in email:
        return
    cursor.execute('SELECT id FROM users WHERE email = %s FOR SHARE', (email,))
    owner = cursor.fetchone()
    if owner is None:
        return
    cursor.execute('''INSERT INTO student_notifications
        (title, body, link_url, audience, created_by, request_key, is_moderation)
        VALUES (%s,%s,'/dashboard/contributions','selected',%s,%s,TRUE)''',
        (title, body, actor_email or 'bookshelf', str(uuid4())))
    cursor.execute('''INSERT INTO student_notification_recipients (notification_id, user_id)
        VALUES (%s,%s)''', (cursor.lastrowid, owner['id']))


def history():
    with transaction() as cur:
        cur.execute('''SELECT n.id, n.title, n.body, n.audience, n.created_at,
            COUNT(r.user_id) AS recipients, COUNT(r.read_at) AS read_count
            FROM student_notifications n LEFT JOIN student_notification_recipients r ON r.notification_id=n.id
            WHERE n.is_moderation=FALSE GROUP BY n.id ORDER BY n.id DESC LIMIT 50''')
        rows = [dict(row) for row in cur.fetchall()]
        for row in rows:
            row['created_at'] = _utc(row['created_at'])
        return rows


def inbox(user_id, before=None):
    with transaction() as cur:
        cur.execute('''SELECT COUNT(*) AS total FROM student_notification_recipients
            WHERE user_id=%s AND read_at IS NULL''', (user_id,))
        unread = cur.fetchone()['total']
        cur.execute('''SELECT n.id, n.title, n.body, n.link_url, n.created_at, r.read_at, n.is_moderation
            FROM student_notifications n JOIN student_notification_recipients r ON r.notification_id=n.id
            WHERE r.user_id=%s''' + (' AND n.id < %s' if before else '') + ' ORDER BY n.id DESC LIMIT 21',
            (user_id, before) if before else (user_id,))
        rows = [dict(row) for row in cur.fetchall()]
        for row in rows:
            is_moderation = row.pop('is_moderation')
            if is_moderation and row['title'] == 'Contribution is live':
                prefix, separator, message = row['body'].rpartition(
                    '” is now live in the resource library.\n\nReason: ')
                if separator:
                    suffix = f'\n\nMessage: {message.strip()}' if message.strip() else ''
                    row['body'] = f'{prefix}” is now live in the resource library.{suffix}'
            if is_moderation and row['title'] == 'Contribution unverified':
                row['title'] = CONTRIBUTION_ON_HOLD_TITLE
                row['body'] = re.sub(
                    r'” was unverified and hidden from the resource library\.(?=\n\nReason: |\Z)',
                    f'” {CONTRIBUTION_ON_HOLD_DESCRIPTION}', row['body'], count=1)
            row['created_at'] = _utc(row['created_at'])
            row['read_at'] = _utc(row['read_at'])
        return {'items': rows[:20], 'unread_count': unread,
                'next_before': rows[19]['id'] if len(rows) > 20 else None}


def mark_read(user_id, notification_id=None, through=None):
    with transaction() as cur:
        if notification_id is not None:
            cur.execute('''UPDATE student_notification_recipients SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP(6))
                WHERE user_id=%s AND notification_id=%s''', (user_id, notification_id))
            if cur.rowcount:
                return True
            # This also works without CLIENT_FOUND_ROWS when the row was already read.
            cur.execute('''SELECT notification_id FROM student_notification_recipients
                WHERE user_id=%s AND notification_id=%s''', (user_id, notification_id))
            return bool(cur.fetchone())
        cur.execute('''UPDATE student_notification_recipients SET read_at=CURRENT_TIMESTAMP(6)
            WHERE user_id=%s AND notification_id<=%s AND read_at IS NULL''', (user_id, through))
        return True
