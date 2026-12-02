"""Category permissions for student resource uploads."""
from contextlib import closing

from audit_service import record_audit
from mysql_db import connect, transaction


CATEGORY_LABELS = {'notes': 'Study Notes', 'assignment': 'Assignments', 'book': 'Books', 'mst': 'MST Papers'}


class UploadsPaused(ValueError):
    def __init__(self, category):
        super().__init__(f'Student uploads are paused for {CATEGORY_LABELS[category]}.')


def create_schema(cursor, *, seed):
    cursor.execute('''CREATE TABLE IF NOT EXISTS student_upload_categories (
        category VARCHAR(50) PRIMARY KEY,
        enabled BOOLEAN NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
    if seed:
        for category in CATEGORY_LABELS:
            cursor.execute('''INSERT INTO student_upload_categories (category, enabled)
                VALUES (%s, %s) ON DUPLICATE KEY UPDATE category = student_upload_categories.category''',
                (category, category != 'book'))


def get_settings():
    with closing(connect()) as connection, transaction(connection, dictionary=False) as cursor:
        cursor.execute('SELECT category, enabled FROM student_upload_categories')
        settings = {category: bool(enabled) for category, enabled in cursor.fetchall()}
        if not CATEGORY_LABELS.keys() <= settings.keys():
            raise RuntimeError('The upload categories have not been initialized.')
        return settings


def set_enabled(category, enabled, actor_email):
    if category not in CATEGORY_LABELS or type(enabled) is not bool:
        raise ValueError('Invalid upload category setting.')
    with closing(connect()) as connection, transaction(connection, dictionary=False) as cursor:
        cursor.execute('SELECT enabled FROM student_upload_categories WHERE category = %s FOR UPDATE', (category,))
        row = cursor.fetchone()
        if row is None:
            raise RuntimeError('The upload category has not been initialized.')
        if bool(row[0]) != enabled:
            cursor.execute('UPDATE student_upload_categories SET enabled = %s WHERE category = %s', (enabled, category))
            record_audit(cursor, 'resource.upload_policy_changed', actor_email=actor_email,
                         category=category, to_status='open' if enabled else 'paused')


def require_enabled_at_save(cursor, category):
    # Serialize the resource insert with a pause made while its file was uploading.
    cursor.execute('SELECT enabled FROM student_upload_categories WHERE category = %s FOR SHARE', (category,))
    row = cursor.fetchone()
    if row is None or not row[0]:
        raise UploadsPaused(category)
