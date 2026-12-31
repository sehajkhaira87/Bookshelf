"""Database operations used by the admin user-management panel.

This module deliberately contains no Flask-specific behavior. Routes are expected
to translate ``AdminUserServiceError`` into an admin-facing flash message while
``AdminUserValidationError`` represents invalid form input.
"""

from __future__ import annotations

from typing import Any

from audit_service import record_audit
from database import get_connection
from db_agent import UPLOAD_POINTS_SQL, contribution_points
from mysql_db import decode_roles, ensure_column, ensure_index, in_clause, transaction


MAX_SEARCH_LENGTH = 200
MAX_WARNING_LENGTH = 2_000
MAX_WARNING_ACTOR_LENGTH = 255
DEFAULT_USER_LIMIT = 100
MAX_USER_LIMIT = 500
MAX_POINTS_CHANGE = 1_000


class AdminUserServiceError(RuntimeError):
    """Raised when an admin-user database operation cannot be completed."""


class AdminUserValidationError(ValueError):
    """Raised when admin-provided moderation data is invalid."""


def _positive_user_id(user_id: Any) -> int:
    if isinstance(user_id, bool):
        raise AdminUserValidationError("A valid user ID is required.")

    try:
        parsed_user_id = int(user_id)
    except (TypeError, ValueError) as exc:
        raise AdminUserValidationError("A valid user ID is required.") from exc

    if parsed_user_id <= 0:
        raise AdminUserValidationError("A valid user ID is required.")
    return parsed_user_id


def _validated_limit(limit: Any, maximum: int = MAX_USER_LIMIT) -> int:
    if isinstance(limit, bool):
        raise AdminUserValidationError("The result limit must be a number.")

    try:
        parsed_limit = int(limit)
    except (TypeError, ValueError) as exc:
        raise AdminUserValidationError("The result limit must be a number.") from exc

    if not 1 <= parsed_limit <= maximum:
        raise AdminUserValidationError(
            f"The result limit must be between 1 and {maximum}."
        )
    return parsed_limit


def _open_connection():
    connection = get_connection()
    if connection is None:
        raise AdminUserServiceError("The user database is currently unavailable.")
    return connection


def _escape_like(value: str) -> str:
    """Treat MySQL LIKE wildcards literally using an explicit escape character."""

    return value.replace("!", "!!").replace("%", "!%").replace("_", "!_")


