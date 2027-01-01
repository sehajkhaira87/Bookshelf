import logging
import re
from hashlib import sha256

from mysql.connector import Error, errorcode
from werkzeug.security import check_password_hash, generate_password_hash

import streaks
from db_agent import create_resources_table
from mysql_db import get_connection, ensure_column, ensure_index, decode_roles

logger = logging.getLogger(__name__)

STUDENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/-]{2,49}$")

USER_SELECT_COLUMNS = """
    id, email, name, google_name, preferred_name, department, urn, crn,
    semester_no, profile_completed, is_banned, banned_at, created_at, updated_at, contributor_badge, role, roles,
    username, is_hidden_from_admin, banner
"""
USER_RESULT_COLUMNS = (
    "id", "email", "name", "google_name", "preferred_name", "department",
    "urn", "crn", "semester_no", "profile_completed", "is_banned",
    "banned_at", "created_at", "updated_at", "contributor_badge", "role", "roles",
    "username", "is_hidden_from_admin", "banner",
)


class LoginUnavailableError(RuntimeError):
    """The account service could not complete a request."""


def check_connection():
    """Verify the database connection and return whether it is available."""
    conn = get_connection()
    if not conn:
        logger.error("Database connection check failed")
        return False

    conn.close()
    logger.info("Database connection check succeeded")
    return True


