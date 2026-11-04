"""Create, list, and reset passwords for ordinary Bookshelf website accounts.

Uses the existing MYSQL_* configuration. Passwords are entered privately and
stored only as hashes. This command does not grant administrator/staff access.
"""
import argparse
from getpass import getpass
import json
import os
import re

import mysql.connector
from werkzeug.security import generate_password_hash

from manage_staff import normalize_username
from mysql_db import connect, decode_roles, transaction


def administrator_emails():
    return {item.strip().casefold() for item in os.getenv('Emails', '').split(',') if item.strip()}


def password_hash(password):
    if not isinstance(password, str) or len(password) < 12:
        raise ValueError('Choose a password with at least 12 characters.')
    return generate_password_hash(password)


def create_user(username, name, password, email=None):
    username = normalize_username(username)
    name = ' '.join(str(name or '').split())
    if not 1 <= len(name) <= 255 or any(ord(c) < 32 for c in name):
        raise ValueError('Use a display name of 1-255 characters.')
    email = str(email or f'{username}@users.bookshelf.invalid').strip().casefold()
    if len(email) > 255 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
        raise ValueError('Use a valid email address, or omit --email for a local account.')
    if email in administrator_emails():
        raise ValueError('This email is configured for administrator access. Use a separate ordinary account.')
    hashed = password_hash(password)
    connection = connect()
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT id FROM users
                WHERE LOWER(username)=%s OR UPPER(TRIM(crn))=%s OR LOWER(email)=%s FOR UPDATE''',
                (username, username.upper(), email))
            if cursor.fetchone():
                raise ValueError('Username, CRN, or email already exists. Choose another; existing accounts were preserved.')
            cursor.execute('''INSERT INTO users
                (email, username, name, google_name, preferred_name, password_hash,
                 profile_completed, role, roles, is_hidden_from_admin, is_banned)
                VALUES (%s,%s,%s,%s,%s,%s,FALSE,'student',%s,FALSE,FALSE)''',
                (email, username, name, name, name, hashed, json.dumps([])))
            return cursor.lastrowid
    finally:
        connection.close()


def reset_password(username, password):
    username = normalize_username(username)
    hashed = password_hash(password)
    connection = connect()
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT id, email, role, roles, is_hidden_from_admin FROM users
                WHERE LOWER(username)=%s FOR UPDATE''', (username,))
            rows = cursor.fetchall()
            if len(rows) != 1:
                raise ValueError('Exactly one existing username must match. No password changed.')
            user = rows[0]
            if (user['email'].strip().casefold() in administrator_emails()
                    or user['role'] != 'student' or decode_roles(user['roles']) != []
                    or user['is_hidden_from_admin']):
                raise ValueError('This command resets only ordinary visible student accounts.')
            cursor.execute('UPDATE users SET password_hash=%s, updated_at=CURRENT_TIMESTAMP(6) WHERE id=%s',
                           (hashed, user['id']))
    finally:
        connection.close()


def list_users():
    connection = connect()
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT id, username, preferred_name, role, is_banned
                FROM users WHERE is_hidden_from_admin=FALSE ORDER BY id DESC LIMIT 50''')
            return cursor.fetchall()
    finally:
        connection.close()


def prompt_password():
    password = getpass('New password (at least 12 characters): ')
    if password != getpass('Confirm password: '):
        raise ValueError('Passwords do not match. No change was made.')
    return password


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    create = commands.add_parser('create', help='Create a visible normal user; password is prompted privately.')
    create.add_argument('username', type=normalize_username)
    create.add_argument('--name', required=True, help='Display name, e.g. "Rahul Singh".')
    create.add_argument('--email', help='Optional real email; otherwise a non-deliverable local identity is used.')
    commands.add_parser('list', help='Show up to 50 recent visible users without passwords.')
    reset = commands.add_parser('reset-password', help='Choose a new password for an ordinary visible user.')
    reset.add_argument('username', type=normalize_username)
    args = parser.parse_args(argv)
    try:
        if args.command == 'list':
            print('ID\tUsername\tDisplay name\tRole\tBanned')
            for user in list_users():
                print('\t'.join('' if user.get(key) is None else str(user[key]) for key in
                                ('id', 'username', 'preferred_name', 'role', 'is_banned')))
        elif args.command == 'create':
            user_id = create_user(args.username, args.name, prompt_password(), args.email)
            print(f'Created normal user {args.username} (ID {user_id}), visible in admin lists.')
            print('Sign in at /login with this username and your chosen password, then complete the profile.')
        else:
            reset_password(args.username, prompt_password())
            print(f'Password updated for {args.username}. Roles and visibility were preserved.')
        return 0
    except (ValueError, KeyboardInterrupt, EOFError) as error:
        print(str(error) or 'Cancelled.')
    except mysql.connector.Error as error:
        print(f'MySQL operation failed (error {error.errno}). Check MYSQL_* settings and database connectivity.')
        print('Existing accounts are not overwritten by create; transaction changes are rolled back on failure.')
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
