"""Approximate signed-in student presence from visible website pages."""
from datetime import timezone

from communications_service import student_exclusion, transaction


def record_activity(user_id, admin_emails):
    exclusion, emails = student_exclusion(admin_emails)
    with transaction() as cur:
        cur.execute('''UPDATE users SET last_seen_at=CURRENT_TIMESTAMP(6)
            WHERE id=%s AND is_banned=FALSE''' + exclusion + '''
              AND (last_seen_at IS NULL OR last_seen_at < CURRENT_TIMESTAMP(6) - INTERVAL 30 SECOND)''',
            (user_id,) + emails)


def active_students(admin_emails):
    exclusion, emails = student_exclusion(admin_emails)
    with transaction() as cur:
        eligible = ''' FROM users WHERE is_banned=FALSE''' + exclusion + '''
            AND last_seen_at >= CURRENT_TIMESTAMP(6) - INTERVAL 5 MINUTE '''
        cur.execute('SELECT COUNT(*) AS total' + eligible, emails)
        total = cur.fetchone()['total']
        cur.execute('''SELECT id, email, COALESCE(NULLIF(preferred_name, ''), NULLIF(google_name, ''), name, 'Student') AS name,
            department, semester_no, last_seen_at''' + eligible + 'ORDER BY last_seen_at DESC, id DESC LIMIT 50',
            emails)
        items = [dict(row) for row in cur.fetchall()]
        for item in items:
            value = item['last_seen_at']
            value = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
            item['last_seen_at'] = value.isoformat()
        return {'total': total, 'items': items, 'window_minutes': 5}