def create_tables(*, seed=True):
    """Create and migration-safely extend the application's tables."""
    conn = get_connection()
    if not conn:
        return False

    cur = None
    try:
        cur = conn.cursor()
        # Keep the legacy `name` column during migration. It historically stored
        # the Google profile name, while preferred_name is the student-entered
        # display name used after onboarding.
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                username VARCHAR(50) UNIQUE,
                name VARCHAR(255),
                google_name VARCHAR(255),
                preferred_name VARCHAR(255),
                department VARCHAR(100),
                urn VARCHAR(50),
                crn VARCHAR(50),
                semester_no INTEGER,
                profile_completed BOOLEAN NOT NULL DEFAULT FALSE,
                is_banned BOOLEAN NOT NULL DEFAULT FALSE,
                is_hidden_from_admin BOOLEAN NOT NULL DEFAULT FALSE,
                banned_at DATETIME(6),
                created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
                updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
                password_hash VARCHAR(255),
                role VARCHAR(32) NOT NULL DEFAULT 'student'
                    CHECK (role IN ('student', 'notification_head', 'user_manager', 'ui_editor')),
                roles JSON NOT NULL DEFAULT (JSON_ARRAY()),
                contributor_badge VARCHAR(20) NOT NULL DEFAULT ''
                    CHECK (contributor_badge IN ('', 'trusted', 'best_contributor')),
                points_adjustment INTEGER NOT NULL DEFAULT 0,
                banner VARCHAR(20) NOT NULL DEFAULT '',
                last_seen_at DATETIME(6),
                CONSTRAINT users_roles_valid CHECK (
                    JSON_TYPE(roles) = 'ARRAY'
                    AND JSON_CONTAINS(JSON_ARRAY('notification_head', 'user_manager', 'ui_editor'), roles)
                )
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
            """
        )
        # Extend an older MySQL schema without unsupported IF NOT EXISTS syntax.
        for name, definition in (
            ('username', 'VARCHAR(50) UNIQUE'),
            ('password_hash', 'VARCHAR(255)'),
            ('role', "VARCHAR(32) NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'notification_head', 'user_manager', 'ui_editor'))"),
            ('roles', 'JSON'),
            ('google_name', 'VARCHAR(255)'), ('preferred_name', 'VARCHAR(255)'),
            ('crn', 'VARCHAR(50)'),
            ('profile_completed', 'BOOLEAN NOT NULL DEFAULT FALSE'),
            ('is_banned', 'BOOLEAN NOT NULL DEFAULT FALSE'),
            ('is_hidden_from_admin', 'BOOLEAN NOT NULL DEFAULT FALSE'),
            ('banned_at', 'DATETIME(6)'),
            ('updated_at', 'DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)'),
            ('contributor_badge', "VARCHAR(20) NOT NULL DEFAULT '' CHECK (contributor_badge IN ('', 'trusted', 'best_contributor'))"),
            ('points_adjustment', 'INTEGER NOT NULL DEFAULT 0'),
            ('banner', "VARCHAR(20) NOT NULL DEFAULT ''"),
            ('last_seen_at', 'DATETIME(6)'),
        ):
            ensure_column(cur, 'users', name, definition)
        # NULL indicates legacy data; an explicit [] must never regain privileges.
        cur.execute('''UPDATE users SET roles=CASE
            WHEN role IN ('notification_head', 'user_manager', 'ui_editor') THEN JSON_ARRAY(role)
            ELSE JSON_ARRAY() END WHERE roles IS NULL''')
        cur.execute('ALTER TABLE users MODIFY COLUMN roles JSON NOT NULL DEFAULT (JSON_ARRAY())')
        cur.execute("""UPDATE users SET role=COALESCE(JSON_UNQUOTE(JSON_EXTRACT(roles, '$[0]')), 'student')
            WHERE NOT (role <=> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(roles, '$[0]')), 'student'))""")
        cur.execute('''UPDATE users
            SET google_name=COALESCE(NULLIF(google_name, ''), NULLIF(name, ''), SUBSTRING_INDEX(email, '@', 1)),
                profile_completed=COALESCE(profile_completed, FALSE),
                is_banned=COALESCE(is_banned, FALSE),
                updated_at=COALESCE(updated_at, created_at, CURRENT_TIMESTAMP(6))
            WHERE google_name IS NULL OR google_name='' OR profile_completed IS NULL
                OR is_banned IS NULL OR updated_at IS NULL''')
        ensure_index(cur, 'users', 'idx_users_last_seen', 'last_seen_at DESC')
        ensure_index(cur, 'users', 'idx_users_preferred_name_lower', 'preferred_name')
        ensure_index(cur, 'users', 'idx_users_google_name_lower', 'google_name')
        cur.execute("""
            CREATE TABLE IF NOT EXISTS ldap_account_links (
                directory_id VARCHAR(100) NOT NULL,
                subject_id CHAR(36) NOT NULL,
                user_id BIGINT NOT NULL,
                PRIMARY KEY (directory_id, subject_id),
                UNIQUE KEY ldap_user_per_directory (directory_id, user_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
        """)
        streaks.create_schema(cur)
        conn.commit()
        logger.info("User table created or migrated successfully")
    except Exception:
        conn.rollback()
        logger.exception("Could not create or migrate the users table")
        return False
    finally:
        if cur:
            cur.close()
        conn.close()

    # db_agent owns the resources schema and manages its own connection.
    return create_resources_table(seed=seed)


def _normalize_email(email):
    normalized = str(email or "").strip().casefold()
    if not normalized or len(normalized) > 255 or "@" not in normalized:
        raise ValueError("A valid email address is required.")
    return normalized


def _normalize_google_name(value, email):
    normalized = " ".join(str(value or "").split()) or email.split("@", 1)[0]
    if len(normalized) > 255 or any(ord(character) < 32 for character in normalized):
        normalized = email.split("@", 1)[0][:255]
    return normalized


def _normalize_student_id(value, field_label):
    normalized = str(value or "").strip().upper()
    if not STUDENT_ID_PATTERN.fullmatch(normalized):
        raise ValueError(
            f"{field_label} must be 3-50 letters or numbers (hyphens and slashes are allowed)."
        )
    return normalized


def _user_from_row(row):
    """Convert a users SELECT tuple and its JSON roles into a template-safe dict."""
    if not row:
        return None

    user = dict(zip(USER_RESULT_COLUMNS, row))
    user["profile_completed"] = bool(user.get("profile_completed"))
    user["is_banned"] = bool(user.get("is_banned"))
    user["is_hidden_from_admin"] = bool(user.get("is_hidden_from_admin"))
    user["roles"] = decode_roles(user.get("roles"))
    user["display_name"] = (
        user.get("preferred_name")
        or user.get("google_name")
        or user.get("name")
        or user["email"].split("@", 1)[0]
    )
    return user


def add_or_update_user(email, name, department=None, urn=None, semester_no=None, crn=None):
    """Upsert the Google identity without erasing an existing student profile.

    Optional academic arguments are retained for compatibility with older callers,
    but OAuth calls that omit them leave all previously submitted details intact.
    """
    try:
        normalized_email = _normalize_email(email)
        google_name = _normalize_google_name(name, normalized_email)
    except ValueError as error:
        logger.warning("Rejected invalid OAuth user data: %s", error)
        return False

    conn = get_connection()
    if not conn:
        return False

    cur = None
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO users (
                email, name, google_name, department, urn, crn, semester_no
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s) AS incoming
            ON DUPLICATE KEY UPDATE
                name = incoming.name,
                google_name = incoming.google_name,
                department = COALESCE(incoming.department, users.department),
                urn = COALESCE(incoming.urn, users.urn),
                crn = COALESCE(incoming.crn, users.crn),
                semester_no = COALESCE(incoming.semester_no, users.semester_no),
                updated_at = CURRENT_TIMESTAMP;
            """,
            (
                normalized_email, google_name, google_name, department, urn,
                crn, semester_no,
            ),
        )
        conn.commit()
        logger.info("Upserted Google identity for %s", normalized_email)
        return True
    except Exception:
        conn.rollback()
        logger.exception("Could not upsert Google identity for %s", normalized_email)
        return False
    finally:
        if cur:
            cur.close()
        conn.close()


def get_user_by_email(email):
    """Return a profile or None if absent; distinguish service unavailability."""
    try:
        normalized_email = _normalize_email(email)
    except ValueError:
        return None

    conn = get_connection()
    if not conn:
        raise LoginUnavailableError('Your account is temporarily unavailable.')

    cur = None
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT {USER_SELECT_COLUMNS} FROM users WHERE email = %s LIMIT 1;",
            (normalized_email,),
        )
        return _user_from_row(cur.fetchone())
    except Exception as error:
        logger.exception("Could not load user profile for %s", normalized_email)
        raise LoginUnavailableError('Your account is temporarily unavailable.') from error
    finally:
        if cur:
            cur.close()
        conn.close()


