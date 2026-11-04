"""Create or manage a private three-role account from the server terminal."""
import argparse
from getpass import getpass
import json
import os
import re

from werkzeug.security import generate_password_hash

import database
from mysql_db import decode_roles, transaction
from role_access import normalize_email
from role_service import ROLE_ORDER, RoleServiceError, create_schema


USERNAME_PATTERN = re.compile(r'^[a-z][a-z0-9_.-]{2,49}$', re.ASCII)


def normalize_username(value):
    username = str(value or '').strip().lower()
    if not USERNAME_PATTERN.fullmatch(username):
        raise ValueError('Username must be 3-50 characters, start with a letter, and use letters, numbers, dots, underscores, or hyphens.')
    return username


def configure_staff(username, actor_email, admin_emails, *, create=False, name=None,
                    password=None, revoke=False):
    """Save all three grants and list visibility in one audited transaction.

    Existing credentials are preserved. Visibility itself grants no permissions;
    normal role revocation and bans still take effect on the next request.
    """
    username = normalize_username(username)
    actor_email = normalize_email(actor_email)
    admins = {normalize_email(value) for value in admin_emails}
    if not actor_email or actor_email not in admins:
        raise ValueError('Choose an administrator from the Emails configuration as --actor.')
    if create and revoke:
        raise ValueError('Choose account creation or revocation, not both.')
    # The existing app uses email as an internal identity key. This reserved,
    # non-deliverable address is never used to authenticate the staff account.
    identity = f'{username}@staff.bookshelf.invalid'
    if identity in admins:
        raise ValueError('Remove this internal staff identity from the administrator allowlist first.')
    if create:
        name = ' '.join(str(name or username).split())
        if not 1 <= len(name) <= 255 or any(ord(character) < 32 for character in name):
            raise ValueError('Use a display name of 1-255 characters.')
        if not isinstance(password, str) or len(password) < 12:
            raise ValueError('Use a password with at least 12 characters.')
        password_hash = generate_password_hash(password)

    connection = database.get_connection()
    if connection is None:
        raise RoleServiceError('MySQL is unavailable. Configure MYSQL_* and initialize the database first.')
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT id, email, role, roles, is_banned FROM users
                WHERE LOWER(username)=%s FOR UPDATE''', (username,))
            matches = cursor.fetchall()
            if len(matches) > 1:
                raise ValueError('Multiple accounts match this username. Resolve the duplicate accounts first.')
            person = matches[0] if matches else None
            if create:
                if person:
                    raise ValueError('This account already exists. Omit --create to keep its login details.')
                cursor.execute('''SELECT id FROM users
                    WHERE UPPER(TRIM(crn))=%s OR LOWER(TRIM(email))=%s FOR UPDATE''',
                    (username.upper(), identity))
                if cursor.fetchone():
                    raise ValueError('This username conflicts with an existing account. Choose another username.')
                cursor.execute('''INSERT INTO users
                    (email, username, name, google_name, preferred_name, password_hash, profile_completed)
                    VALUES (%s, %s, %s, %s, %s, %s, TRUE)''',
                    (identity, username, name, name, name, password_hash))
                person = {'id': cursor.lastrowid, 'email': identity,
                          'role': 'student', 'roles': [], 'is_banned': False}
            if not person:
                raise ValueError('Account not found. Use --create to create it.')
            if normalize_email(person['email']) in admins:
                raise ValueError('Use a separate staff account; administrator accounts open the admin panel.')
            if person['is_banned'] and not revoke:
                raise ValueError('Restore this account before assigning staff roles.')
            previous_roles = decode_roles(person['roles'])
            if previous_roles is None or any(role not in ROLE_ORDER for role in previous_roles):
                raise ValueError('The existing role data is invalid. Repair it before changing access.')
            selected = [] if revoke else list(ROLE_ORDER)
            primary = selected[0] if selected else 'student'
            cursor.execute('''UPDATE users SET roles=%s, role=%s,
                is_hidden_from_admin=%s, updated_at=CURRENT_TIMESTAMP(6) WHERE id=%s''',
                (json.dumps(selected), primary, not revoke, person['id']))
            if previous_roles != selected:
                cursor.execute('''INSERT INTO user_role_changes
                    (user_id, previous_role, new_role, changed_by, previous_roles, new_roles)
                    VALUES (%s, %s, %s, %s, %s, %s)''',
                    (person['id'], person['role'], primary, actor_email,
                     json.dumps(previous_roles), json.dumps(selected)))
            return person['id']
    except ValueError:
        raise
    except Exception as exc:
        raise RoleServiceError('The staff account could not be saved. No account changes were committed.') from exc
    finally:
        connection.close()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('username', help='Staff login username, e.g. admin')
    parser.add_argument('--actor', help='Administrator from Emails (optional when only one is configured)')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--create', action='store_true', help='Create the account and privately prompt for a password')
    mode.add_argument('--revoke', action='store_true', help='Remove all staff roles and show the account again')
    parser.add_argument('--name', help='Display name for a new account')
    args = parser.parse_args(argv)
    if not args.create and args.name:
        parser.error('--name is only used with --create')
    admins = {normalize_email(value) for value in os.getenv('Emails', '').split(',') if normalize_email(value)}
    actor = normalize_email(args.actor) if args.actor else (next(iter(admins)) if len(admins) == 1 else '')
    if not actor or actor not in admins:
        parser.error('--actor must select an administrator in the Emails configuration')
    try:
        username = normalize_username(args.username)
        password = None
        if args.create:
            password = getpass('New password (at least 12 characters): ')
            if password != getpass('Confirm password: '):
                raise ValueError('Passwords do not match.')
        if not database.create_tables():
            raise RoleServiceError('Could not initialize MySQL. Check your MYSQL_* configuration.')
        create_schema()
        user_id = configure_staff(username, actor, admins, create=args.create,
                                  name=args.name, password=password, revoke=args.revoke)
    except (ValueError, RoleServiceError, EOFError, KeyboardInterrupt) as exc:
        parser.exit(1, f'{exc or "Account setup cancelled."}\n')
    action = 'Staff roles revoked; account visible' if args.revoke else 'All three roles assigned; account hidden from admin lists'
    print(f'{action} (username {username}, user ID {user_id}).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
