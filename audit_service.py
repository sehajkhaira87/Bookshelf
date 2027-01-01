"""Durable Bookshelf audit history, written with the audited database change."""

from collections import Counter
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
import json
import re

from flask import g, has_request_context, session

from mysql_db import decode_roles, get_connection, in_clause, transaction


PAGE_SIZE = 50
MAX_TITLE_LENGTH = 200
EVENT = re.compile(r'[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+')
CODE = re.compile(r'[a-zA-Z0-9_./-]{1,48}')
CODE_FIELDS = frozenset({
    'from_status', 'to_status', 'decision', 'category', 'outcome', 'scope',
    'badge', 'audience', 'reason_code', 'reason', 'from_badge', 'to_badge', 'notification',
})
NUMBER_FIELDS = frozenset({'recipient_count', 'warning_id', 'revision', 'file_size', 'from_points', 'to_points'})
# Names of library items and departments. Never pass messages or personal details here.
TITLE_FIELDS = frozenset({'title', 'from_title', 'to_title'})
LIST_FIELDS = frozenset({'from_roles', 'to_roles', 'previous_roles', 'new_roles', 'changed_fields'})


_shared = ContextVar('shared_audit_connection', default=None)


class AuditUnavailable(RuntimeError):
    """Audit history could not be read."""


