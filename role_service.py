"""Administrator-only role assignment and audit persistence."""
import json

from database import get_connection
from mysql_db import decode_roles, ensure_column, ensure_index, transaction
from role_access import normalize_email


ROLE_ORDER = ('notification_head', 'user_manager', 'ui_editor')


class RoleServiceError(RuntimeError):
    pass


def _connection():
    connection = get_connection()
    if connection is None:
        raise RoleServiceError('Role assignments are temporarily unavailable.')
    return connection


def create_schema():
    connection = _connection()
    try:
        with transaction(connection, dictionary=False) as cursor:
            cursor.execute('''CREATE TABLE IF NOT EXISTS user_role_changes (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                user_id BIGINT NOT NULL,
                previous_role VARCHAR(32) NOT NULL,
                new_role VARCHAR(32) NOT NULL,
                changed_by VARCHAR(255) NOT NULL,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                previous_roles JSON NOT NULL DEFAULT (JSON_ARRAY()),
                new_roles JSON NOT NULL DEFAULT (JSON_ARRAY()),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
            ensure_column(cursor, 'user_role_changes', 'previous_roles', 'JSON')
            ensure_column(cursor, 'user_role_changes', 'new_roles', 'JSON')
            ensure_index(cursor, 'user_role_changes', 'idx_user_role_changes_date', 'created_at, id')
            cursor.execute('''UPDATE user_role_changes SET previous_roles = CASE
                WHEN previous_role IN ('notification_head', 'user_manager', 'ui_editor')
                    THEN JSON_ARRAY(previous_role) ELSE JSON_ARRAY() END
                WHERE previous_roles IS NULL''')
            cursor.execute('''UPDATE user_role_changes SET new_roles = CASE
                WHEN new_role IN ('notification_head', 'user_manager', 'ui_editor')
                    THEN JSON_ARRAY(new_role) ELSE JSON_ARRAY() END
                WHERE new_roles IS NULL''')
            cursor.execute('''ALTER TABLE user_role_changes MODIFY COLUMN
                previous_roles JSON NOT NULL DEFAULT (JSON_ARRAY())''')
            cursor.execute('''ALTER TABLE user_role_changes MODIFY COLUMN
                new_roles JSON NOT NULL DEFAULT (JSON_ARRAY())''')
    except Exception as exc:
        raise RoleServiceError('Could not initialize role assignments.') from exc
    finally:
        connection.close()


def _selected_roles(roles):
    if not isinstance(roles, (list, tuple)) or any(
            not isinstance(role, str) or role not in ROLE_ORDER for role in roles):
        raise ValueError('Choose only the available staff roles, or clear all roles for a student account.')
    return [role for role in ROLE_ORDER if role in roles]


def assign_roles(user_id, roles, actor_email, admin_emails):
    """Replace the complete role set atomically; an empty set revokes staff access."""
    selected = _selected_roles(roles)
    if isinstance(user_id, (bool, float)):
        raise ValueError('A valid user ID is required.')
    try:
        user_id = int(user_id)
    except (TypeError, ValueError) as exc:
        raise ValueError('A valid user ID is required.') from exc
    if not 0 < user_id <= 9223372036854775807:
        raise ValueError('A valid user ID is required.')
    admins = {normalize_email(email) for email in admin_emails}
    actor_email = normalize_email(actor_email)
    if not actor_email or actor_email not in admins:
        raise ValueError('Only an administrator can assign roles.')
    connection = _connection()
    try:
        with transaction(connection, dictionary=False) as cursor:
            cursor.execute('SELECT email, role, roles, is_banned FROM users WHERE id=%s FOR UPDATE', (user_id,))
            row = cursor.fetchone()
            if not row:
                return False
            email, previous, previous_roles, banned = row
            previous_roles = decode_roles(previous_roles)
            _selected_roles(previous_roles)
            previous_roles = list(previous_roles)
            if normalize_email(email) in admins:
                raise ValueError('Administrator access is managed by the administrator allowlist.')
            if banned and selected:
                raise ValueError('Restore this account before assigning a staff role.')
            primary = selected[0] if selected else 'student'
            if previous_roles == selected and previous == primary:
                return True
            cursor.execute('UPDATE users SET roles=%s, role=%s, updated_at=CURRENT_TIMESTAMP WHERE id=%s',
                           (json.dumps(selected), primary, user_id))
            if previous_roles != selected:
                cursor.execute('''INSERT INTO user_role_changes
                    (user_id, previous_role, new_role, changed_by, previous_roles, new_roles)
                    VALUES (%s, %s, %s, %s, %s, %s)''',
                    (user_id, previous, primary, actor_email, json.dumps(previous_roles), json.dumps(selected)))
        return True
    except ValueError:
        raise
    except Exception as exc:
        raise RoleServiceError('The roles could not be saved. Please try again.') from exc
    finally:
        connection.close()


def assign_role(user_id, role, actor_email, admin_emails):
    """Compatibility entry point for callers assigning one role at a time."""
    return assign_roles(user_id, [] if role == 'student' else [role], actor_email, admin_emails)