def get_user_by_ldap_identity(directory_id, subject_id):
    """Load a profile linked to this directory and stable user ID."""
    conn = get_connection()
    if not conn:
        raise LoginUnavailableError('Your account is temporarily unavailable.')

    cur = None
    try:
        cur = conn.cursor()
        cur.execute(
            f"""SELECT {USER_SELECT_COLUMNS} FROM users
                WHERE id = (SELECT user_id FROM ldap_account_links
                            WHERE directory_id = %s AND subject_id = %s)""",
            (directory_id, subject_id),
        )
        return _user_from_row(cur.fetchone())
    except Error as error:
        logger.error('Could not load a linked LDAP account.')
        raise LoginUnavailableError('Your account is temporarily unavailable.') from error
    finally:
        if cur:
            cur.close()
        conn.close()


def provision_ldap_student(directory_id, subject_id, crn, email, display_name, *, admin_emails):
    """Create a student and its LDAP link together, or resolve a concurrent sign-in."""
    try:
        crn = _normalize_student_id(crn, 'CRN')
    except ValueError:
        return None

    email = str(email or '').strip().casefold()
    if len(email) > 255 or not re.fullmatch(r'[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+', email):
        address_id = sha256(f'{directory_id}\0{subject_id}'.encode()).hexdigest()
        email = f'{address_id}@ldap.bookshelf.invalid'
    if email in admin_emails:
        return None

    name = _normalize_google_name(display_name or crn, email)
    conn = get_connection()
    if conn is None:
        raise LoginUnavailableError('Your account is temporarily unavailable.')

    cursor = None
    try:
        cursor = conn.cursor()
        cursor.execute(
            '''SELECT id FROM users
               WHERE LOWER(email) = %s OR UPPER(TRIM(crn)) = %s OR LOWER(username) = %s
               LIMIT 1''',
            (email, crn, crn.casefold()),
        )
        if cursor.fetchone() is None:
            cursor.execute(
                'INSERT INTO users (email, name, google_name, crn) VALUES (%s, %s, %s, %s)',
                (email, name, name, crn),
            )
            cursor.execute(
                'INSERT INTO ldap_account_links (directory_id, subject_id, user_id) VALUES (%s, %s, %s)',
                (directory_id, subject_id, cursor.lastrowid),
            )
            conn.commit()
    except Error as error:
        conn.rollback()
        if error.errno != errorcode.ER_DUP_ENTRY:
            logger.error('Could not provision an LDAP student.')
            raise LoginUnavailableError('Your account is temporarily unavailable.') from None
    finally:
        if cursor:
            cursor.close()
        conn.close()

    return get_user_by_ldap_identity(directory_id, subject_id)