def create_schema():
    connection = get_connection()
    if connection is None:
        raise AuditUnavailable('Could not connect to the audit database.')
    try:
        with transaction(connection, dictionary=False) as cursor:
            cursor.execute('''CREATE TABLE IF NOT EXISTS audit_events (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                occurred_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                event VARCHAR(80) NOT NULL,
                actor_id BIGINT,
                target_type VARCHAR(48),
                target_id BIGINT,
                request_id CHAR(32),
                details JSON NOT NULL,
                INDEX idx_audit_events_date (occurred_at, id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
    finally:
        connection.close()


def _positive_id(value):
    return value if type(value) is int and 0 < value <= 9223372036854775807 else None


@contextmanager
def shared_connection():
    """Run the several lookups behind one page on a single connection."""
    if _shared.get():
        yield
        return
    connection = get_connection()
    if connection is None:
        raise AuditUnavailable('Could not connect to the audit database.')
    token = _shared.set(connection)
    try:
        yield
    finally:
        _shared.reset(token)
        connection.close()


def _read(query, parameters):
    with shared_connection(), transaction(_shared.get()) as cursor:
        cursor.execute(query, parameters)
        return cursor.fetchall()


def _lookup(select, ids):
    ids = sorted({value for value in ids if _positive_id(value) is not None})
    if not ids:
        return {}
    placeholders, parameters = in_clause(ids)
    return {row['id']: row for row in _read(f'{select} IN ({placeholders})', parameters)}


def accounts(user_ids):
    """Look up who the logged account IDs belong to, without copying names into stored events."""
    people = _lookup("""SELECT id, email, TRIM(urn) AS urn, TRIM(crn) AS crn, roles, is_hidden_from_admin AS is_private,
        COALESCE(NULLIF(TRIM(preferred_name), ''), NULLIF(TRIM(google_name), ''), NULLIF(TRIM(name), '')) AS name
        FROM users WHERE id""", user_ids)
    return {user_id: {'id': user_id, 'name': 'Private account', 'is_private': True} if person['is_private']
            else {**person, 'roles': decode_roles(person['roles']) or []}
            for user_id, person in people.items()}


def item_titles(rows):
    """Look up the current titles of the library items and notices named by these events."""
    targets = {}
    for row in rows:
        targets.setdefault(row.get('target_type'), set()).add(row.get('target_id'))
    return {
        'resource': _lookup("""SELECT r.id, r.title, r.category, r.uploaded_by,
            (SELECT MIN(u.id) FROM users u WHERE u.email = LOWER(TRIM(r.uploaded_by))) AS owner_id
            FROM resources r WHERE r.id""", targets.get('resource', ())),
        'pyq': _lookup("SELECT id, CONCAT(subject_code, ' - ', subject_name) AS title, year FROM pyqs WHERE id",
                       targets.get('pyq', ())),
        'notification': _lookup('SELECT id, title FROM student_notifications WHERE id',
                                targets.get('notification', ())),
    }


def actor_id_from_session():
    if not has_request_context():
        return None
    identity = session.get('admin_user' if session.get('is_admin') else 'user') or {}
    return _positive_id(identity.get('id'))


def _resolve_actor(cursor, actor_id, actor_email):
    if _positive_id(actor_id):
        return actor_id
    if has_request_context():
        identity = session.get('admin_user' if session.get('is_admin') else 'user') or {}
        session_email = str(identity.get('email', '')).strip().casefold()
        actor_email = str(actor_email or session_email).strip().casefold()
        if actor_email == session_email and actor_id_from_session():
            return actor_id_from_session()
    if not actor_email:
        return None
    cursor.execute('SELECT id FROM users WHERE email=%s LIMIT 1', (actor_email,))
    actor = cursor.fetchone()
    return _positive_id(actor.get('id') if isinstance(actor, dict) else actor[0]) if actor else None


def _safe_details(fields):
    details = {}
    for key, value in fields.items():
        if key in CODE_FIELDS and isinstance(value, str) and CODE.fullmatch(value):
            details[key] = value
        elif key in NUMBER_FIELDS and type(value) is int and 0 <= value <= 9223372036854775807:
            details[key] = value
        elif key in TITLE_FIELDS and isinstance(value, str):
            title = ' '.join(''.join(char if char.isprintable() else ' ' for char in value).split())
            if title:
                details[key] = title[:MAX_TITLE_LENGTH]
        elif key in LIST_FIELDS and isinstance(value, (list, tuple)):
            details[key] = [item for item in value[:12] if isinstance(item, str) and CODE.fullmatch(item)]
    return details


def record_audit(cursor, event, *, actor_id=None, actor_email=None, target_type=None, target_id=None, **fields):
    """Write a successful change using the caller's transaction and explicitly approved metadata."""
    if not isinstance(event, str) or len(event) > 80 or not EVENT.fullmatch(event):
        raise ValueError('Invalid audit event name.')
    target_type = target_type if isinstance(target_type, str) and CODE.fullmatch(target_type) else None
    cursor.execute('''INSERT INTO audit_events (event, actor_id, target_type, target_id, request_id, details)
                     VALUES (%s, %s, %s, %s, %s, %s)''',
                   (event, _resolve_actor(cursor, actor_id, actor_email), target_type, _positive_id(target_id),
                    g.get('bookshelf_request_id') if has_request_context() else None,
                    json.dumps(_safe_details(fields), separators=(',', ':'))))


# Events come from two tables. A cursor names the table as well as the row because their IDs overlap.
# The college server's install script rewrites the JSON_OBJECT call for MariaDB, so keep it on one line.
ROLE_HISTORY = """(SELECT id, created_at AS occurred_at, 'user.roles_changed' AS event,
    (SELECT MIN(u.id) FROM users u WHERE u.email = user_role_changes.changed_by) AS actor_id,
    changed_by AS actor_email, 'user' AS target_type, user_id AS target_id, NULL AS request_id,
    JSON_OBJECT('previous_roles', previous_roles, 'new_roles', new_roles) AS details
    FROM user_role_changes)"""
AUDIT_EVENTS = """(SELECT id, occurred_at, event, actor_id, NULL AS actor_email, target_type, target_id,
    request_id, details FROM audit_events)"""
SOURCES = {1: AUDIT_EVENTS, 0: ROLE_HISTORY}


def _cursor(value):
    date_text, _, rest = (value or '').partition('~')
    source_text, _, row_text = rest.partition('~')
    if (len(date_text) > 32 or source_text not in ('0', '1') or not row_text.isascii()
            or not row_text.isdecimal() or len(row_text) > 19):
        raise ValueError('Invalid audit cursor.')
    timestamp = datetime.fromisoformat(date_text)
    row_id = int(row_text)
    if timestamp.tzinfo is None or timestamp.utcoffset().total_seconds() != 0 or not _positive_id(row_id):
        raise ValueError('Invalid audit cursor.')
    return timestamp.replace(tzinfo=None), int(source_text), row_id


def _search(term):
    """Match the person who acted, the person affected, or the title of an item."""
    if re.fullmatch(r'#\d{1,19}', term, re.ASCII):
        return '(e.actor_id = %s OR e.target_id = %s)', [int(term[1:])] * 2
    pattern = '%' + re.sub(r'([!%_])', r'!\1', term) + '%'

    def like(*columns):
        return ' OR '.join(f"LOWER({column}) LIKE LOWER(%s) ESCAPE '!'" for column in columns)

    # Private staff accounts stay out of searches here, as they do in the student directory.
    person = f"""is_hidden_from_admin = FALSE AND ({like("email", "COALESCE(preferred_name, '')",
        "COALESCE(google_name, name, '')", "COALESCE(urn, '')", "COALESCE(crn, '')")})"""
    condition = f"""(e.actor_id IN (SELECT id FROM users WHERE {person})
        OR (e.target_type = 'user' AND e.target_id IN (SELECT id FROM users WHERE {person}))
        OR (e.target_type = 'resource' AND e.target_id IN (SELECT id FROM resources WHERE {like('title')}
            OR LOWER(TRIM(uploaded_by)) IN (SELECT email FROM users WHERE {person})))
        OR (e.target_type = 'pyq' AND e.target_id IN (SELECT id FROM pyqs
            WHERE {like("CONCAT(subject_code, ' - ', subject_name)")}))
        OR {like("JSON_UNQUOTE(JSON_EXTRACT(e.details, '$.title'))",
                 "JSON_UNQUOTE(JSON_EXTRACT(e.details, '$.from_title'))",
                 "JSON_UNQUOTE(JSON_EXTRACT(e.details, '$.to_title'))")})"""
    return condition, [pattern] * condition.count('%s')


def _conditions(start, end, *, events=(), prefixes=(), actor_id=None, target_type='', target_id=None, search=''):
    where, params = ['e.occurred_at >= %s', 'e.occurred_at < %s'], [start, end]
    if events or prefixes:
        placeholders, names = in_clause(events)
        where.append('(' + ' OR '.join([f'e.event IN ({placeholders})', *['LEFT(e.event, %s) = %s'] * len(prefixes)]) + ')')
        params.extend(names)
        for prefix in prefixes:
            params.extend((len(prefix), prefix))
    for column, value in (('actor_id', actor_id), ('target_type', target_type), ('target_id', target_id)):
        if value:
            where.append(f'e.{column} = %s')
            params.append(value)
    if search:
        condition, values = _search(search)
        where.append(condition)
        params.extend(values)
    return where, params


def list_events(start, end, *, before=None, legacy_roles=False, limit=PAGE_SIZE, **filters):
    """Return a filtered page, newest first, with a stable cursor for the next one."""
    where, params = _conditions(start, end, **filters)
    position = _cursor(before) if before else None
    rows = []
    for source, table in SOURCES.items():
        if legacy_roles and source:
            continue
        clauses, values = list(where), list(params)
        if position:
            timestamp, last_source, last_id = position
            if source == last_source:
                clauses.append('(e.occurred_at < %s OR (e.occurred_at = %s AND e.id < %s))')
                values.extend((timestamp, timestamp, last_id))
            else:
                # Tables are read in SOURCES order when two events share a timestamp.
                clauses.append(f"e.occurred_at {'<=' if source < last_source else '<'} %s")
                values.append(timestamp)
        for row in _read(f"""SELECT e.* FROM {table} e WHERE {' AND '.join(clauses)}
                ORDER BY e.occurred_at DESC, e.id DESC LIMIT %s""", (*values, limit + 1)):
            rows.append({**row, 'source': source})
    rows.sort(key=lambda row: (row['occurred_at'], row['source'], row['id']), reverse=True)
    for row in rows:
        row['timestamp'] = row['occurred_at'].replace(tzinfo=timezone.utc).isoformat(timespec='microseconds')
        payload = row['details']
        if isinstance(payload, (str, bytes)):
            payload = json.loads(payload)
        row['details'] = _safe_details(payload) if isinstance(payload, dict) else {}
    last = rows[limit - 1] if len(rows) > limit else None
    return rows[:limit], f"{last['timestamp']}~{last['source']}~{last['id']}" if last else None


def summarize_events(start, end, *, legacy_roles=False, **filters):
    """Count matching events by name and by the accounts that performed them."""
    where, params = _conditions(start, end, **filters)
    events, actors = Counter(), Counter()
    for source, table in SOURCES.items():
        if legacy_roles and source:
            continue
        for column, totals in (('event', events), ('actor_id', actors)):
            for row in _read(f"""SELECT e.{column} AS name, COUNT(*) AS total FROM {table} e
                    WHERE {' AND '.join(where)} GROUP BY e.{column}""", params):
                totals[row['name']] += row['total']
    actors.pop(None, None)
    return {'events': dict(events), 'actors': actors.most_common()}
