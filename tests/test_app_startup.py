"""Startup regressions without connecting to the live database."""
import importlib
import os
import sys
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import mysql.connector

import database
import db_agent
from werkzeug.security import generate_password_hash


SCHEMAS = (
    'audit_service.create_schema',
    'department_service.create_schema',
    'role_service.create_schema',
    'ui_settings_service.create_schema',
    'pyq_service.create_pyq_schema',
    'communications_service.create_schema',
    'admin_user_service.create_admin_user_schema',
)


class AppStartupTests(unittest.TestCase):
    def load_app(self, available=False, pyq_failure=False):
        with ExitStack() as stack:
            stack.enter_context(patch.dict(os.environ, {
                'Emails': 'admin@example.test',
                'flash_secret': 'startup-test-secret',
                'BOOKSHELF_STUDENT_AUTH': 'local',
            }))
            check = stack.enter_context(patch('database.check_connection', return_value=available))
            tables = stack.enter_context(patch('database.create_tables', return_value=True))
            schemas = {target: stack.enter_context(patch(target)) for target in SCHEMAS}
            if pyq_failure:
                schemas['pyq_service.create_pyq_schema'].side_effect = RuntimeError('Connection lost')
            if 'app' in sys.modules:
                module = importlib.reload(sys.modules['app'])
            else:
                module = importlib.import_module('app')
        module.app.config['TESTING'] = True
        return module, check, tables, schemas

    def test_offline_startup_skips_repeated_connections_and_serves_public_pages(self):
        with self.assertLogs('app', level='WARNING'):
            module, check, tables, schemas = self.load_app()
        check.assert_called_once_with()
        tables.assert_not_called()
        for migration in schemas.values():
            migration.assert_not_called()
        client = module.app.test_client()
        self.assertEqual(client.get('/').status_code, 200)
        self.assertEqual(client.get('/login').status_code, 200)

    def test_database_features_still_report_unavailable_without_fake_results(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        with patch('db_agent.get_connection', return_value=None), \
                patch('department_service.get_connection', return_value=None), \
                self.assertLogs('app', level='ERROR'):
            response = module.app.test_client().get('/notes')
        self.assertEqual(response.status_code, 503)
        self.assertIn(b'This library is temporarily unavailable.', response.data)

    def test_connection_lost_during_pyq_setup_does_not_stop_the_web_server(self):
        with self.assertLogs('app', level='ERROR'):
            module, _, _, schemas = self.load_app(available=True, pyq_failure=True)
        schemas['pyq_service.create_pyq_schema'].assert_called_once_with()
        schemas['communications_service.create_schema'].assert_called_once_with()
        self.assertEqual(module.app.test_client().get('/').status_code, 200)

    def test_resource_read_failure_is_distinct_from_an_empty_library(self):
        module, _, _, _ = self.load_app()
        client = module.app.test_client()
        with client.session_transaction() as session:
            session['is_admin'] = True
            session['admin_user'] = {'email': 'admin@example.test'}
        with patch.object(module, 'get_resources', side_effect=db_agent.ResourceLibraryUnavailable()), \
                self.assertLogs('app', level='ERROR'):
            admin = client.get('/admin-dashboard?panel=library')
            api = client.get('/api/resources?category=notes')
        self.assertEqual(admin.status_code, 503)
        self.assertIn(b'resource library is temporarily unavailable', admin.data)
        self.assertNotIn(b'No resources have been uploaded', admin.data)
        self.assertEqual(api.status_code, 503)
        self.assertIn('error', api.json)
        with patch.object(module, 'get_resources', return_value=[]), \
                patch.dict(module.app.config, DEPARTMENT_LOADER=lambda: []):
            empty = client.get('/admin-dashboard?panel=library')
        self.assertEqual(empty.status_code, 200)
        self.assertIn(b'No resources have been uploaded', empty.data)

    def test_resource_listing_only_retries_a_recognized_schema_error_once(self):
        connection = MagicMock()
        cur = connection.cursor.return_value
        for number, message, attempts in (
            (1054, "Unknown column 'pinned_at' in 'order clause'", 2),
            (1146, "Table 'sample.resource_download_accounts' doesn't exist", 2),
            (1054, "Unknown column 'unrelated' in 'field list'", 1),
            (1044, 'Access denied', 1),
        ):
            with self.subTest(message=message), patch.object(db_agent, 'get_connection', return_value=connection), \
                    patch.object(db_agent, 'create_resources_table', return_value=True) as upgrade:
                cur.execute.reset_mock()
                cur.execute.side_effect = mysql.connector.Error(errno=number, msg=message)
                with self.assertRaises(db_agent.ResourceLibraryUnavailable):
                    db_agent.get_resources(admin_library=True)
                self.assertEqual(cur.execute.call_count, attempts)
                self.assertEqual(upgrade.call_count, attempts - 1)

    def test_available_database_keeps_all_existing_schema_initialization(self):
        _, check, tables, schemas = self.load_app(available=True)
        check.assert_called_once_with()
        tables.assert_called_once_with()
        for migration in schemas.values():
            migration.assert_called_once_with()

    def test_both_connection_helpers_use_a_finite_wait(self):
        with patch.dict(os.environ, {'MYSQL_USER': 'test-user', 'MYSQL_DATABASE': 'test_bookshelf'}), \
                patch('mysql.connector.connect', side_effect=mysql.connector.OperationalError('Timed out')) as connect, \
                self.assertLogs('mysql_db', level='ERROR'):
            self.assertIsNone(database.get_connection())
            self.assertIsNone(db_agent.get_connection())
        self.assertEqual(connect.call_count, 2)
        for call in connect.call_args_list:
            self.assertEqual(call.kwargs['connection_timeout'], 10)

    def test_database_failure_is_not_reported_as_an_incorrect_password(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        client = module.app.test_client()
        with patch('database.get_connection', return_value=None):
            response = client.post('/login', data={
                'crn': '2415262', 'password': 'test-password',
            }, follow_redirects=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'Sign-in is temporarily unavailable.', response.data)
        self.assertNotIn(b'Incorrect username, CRN, or password.', response.data)
        with client.session_transaction() as session:
            self.assertNotIn('user', session)
            self.assertNotIn('admin_user', session)

    def test_query_failure_is_a_sign_in_availability_error_and_closes_connection(self):
        connection = MagicMock()
        connection.cursor.return_value.execute.side_effect = mysql.connector.OperationalError('Connection lost')
        with patch('database.get_connection', return_value=connection), \
                self.assertLogs('database', level='ERROR'), \
                self.assertRaises(database.LoginUnavailableError):
            database.verify_student_login('2415262', 'test-password')
        connection.cursor.return_value.close.assert_called_once_with()
        connection.close.assert_called_once_with()

    def test_real_password_verification_still_rejects_wrong_credentials(self):
        profile = {'id': 1, 'email': 'student@example.test', 'crn': '2415262',
                   'name': 'Test Student', 'is_banned': False, 'roles': []}
        stored_hash = generate_password_hash('test-password')
        row = tuple(profile.get(column) for column in database.USER_RESULT_COLUMNS) + (stored_hash,)
        connection = MagicMock()
        connection.cursor.return_value.fetchall.return_value = [row]
        with patch('database.get_connection', return_value=connection):
            self.assertIsNone(database.verify_student_login('2415262', 'wrong-password'))
            user = database.verify_student_login(' 2415262 ', 'test-password')
        self.assertEqual(user['crn'], '2415262')
        self.assertEqual(user['display_name'], 'Test Student')

    def test_missing_account_still_uses_the_normal_credentials_error(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        connection = MagicMock()
        connection.cursor.return_value.fetchall.return_value = []
        with patch('database.get_connection', return_value=connection):
            response = module.app.test_client().post('/login', data={
                'crn': '2415262', 'password': 'test-password',
            }, follow_redirects=True)
        self.assertIn(b'Incorrect username, CRN, or password.', response.data)
        self.assertNotIn(b'Sign-in is temporarily unavailable.', response.data)

    def test_profile_outage_does_not_log_out_a_verified_student(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        client = module.app.test_client()
        with client.session_transaction() as session:
            session['user'] = {'email': 'student@example.test', 'name': 'Test Student', 'crn': '2415262'}
            session['is_admin'] = False
        with patch('database.get_connection', return_value=None):
            response = client.get('/dashboard')
        self.assertEqual(response.status_code, 503)
        self.assertIn(b'Your account is temporarily unavailable.', response.data)
        self.assertNotIn(b'Your account could not be loaded. Please sign in again.', response.data)
        with client.session_transaction() as session:
            self.assertEqual(session['user']['crn'], '2415262')
        profile = {'id': 1, 'email': 'student@example.test', 'display_name': 'Test Student',
                   'crn': '2415262', 'is_banned': False, 'role': 'student', 'roles': []}
        module.app.config['DEPARTMENT_LOADER'] = lambda: module.department_service.DEFAULT_DEPARTMENTS
        with patch('app.get_user_by_email', return_value=profile), \
                patch('app.list_warnings', return_value=[]), \
                patch('app.communications_service.announcement', return_value=None), \
                patch('app.ui_settings_service.get_settings', return_value=module.ui_settings_service.DEFAULT_SETTINGS.copy()):
            recovered = client.get('/dashboard')
        self.assertEqual(recovered.status_code, 200, 'Refresh should recover without signing in again')

    def test_absent_profile_still_removes_the_invalid_session(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        client = module.app.test_client()
        with client.session_transaction() as session:
            session['user'] = {'email': 'missing@example.test', 'crn': '2415262'}
            session['is_admin'] = False
        with patch('app.get_user_by_email', return_value=None):
            response = client.get('/dashboard')
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response.location.endswith('/login'))
        with client.session_transaction() as session:
            self.assertNotIn('user', session)

    def test_ldap_session_survives_refresh_and_navigation_until_logout(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        profile = {'id': 1, 'email': 'student@example.test', 'display_name': 'Test Student',
                   'crn': '2415262', 'is_banned': False, 'roles': []}
        module.app.config['DEPARTMENT_LOADER'] = lambda: module.department_service.DEFAULT_DEPARTMENTS
        subject = '2133c348-de35-4515-9cd0-98caa3e35824'
        identity = module.ldap_auth.LDAPIdentity(subject, 'Directory Student')
        directory = SimpleNamespace(directory_id='test-directory', verify_login=MagicMock(return_value=identity))
        module.app.config['LDAP_AUTH'] = directory
        client = module.app.test_client()

        self.assertEqual(client.get('/').data.count(b'href="/login"'), 2)
        login_page = client.get('/login').data
        self.assertIn(b'placeholder="Username" aria-label="Username"', login_page)
        self.assertIn(b'Enter your username and password', login_page)
        with client.session_transaction() as session:
            token = session['_csrf_token']

        with patch.object(module, 'get_user_by_ldap_identity', return_value=profile) as link, \
                patch.object(module, 'verify_student_login') as local_login:
            response = client.post('/login', data={
                'username': 'alice', 'password': 'test-password', '_csrf_token': token,
            })
        directory.verify_login.assert_called_once_with('alice', 'test-password')
        link.assert_called_once_with('test-directory', subject)
        local_login.assert_not_called()
        self.assertEqual(response.location, '/dashboard')
        self.assertIn('Expires=', response.headers['Set-Cookie'])
        self.assertIn('Path=/', response.headers['Set-Cookie'])
        with client.session_transaction() as session:
            self.assertTrue(session.permanent)
            self.assertEqual(session['user']['email'], profile['email'])
            self.assertEqual(session['user']['name'], 'Directory Student')

        with patch.object(module, 'get_user_by_email', return_value=profile), \
                patch.object(module, 'list_warnings', return_value=[]), \
                patch.object(module, 'list_pyqs', return_value=([], 0)), \
                patch.object(module, 'get_pyq_summary', return_value={'total': 0, 'years': []}), \
                patch.object(module.communications_service, 'announcement', return_value=None), \
                patch.object(module.ui_settings_service, 'get_settings',
                             return_value=module.ui_settings_service.DEFAULT_SETTINGS.copy()):
            dashboard = client.get('/dashboard')
            self.assertEqual(dashboard.status_code, 200)
            self.assertIn(b'Welcome back, Directory Student', dashboard.data)
            self.assertEqual(client.get('/pyqs').status_code, 200)
            self.assertEqual(client.get('/dashboard').status_code, 200)
        home = client.get('/')
        self.assertEqual(home.data.count(b'href="/dashboard"'), 2)
        self.assertIn('no-store', home.headers['Cache-Control'])
        self.assertEqual(client.get('/login').location, '/dashboard')
        client.get('/logout')
        self.assertEqual(client.get('/').data.count(b'href="/login"'), 2)
        self.assertEqual(client.get('/dashboard').location, '/login')

    def test_ldap_requires_csrf_and_rejects_unlinked_banned_and_admin_accounts(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        identity = module.ldap_auth.LDAPIdentity('subject')
        directory = SimpleNamespace(directory_id='test-directory', verify_login=MagicMock(return_value=identity))
        module.app.config['LDAP_AUTH'] = directory
        client = module.app.test_client()
        credentials = {'username': 'alice', 'password': 'test-password'}
        self.assertEqual(client.post('/login', data=credentials).status_code, 400)
        directory.verify_login.assert_not_called()

        for profile in (None, {'email': 'student@example.test', 'is_banned': True},
                        {'email': 'admin@example.test', 'is_banned': False}):
            with self.subTest(profile=profile):
                client.get('/login')
                with client.session_transaction() as session:
                    credentials['_csrf_token'] = session['_csrf_token']
                with patch.object(module, 'get_user_by_ldap_identity', return_value=profile), \
                        patch.object(module, 'verify_student_login') as local_login:
                    response = client.post('/login', data=credentials)
                local_login.assert_not_called()
                self.assertEqual(response.location, '/login')
                with client.session_transaction() as session:
                    self.assertNotIn('user', session)
                    self.assertNotIn('admin_user', session)

    def test_demo_user_can_sign_in_locally_with_ldap_offline(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        directory = SimpleNamespace(verify_login=MagicMock(side_effect=module.LoginUnavailableError))
        module.app.config['LDAP_AUTH'] = directory
        client = module.app.test_client()
        profile = {'id': 1, 'username': 'demo_user', 'email': 'demo@example.test',
                   'role': 'student', 'roles': [], 'display_name': 'Demo User'}
        credentials = {'username': ' Demo_User ', 'password': 'test-password'}
        with patch.object(module, 'verify_student_login', return_value=profile) as verify:
            self.assertEqual(client.post('/login', data=credentials).status_code, 400)
            verify.assert_not_called()
            self.assertNotIn(b'demo_user', client.get('/login').data)
            with client.session_transaction() as session:
                credentials['_csrf_token'] = session['_csrf_token']
            self.assertEqual(client.post('/login', data=credentials).location, '/dashboard')
            verify.assert_called_once_with('demo_user', 'test-password')
        with client.session_transaction() as session:
            self.assertEqual(session['user']['email'], profile['email'])
            self.assertFalse(session['is_admin'])
        directory.verify_login.assert_not_called()

    def test_demo_login_rejects_invalid_or_privileged_local_accounts(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        directory = SimpleNamespace(verify_login=MagicMock())
        module.app.config['LDAP_AUTH'] = directory
        profile = {'username': 'demo_user', 'email': 'demo@example.test', 'role': 'student', 'roles': []}
        for candidate in (None, dict(profile, username=None), dict(profile, roles=['user_manager']),
                          dict(profile, email='admin@example.test'), dict(profile, is_banned=True)):
            with self.subTest(candidate=candidate), patch.object(module, 'verify_student_login', return_value=candidate):
                client = module.app.test_client()
                client.get('/login')
                with client.session_transaction() as session:
                    token = session['_csrf_token']
                response = client.post('/login', data={
                    'username': 'demo_user', 'password': 'test-password', '_csrf_token': token,
                })
                self.assertEqual(response.location, '/login')
                with client.session_transaction() as session:
                    self.assertNotIn('user', session)
                    self.assertNotIn('admin_user', session)
        directory.verify_login.assert_not_called()

    def test_ldap_provisions_only_an_unlinked_student_with_a_directory_email(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        directory = SimpleNamespace(directory_id='test-directory', verify_login=MagicMock())
        module.app.config['LDAP_AUTH'] = directory
        profile = {'id': 1, 'email': 'student@example.test', 'display_name': 'Directory Student'}

        for email in (None, 'admin@example.test', profile['email']):
            with self.subTest(email=email):
                directory.verify_login.return_value = module.ldap_auth.LDAPIdentity('subject', 'Directory Student', email)
                client = module.app.test_client()
                client.get('/login')
                with client.session_transaction() as session:
                    token = session['_csrf_token']
                with patch.object(module, 'get_user_by_ldap_identity', return_value=None), \
                        patch.object(module, 'provision_ldap_student', return_value=profile) as provision:
                    response = client.post('/login', data={
                        'username': 'student01', 'password': 'test-password', '_csrf_token': token,
                    })
                if email == profile['email']:
                    provision.assert_called_once_with('test-directory', 'subject', email, 'Directory Student')
                    self.assertEqual(response.location, '/dashboard')
                else:
                    provision.assert_not_called()
                    self.assertEqual(response.location, '/login')

    def test_admin_home_shows_admin_dashboard_and_login_urls_keep_session(self):
        with self.assertLogs('app', level='WARNING'):
            module, _, _, _ = self.load_app()
        client = module.app.test_client()
        profile = {'email': 'admin@example.test', 'display_name': 'Test Admin'}
        with patch.object(module, 'verify_student_login', return_value=profile):
            response = client.post('/login', data={'username': 'admin', 'password': 'test-password'})
        self.assertEqual(response.location, '/admin-dashboard')
        self.assertIn('Expires=', response.headers['Set-Cookie'])
        self.assertEqual(client.get('/login').location, '/admin-dashboard')
        self.assertEqual(client.get('/auth/google').location, '/admin-dashboard')
        self.assertEqual(client.get('/').data.count(b'href="/admin-dashboard"'), 2)


if __name__ == '__main__':
    unittest.main()