def create_admin_user_schema() -> bool:
    """Add moderation fields and the warnings table if they do not exist.

    Call this after the base ``users`` table has been created. The statements are
    safe to run more than once and do not overwrite existing moderation data.
    """

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        ensure_column(cursor, "users", "is_banned", "BOOLEAN NOT NULL DEFAULT FALSE")
        ensure_column(cursor, "users", "banned_at", "DATETIME(6)")
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS user_warnings (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                user_id BIGINT NOT NULL,
                message VARCHAR(2000) NOT NULL CHECK (char_length(trim(message)) > 0),
                created_by VARCHAR(255) NOT NULL,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                acknowledged_at DATETIME(6),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
            """
        )
        ensure_index(cursor, "user_warnings", "idx_user_warnings_user_created",
                     "user_id, created_at DESC")
        connection.commit()
        return True
    except Exception as exc:
        connection.rollback()
        raise AdminUserServiceError(
            "Could not initialize the admin user-management schema."
        ) from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def search_users(search_term: str | None = None, limit: int = DEFAULT_USER_LIMIT) -> list[dict]:
    """Return users matching an email, either name, URN, or CRN.

    The search is case-insensitive and wildcard characters are treated literally.
    An empty search returns the most recently registered visible users.
    Server-provisioned private accounts are excluded even from exact searches.
    """

    term = str(search_term or "").strip()
    if len(term) > MAX_SEARCH_LENGTH:
        raise AdminUserValidationError(
            f"Search text cannot exceed {MAX_SEARCH_LENGTH} characters."
        )
    parsed_limit = _validated_limit(limit)

    parameters: list[Any] = []
    where_clause = "WHERE u.is_hidden_from_admin = FALSE"
    if term:
        pattern = f"%{_escape_like(term)}%"
        where_clause += """
            AND (LOWER(u.email) LIKE LOWER(%s) ESCAPE '!'
               OR LOWER(COALESCE(u.google_name, u.name, '')) LIKE LOWER(%s) ESCAPE '!'
               OR LOWER(COALESCE(u.preferred_name, '')) LIKE LOWER(%s) ESCAPE '!'
               OR LOWER(COALESCE(u.urn, '')) LIKE LOWER(%s) ESCAPE '!'
               OR LOWER(COALESCE(u.crn, '')) LIKE LOWER(%s) ESCAPE '!')
        """
        parameters.extend([pattern] * 5)
    parameters.append(parsed_limit)

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            f"""
            SELECT
                u.id,
                u.email,
                COALESCE(NULLIF(trim(u.google_name), ''), NULLIF(trim(u.name), ''))
                    AS google_name,
                NULLIF(trim(u.preferred_name), '') AS preferred_name,
                u.department,
                u.urn,
                u.crn,
                u.semester_no,
                u.created_at,
                COALESCE(u.is_banned, FALSE) AS is_banned,
                u.banned_at,
                u.contributor_badge,
                {contribution_points('p.uploads', 'u.points_adjustment')} AS contribution_points,
                u.role,
                u.roles,
                COALESCE(w.warning_count, 0) AS warning_count,
                w.latest_warning_at
            FROM users AS u
            LEFT JOIN (
                SELECT user_id, COUNT(*) AS warning_count,
                       MAX(created_at) AS latest_warning_at
                FROM user_warnings
                GROUP BY user_id
            ) AS w ON w.user_id = u.id
            LEFT JOIN ({UPLOAD_POINTS_SQL}) AS p ON p.uploaded_by = LOWER(TRIM(u.email))
            {where_clause}
            ORDER BY COALESCE(u.is_banned, FALSE) DESC, u.created_at DESC, u.id DESC
            LIMIT %s
            """,
            parameters,
        )
        users = [dict(row) for row in cursor.fetchall()]
        for user in users:
            user["roles"] = decode_roles(user.get("roles"))
        return users
    except Exception as exc:
        raise AdminUserServiceError("Could not load the user database.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def set_contributor_badge(user_id: Any, badge: str) -> bool:
    """Set one admin-assigned recognition badge; an empty value removes it."""
    user_id = _positive_user_id(user_id)
    if badge not in ('', 'trusted', 'best_contributor'):
        raise AdminUserValidationError('Choose No badge, Trusted, or Best Contributor.')
    connection = _open_connection()
    try:
        with transaction(connection, dictionary=False) as cursor:
            cursor.execute('''UPDATE users SET contributor_badge=%s, updated_at=CURRENT_TIMESTAMP
                WHERE id=%s''', (badge, user_id))
            updated = cursor.rowcount > 0
            if updated:
                record_audit(cursor, 'user.badge_changed', target_type='user', target_id=user_id,
                             badge=badge or 'none')
            return updated
    except Exception as exc:
        raise AdminUserServiceError('Could not update the contributor badge.') from exc
    finally:
        connection.close()


def adjust_contribution_points(user_id: Any, action: str, amount: Any, expected_points: Any,
                               excluded_emails=()) -> int | None:
    """Add or remove points and return the new total, or None for an unknown student.

    ``expected_points`` is the total the admin saw. A mismatch rejects repeated
    submissions and changes based on an outdated page.
    """
    user_id = _positive_user_id(user_id)
    if action not in ('add', 'remove'):
        raise AdminUserValidationError('Choose whether to add or remove points.')
    try:
        amount, expected_points = int(amount), int(expected_points)
    except (TypeError, ValueError) as exc:
        raise AdminUserValidationError('Enter a whole number of points.') from exc
    if not 1 <= amount <= MAX_POINTS_CHANGE:
        raise AdminUserValidationError(f'Enter between 1 and {MAX_POINTS_CHANGE} points.')

    connection = _open_connection()
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT LOWER(TRIM(email)) AS email, points_adjustment FROM users
                WHERE id = %s AND is_hidden_from_admin = FALSE FOR UPDATE''', (user_id,))
            student = cursor.fetchone()
            if student is None:
                return None
            if student['email'] in excluded_emails:
                raise AdminUserValidationError('Administrator accounts do not earn contribution points.')
            cursor.execute(f'SELECT uploads FROM ({UPLOAD_POINTS_SQL}) AS totals WHERE uploaded_by = %s',
                           (student['email'],))
            row = cursor.fetchone()
            uploads = row['uploads'] if row else 0
            current = max(0, uploads + student['points_adjustment'])
            if current != expected_points:
                raise AdminUserValidationError(
                    f"This student's total has changed to {current}. Check it and try again.")
            if action == 'remove' and amount > current:
                raise AdminUserValidationError(f'This student only has {current} points to remove.')
            total = current + (amount if action == 'add' else -amount)
            cursor.execute('UPDATE users SET points_adjustment = %s WHERE id = %s', (total - uploads, user_id))
            record_audit(cursor, 'user.points_changed', target_type='user', target_id=user_id,
                         from_points=current, to_points=total)
            return total
    except AdminUserValidationError:
        raise
    except Exception as exc:
        raise AdminUserServiceError('Could not update the contribution points.') from exc
    finally:
        connection.close()


def set_user_banned(user_id: Any, is_banned: bool) -> bool:
    """Set a user's ban state, returning ``False`` when the user does not exist."""

    parsed_user_id = _positive_user_id(user_id)
    if not isinstance(is_banned, bool):
        raise AdminUserValidationError("The ban state must be true or false.")

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(
            """
            UPDATE users
            SET is_banned = %s,
                banned_at = CASE WHEN %s THEN CURRENT_TIMESTAMP ELSE NULL END
            WHERE id = %s
            """,
            (is_banned, is_banned, parsed_user_id),
        )
        updated = cursor.rowcount > 0
        if updated:
            event = 'user.banned' if is_banned else 'user.restored'
            record_audit(cursor, event, target_type='user', target_id=parsed_user_id)
        connection.commit()
        return updated
    except Exception as exc:
        connection.rollback()
        raise AdminUserServiceError("Could not update the user's ban status.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def ban_user(user_id: Any) -> bool:
    """Ban a user, returning ``False`` when the user does not exist."""

    return set_user_banned(user_id, True)


def unban_user(user_id: Any) -> bool:
    """Remove a user ban, returning ``False`` when the user does not exist."""

    return set_user_banned(user_id, False)


def create_warning(user_id: Any, message: str, created_by: str = "admin") -> int | None:
    """Create a warning and return its ID, or ``None`` for an unknown user."""

    parsed_user_id = _positive_user_id(user_id)
    clean_message = str(message or "").strip()
    clean_actor = str(created_by or "").strip()

    if not clean_message:
        raise AdminUserValidationError("Warning text is required.")
    if len(clean_message) > MAX_WARNING_LENGTH:
        raise AdminUserValidationError(
            f"Warning text cannot exceed {MAX_WARNING_LENGTH} characters."
        )
    if not clean_actor:
        raise AdminUserValidationError("The warning author is required.")
    if len(clean_actor) > MAX_WARNING_ACTOR_LENGTH:
        raise AdminUserValidationError(
            f"The warning author cannot exceed {MAX_WARNING_ACTOR_LENGTH} characters."
        )

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(
            """
            INSERT INTO user_warnings (user_id, message, created_by)
            SELECT id, %s, %s
            FROM users
            WHERE id = %s
            """,
            (clean_message, clean_actor, parsed_user_id),
        )
        warning_id = int(cursor.lastrowid) if cursor.rowcount else None
        if warning_id is not None:
            record_audit(cursor, 'user.warning_issued', actor_email=clean_actor,
                         target_type='user', target_id=parsed_user_id, warning_id=warning_id)
        connection.commit()
        return warning_id
    except Exception as exc:
        connection.rollback()
        raise AdminUserServiceError("Could not send the warning.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def list_warnings(user_id: Any, limit: int = 50) -> list[dict]:
    """Return a user's warnings, newest first."""

    parsed_user_id = _positive_user_id(user_id)
    parsed_limit = _validated_limit(limit, maximum=200)

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id, user_id, message, created_by, created_at, acknowledged_at
            FROM user_warnings
            WHERE user_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s
            """,
            (parsed_user_id, parsed_limit),
        )
        return [dict(row) for row in cursor.fetchall()]
    except Exception as exc:
        raise AdminUserServiceError("Could not load the user's warnings.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def list_warnings_for_users(
    user_ids: list[int] | tuple[int, ...], limit_per_user: int = 20
) -> dict[int, list[dict]]:
    """Load recent warning histories for several users in one database query."""

    parsed_ids = list(dict.fromkeys(_positive_user_id(user_id) for user_id in user_ids))
    if not parsed_ids:
        return {}
    if len(parsed_ids) > MAX_USER_LIMIT:
        raise AdminUserValidationError(
            f"Warning history can be loaded for at most {MAX_USER_LIMIT} users."
        )
    parsed_limit = _validated_limit(limit_per_user, maximum=100)

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        placeholders, id_parameters = in_clause(parsed_ids)
        cursor.execute(
            f"""
            SELECT id, user_id, message, created_by, created_at, acknowledged_at
            FROM (
                SELECT
                    id, user_id, message, created_by, created_at, acknowledged_at,
                    ROW_NUMBER() OVER (
                        PARTITION BY user_id ORDER BY created_at DESC, id DESC
                    ) AS warning_rank
                FROM user_warnings
                WHERE user_id IN ({placeholders})
            ) AS ranked_warnings
            WHERE warning_rank <= %s
            ORDER BY user_id, created_at DESC, id DESC
            """,
            (*id_parameters, parsed_limit),
        )
        warnings_by_user = {user_id: [] for user_id in parsed_ids}
        for row in cursor.fetchall():
            warning = dict(row)
            warnings_by_user.setdefault(int(warning["user_id"]), []).append(warning)
        return warnings_by_user
    except Exception as exc:
        raise AdminUserServiceError("Could not load warning histories.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()


def delete_warning(user_id: Any, warning_id: Any) -> bool:
    """Delete one warning belonging to a user, returning False if it is absent."""

    parsed_user_id = _positive_user_id(user_id)
    parsed_warning_id = _positive_user_id(warning_id)

    connection = _open_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(
            """
            DELETE FROM user_warnings
            WHERE id = %s AND user_id = %s
            """,
            (parsed_warning_id, parsed_user_id),
        )
        deleted = cursor.rowcount > 0
        if deleted:
            record_audit(cursor, 'user.warning_deleted', target_type='user', target_id=parsed_user_id,
                         warning_id=parsed_warning_id)
        connection.commit()
        return deleted
    except Exception as exc:
        connection.rollback()
        raise AdminUserServiceError("Could not remove the warning.") from exc
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