def verify_student_login(crn, password):
    """Verify a username or student CRN using the account's password hash."""
    identifier = str(crn or "").strip()
    if not identifier or not password:
        return None
    conn = get_connection()
    if not conn:
        raise LoginUnavailableError('Sign-in is temporarily unavailable.')

    cur = None
    try:
        cur = conn.cursor()
        # Reject ambiguous identities instead of authenticating an arbitrary row.
        cur.execute(
            f"""SELECT {USER_SELECT_COLUMNS}, password_hash FROM users
                WHERE LOWER(username) = %s OR UPPER(TRIM(crn)) = %s LIMIT 2;""",
            (identifier.casefold(), identifier.upper())
        )
        rows = cur.fetchall()
        if len(rows) != 1:
            return None
        row = rows[0]

        # Separate the password hash from the rest of the standard user data
        password_hash = row[-1]
        user_data = _user_from_row(row[:-1])
        
        # Check if the hash exists and mathematically matches the provided password
        if password_hash and check_password_hash(password_hash, password):
            return user_data
            
        return None
    except Error as error:
        logger.exception("Could not verify username/CRN login")
        raise LoginUnavailableError('Sign-in is temporarily unavailable.') from error
    except Exception:
        logger.exception("Could not verify username/CRN login")
        return None
    finally:
        if cur:
            cur.close()
        conn.close()


def update_student_course(email, department, semester_no):
    """Save the branch and semester a student chose. Their name and CRN come from the college."""
    from department_service import is_valid_department
    normalized_department = str(department or '').strip().upper()
    if not is_valid_department(normalized_department):
        raise ValueError('Please choose a valid branch.')
    if str(semester_no) not in {str(number) for number in range(1, 9)}:
        raise ValueError('Semester must be a number from 1 to 8.')

    conn = get_connection()
    if not conn:
        return False
    cur = None
    try:
        cur = conn.cursor()
        cur.execute('SELECT id FROM users WHERE email = %s AND is_banned = FALSE FOR UPDATE', (_normalize_email(email),))
        user = cur.fetchone()
        if user:
            cur.execute('UPDATE users SET department = %s, semester_no = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s',
                        (normalized_department, int(semester_no), user[0]))
        conn.commit()
        return bool(user)
    except Exception:
        conn.rollback()
        logger.exception('Could not save a student branch and semester')
        return False
    finally:
        if cur:
            cur.close()
        conn.close()


def save_banner(user_id, banner):
    """Save the profile banner a student chose; an empty name means the plain profile."""
    conn = get_connection()
    if not conn:
        return False
    cur = None
    try:
        cur = conn.cursor()
        cur.execute('UPDATE users SET banner = %s WHERE id = %s AND is_banned = FALSE', (banner, user_id))
        conn.commit()
        return True
    except Exception:
        conn.rollback()
        logger.exception('Could not save a profile banner')
        return False
    finally:
        if cur:
            cur.close()
        conn.close()


def change_password(user_id, current_password, new_password):
    """Replace a Bookshelf password after checking the current one."""
    if not 12 <= len(new_password) <= 256:
        raise ValueError('Use a new password with at least 12 characters.')
    if new_password == current_password:
        raise ValueError('Choose a password you are not using now.')

    conn = get_connection()
    if not conn:
        return False
    cur = None
    try:
        cur = conn.cursor()
        cur.execute('SELECT password_hash FROM users WHERE id = %s AND is_banned = FALSE FOR UPDATE', (user_id,))
        row = cur.fetchone()
        if not row or not row[0] or len(current_password) > 256 or not check_password_hash(row[0], current_password):
            raise ValueError('Your current password is not correct.')
        cur.execute('UPDATE users SET password_hash = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s',
                    (generate_password_hash(new_password), user_id))
        conn.commit()
        return True
    except ValueError:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        logger.exception('Could not change a password')
        return False
    finally:
        if cur:
            cur.close()
        conn.close()
