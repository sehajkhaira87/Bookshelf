"""Durable Bookshelf audit history, written with the audited database change."""

from datetime import datetime, timezone
import json
import re

from flask import g, has_request_context, session

from mysql_db import get_connection, in_clause, transaction


PAGE_SIZE = 50
EVENT = re.compile(r'[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+')
CODE = re.compile(r'[a-zA-Z0-9_./-]{1,48}')
CODE_FIELDS = frozenset({
    'from_status', 'to_status', 'decision', 'category', 'outcome', 'scope',
    'badge', 'audience', 'reason_code', 'reason', 'from_badge', 'to_badge', 'notification',
})
NUMBER_FIELDS = frozenset({'recipient_count', 'warning_id', 'revision', 'file_size'})
LIST_FIELDS = frozenset({'from_roles', 'to_roles', 'previous_roles', 'new_roles', 'changed_fields'})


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


def actor_urns(actor_ids):
    """Look up URNs for one page of logs without adding them to stored events."""
    ids = sorted({actor_id for actor_id in actor_ids if _positive_id(actor_id) is not None})
    if not ids:
        return {}
    connection = get_connection()
    if connection is None:
        return {}
    try:
        placeholders, parameters = in_clause(ids)
        with transaction(connection) as cursor:
            cursor.execute(f'SELECT id, TRIM(urn) AS urn FROM users WHERE id IN ({placeholders})', parameters)
            return {row['id']: row['urn'] for row in cursor.fetchall() if row['urn']}
    finally:
        connection.close()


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


def _cursor(value):
    date_text, separator, row_text = (value or '').partition('~')
    if len(date_text) > 32 or not separator or not row_text.isascii() or not row_text.isdecimal() or len(row_text) > 19:
        raise ValueError('Invalid audit cursor.')
    timestamp = datetime.fromisoformat(date_text)
    row_id = int(row_text)
    if timestamp.tzinfo is None or timestamp.utcoffset().total_seconds() != 0 or not _positive_id(row_id):
        raise ValueError('Invalid audit cursor.')
    return timestamp.replace(tzinfo=None), row_id


def list_events(start, end, *, before=None, legacy_roles=False, event='', actor_id=None, target_id=None):
    """Return a date-filtered page ordered newest first with a stable keyset cursor."""
    date_column = 'created_at' if legacy_roles else 'occurred_at'
    where = f'{date_column} >= %s AND {date_column} < %s'
    params = [start, end]
    if before:
        timestamp, row_id = _cursor(before)
        where += f' AND ({date_column} < %s OR ({date_column} = %s AND id < %s))'
        params.extend((timestamp, timestamp, row_id))
    if target_id:
        where += ' AND user_id = %s' if legacy_roles else ' AND target_id = %s'
        params.append(target_id)
    if actor_id:
        where += ' AND changed_by = (SELECT email FROM users WHERE id=%s)' if legacy_roles else ' AND actor_id = %s'
        params.append(actor_id)
    if event and not legacy_roles:
        where += ' AND event = %s'
        params.append(event)
    if legacy_roles:
        query = f'''SELECT id, created_at AS occurred_at, 'user.roles_changed' AS event,
                    (SELECT id FROM users WHERE email = user_role_changes.changed_by LIMIT 1) AS actor_id,
                    'user' AS target_type, user_id AS target_id, NULL AS request_id,
                    JSON_OBJECT('previous_roles', previous_roles, 'new_roles', new_roles) AS details
                    FROM user_role_changes WHERE {where}'''
    else:
        query = f'''SELECT id, occurred_at, event, actor_id, target_type, target_id, request_id, details
                    FROM audit_events WHERE {where}'''
    connection = get_connection()
    if connection is None:
        raise AuditUnavailable('Could not connect to the audit database.')
    try:
        with transaction(connection) as cursor:
            cursor.execute(query + f' ORDER BY {date_column} DESC, id DESC LIMIT %s', (*params, PAGE_SIZE + 1))
            rows = cursor.fetchall()
    finally:
        connection.close()
    for row in rows:
        row['timestamp'] = row['occurred_at'].replace(tzinfo=timezone.utc).isoformat(timespec='microseconds')
        payload = row['details']
        if isinstance(payload, str):
            payload = json.loads(payload)
        row['details'] = _safe_details(payload) if isinstance(payload, dict) else {}
    next_cursor = f"{rows[PAGE_SIZE - 1]['timestamp']}~{rows[PAGE_SIZE - 1]['id']}" if len(rows) > PAGE_SIZE else None
    return rows[:PAGE_SIZE], next_cursor
