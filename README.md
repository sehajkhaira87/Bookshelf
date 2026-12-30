# Bookshelf

Bookshelf is a college library for books, notes, assignments, and previous-year question papers. These steps set up a local copy on Linux with a fresh database and a student account.

## Get Python and MySQL ready

You'll need Python 3.11 or newer with `venv`, and a running MySQL 8.4 LTS server. If you need to install the database server, use the instructions for your distribution. [MySQL installation on Linux](https://dev.mysql.com/doc/refman/8.4/en/linux-installation.html)

Open a terminal in the Bookshelf folder, where `app.py` and `requirements.txt` are. Create the virtual environment and install the packages.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

## Set up Bookshelf

Make a local copy of the configuration and generate a key for Flask sessions.

```sh
if [ ! -e .env ]; then
    (umask 077; cp .env.example .env)
fi
.venv/bin/python -c 'import secrets; print(secrets.token_hex(32))'
```

Open `.env` in a text editor and paste the generated key after `flash_secret=`. Change `BOOKSHELF_STUDENT_AUTH=ldap` to `BOOKSHELF_STUDENT_AUTH=local` so you can use a student account on your own machine. Leave the other settings as they are for now.

```sh
.venv/bin/python setup_mysql.py
```

Enter your MySQL administrator password when prompted. The script creates the `bookshelf` database and a `bookshelf_app` account, then saves the new connection settings in `.env`. If those names are already in use, run `setup_mysql.py` with `--database bookshelf_review --app-user bookshelf_review_app`. If your administrator normally signs in with `sudo mysql`, see [MySQL with socket login](#mysql-with-socket-login) below.

## Start the app

```sh
.venv/bin/python init_db.py
.venv/bin/python manage_users.py create review_student --name "Review Student"
.venv/bin/python app.py
```

The first command creates the tables. The second asks you to choose a password of at least 12 characters. Once the app is running, open [http://127.0.0.1:8000](http://127.0.0.1:8000), sign in with `review_student` and your chosen password, and fill out the profile when prompted. Leave the terminal open while you use the app. Press `Ctrl+C` to stop it.

The upload library starts empty. The sample paper for the PDF preview is in `static/pyq-preview/sample-paper.pdf`.

## MySQL with socket login

If your MySQL administrator signs in through `sudo mysql`, open that prompt and run the SQL below in place of `setup_mysql.py`. Use unused database and account names if these are taken.

```sql
CREATE DATABASE bookshelf CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs;
CREATE USER 'bookshelf_app'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
ON bookshelf.* TO 'bookshelf_app'@'127.0.0.1';
EXIT;
```

Put the password shown by `CREATE USER` in `MYSQL_PASSWORD` in `.env`. If you chose different names or a different TCP port, update `MYSQL_DATABASE`, `MYSQL_USER`, or `MYSQL_PORT` to match. Then continue with [Start the app](#start-the-app).
