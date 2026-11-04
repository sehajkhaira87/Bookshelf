
# Bookshelf

Bookshelf is a Flask application using **MySQL 8.4+** for users, resources,
PYQs, moderation, notifications, staff roles, departments, and dashboard settings.
Uploaded files continue to use Azure Blob Storage.

To create normal website users, reset their passwords, and learn how to read
and edit database records, follow [DATABASE_LEARNING.md](DATABASE_LEARNING.md).
Use `manage_users.py` for visible ordinary accounts; `manage_staff.py` manages
the separate private staff account with all three roles.

To start on Windows, double-click `start.bat` or run it from the project folder.
It uses the project's `.venv` Python environment. Running `python app.py` without
activating that environment can fail with `ModuleNotFoundError: No module named
'mysql'` because Windows selects a different Python installation.

If `.venv` has not been created yet, run:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

You can also start the app directly with `.\.venv\Scripts\python.exe app.py`.
Keep the server window open and visit <http://127.0.0.1:8000> in your browser.
The landing and login pages can open before MySQL is configured, but signing in
and loading database content require the `MYSQL_*` settings described below.

For AWS hosting and importing PostgreSQL into Amazon RDS for MySQL, follow
[AWS_RDS_MYSQL.md](AWS_RDS_MYSQL.md).

For local setup, preserving your old PostgreSQL records, and learning the SQL
changes, follow [MYSQL_MIGRATION.md](MYSQL_MIGRATION.md). The commands below are
for local MySQL; AWS uses the separate RDS setup helper described in its guide.

To create the private `admin` username/password account with Notification head,
User manager, and UI editor access, run this after MySQL is configured:

```powershell
python manage_staff.py admin --create --name "Admin"
```

The command prompts privately for a password (at least 12 characters), stores
only its hash, and records the role assignment under the configured administrator.
If `Emails` contains multiple administrators, supply `--actor your-admin-email`.
Sign in at `/login` using `admin` and that password. No email address or student
CRN is required. Username authentication is local; LDAP is not connected yet.

This account is excluded from admin user/role lists, student recipient searches,
notification audiences, and online-student lists/counts. Its three workspace
permissions still use the normal database role and ban checks. Uploaded content
and staff actions retain their normal attribution and audit records.
To remove all three roles and make the account visible again, run
`python manage_staff.py admin --revoke`. Existing account credentials are never
overwritten by rerunning the command without `--create`.

```powershell
python -m pip install -r requirements-migration.txt
python setup_mysql.py
python tools/migrate_postgres.py --check
python tools/migrate_postgres.py --copy
python init_db.py
python app.py
```

Pause writes to PostgreSQL before setup and keep them paused through the copy.
Run these commands from an active project Python environment. `setup_mysql.py`
privately prompts for your local MySQL administrator password and creates a fresh
database and app account. Existing PostgreSQL settings are retained. Run the
copy before starting the app or initializing seeded defaults.

The running app uses `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`,
and `MYSQL_DATABASE`. The PostgreSQL driver is needed only by the copy tool.
An old PostgreSQL `DB_*` configuration alone cannot be used as a MySQL target.

Regression checks:

```powershell
python -m unittest discover -s tests_mysql -v
```

Database integration tests require an explicitly named, isolated MySQL test
database through `TEST_MYSQL_*`; otherwise they skip. These tests delete rows
inside that test database. See the test module's instructions before enabling
them.
