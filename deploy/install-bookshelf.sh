#!/usr/bin/env bash
# Install Bookshelf at https://gne11.gndec.ac.in/bookshelf
# Source: https://github.com/sehajkhaira87/Bookshelf.git
#
# Usage:  sudo bash install-bookshelf.sh
# Re-running is safe: it updates the code and keeps the database, uploads and config.
#
# Uses the MariaDB server already installed on this machine (no MySQL, no containers).
# The app is written for MySQL 8.4, so a few MySQL-only SQL bits are patched for MariaDB.
set -euo pipefail

# ------------------------------------------------------------------ settings
DOMAIN=gne11.gndec.ac.in
URL_PREFIX=/bookshelf                      # served at https://$DOMAIN$URL_PREFIX/
REPO=https://github.com/sehajkhaira87/Bookshelf.git
OWNER=cc                                   # Linux user who owns the code
SVC_USER=bookshelf                         # unprivileged user the app runs as
BASE=/home/cc/satinder/bookshelf           # everything lives here
SRC=$BASE/src                              # untouched git checkout
APP=$BASE/app                              # patched copy that is run
VENV=$BASE/venv                            # Python packages for the app only
DATA=$BASE/storage                         # uploads + app logs (kept across updates)
ENVFILE=$BASE/config/bookshelf.env         # secrets/config (not web-served)
PORT=8010                                  # gunicorn, listens on 127.0.0.1 only
DB_NAME=bookshelf
DB_USER=bookshelf_app
ADMIN_EMAILS="CHANGE_ME"

# College LDAP - plain LDAP on 389, NO encryption (the server offers no StartTLS/LDAPS)
LDAP_HOST="CHANGE_ME"
LDAP_PORT=389
LDAP_SEARCH_BASE="CHANGE_ME"
LDAP_BIND_DN="CHANGE_ME"
LDAP_LOGIN_ATTRIBUTE=uid
LDAP_ID_ATTRIBUTE=entryUUID
LDAP_USER_FILTER="(objectClass=inetOrgPerson)"
# The bind password is asked for on the first run (or set LDAP_BIND_PASSWORD in the
# environment) and is stored only in $ENVFILE.
# -----------------------------------------------------------------------------

# Source patches so the app runs on MariaDB 10.6, under $URL_PREFIX, with plain LDAP.
patch_source() {
    local d=$1
    # MariaDB has no utf8mb4_0900_* collations; utf8mb4_bin is likewise case/accent-sensitive
    grep -rl --include='*.py' utf8mb4_0900_as_cs "$d" | xargs -r sed -i 's/utf8mb4_0900_as_cs/utf8mb4_bin/g'
    # MariaDB has no REGEXP_LIKE(); the column is ascii_bin so REGEXP is case-sensitive
    perl -pi -e "s/REGEXP_LIKE\(code, ('[^']*'), 'c'\)/code REGEXP \1/" "$d/department_service.py"
    # MariaDB stores JSON as text: embed role lists as JSON, not as quoted strings
    perl -pi -e "s/JSON_OBJECT\('previous_roles', previous_roles, 'new_roles', new_roles\)/JSON_OBJECT('previous_roles', JSON_EXTRACT(previous_roles, '\\\$'), 'new_roles', JSON_EXTRACT(new_roles, '\\\$'))/" "$d/audit_service.py"
    # Allow LDAP_SECURITY=none (unencrypted LDAP)
    perl -pi -e "s/if security not in \{'ldaps', 'starttls'\}/if security not in {'ldaps', 'starttls', 'none'}/;
                 s/tls = None if self.security == 'local' else/tls = None if self.security in ('local', 'none') else/" \
        "$d/ldap_auth.py"
    # App was written for the site root: make the few hard-coded paths prefix-aware
    sed -i "s#href=\"/logout\"#href=\"{{ url_for('logout') }}\"#" "$d/templates/dashboard.html"
    sed -i -E "s#(['\`])/static/#\1$URL_PREFIX/static/#g" "$d/static/three.js" "$d/static/script.js"
    # Session cookie scoped to this app
    perl -pi -e "s{^(\s*)SESSION_COOKIE_HTTPONLY=True,}{\$1SESSION_COOKIE_HTTPONLY=True,\n\$1SESSION_COOKIE_NAME='bookshelf_session',\n\$1SESSION_COOKIE_PATH='$URL_PREFIX/',}" "$d/app.py"
    # Fail loudly if upstream changed and a patch no longer applies
    if grep -rq --include='*.py' -e utf8mb4_0900 -e REGEXP_LIKE "$d"; then echo "MariaDB patch incomplete"; exit 1; fi
    grep -q "JSON_EXTRACT(previous_roles" "$d/audit_service.py"
    grep -q "'none'}" "$d/ldap_auth.py"
    grep -q "SESSION_COOKIE_PATH" "$d/app.py"
    grep -q "url_for('logout')" "$d/templates/dashboard.html"
}
if [[ ${1:-} == --patch-only ]]; then patch_source "$2"; echo "patched $2"; exit 0; fi

[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0"; exit 1; }
step() { echo; echo "==> $*"; }
envq() { local v=${1//\\/\\\\}; printf "'%s'" "${v//\'/\\\'}"; }   # quote for python-dotenv

step "Packages"
apt-get install -y -qq python3-venv rsync >/dev/null
systemctl is-active --quiet mariadb || { echo "MariaDB is not running"; exit 1; }
id "$SVC_USER" &>/dev/null || useradd --system --home-dir "$BASE" --no-create-home --shell /usr/sbin/nologin "$SVC_USER"

step "Checking the LDAP server is reachable"
timeout 5 bash -c "</dev/tcp/$LDAP_HOST/$LDAP_PORT" && echo "LDAP $LDAP_HOST:$LDAP_PORT reachable" \
    || echo "WARNING: cannot reach LDAP at $LDAP_HOST:$LDAP_PORT - logins will fail until this works"

step "Fetching the code"
GIT=(git -c safe.directory="$SRC")
if [[ -d $SRC/.git ]]; then
    "${GIT[@]}" -C "$SRC" fetch --depth 1 origin && "${GIT[@]}" -C "$SRC" reset --hard FETCH_HEAD
else
    mkdir -p "$BASE"; git clone --depth 1 "$REPO" "$SRC"
fi

step "Building $APP (MariaDB / sub-path / plain-LDAP patches)"
BUILD=$(mktemp -d)
cp -a "$SRC/." "$BUILD/"; rm -rf "$BUILD/.git" "$BUILD/start.bat"
patch_source "$BUILD"
mkdir -p "$APP"
rsync -a --delete --exclude '/.env' "$BUILD/" "$APP/"
rm -rf "$BUILD"

step "Python environment $VENV"
[[ -x $VENV/bin/python ]] || python3 -m venv "$VENV"
"$VENV/bin/pip" install -q --upgrade pip
"$VENV/bin/pip" install -q -r "$APP/requirements.txt"

step "Configuration $ENVFILE"
mkdir -p "$(dirname "$ENVFILE")" "$DATA"
getenv() { [[ -f $ENVFILE ]] && "$VENV/bin/python" -I -c 'import sys; from dotenv import dotenv_values; print(dotenv_values(sys.argv[1]).get(sys.argv[2]) or "")' "$ENVFILE" "$1" || true; }
DB_PASS=$(getenv MYSQL_PASSWORD);       [[ -n $DB_PASS ]] || DB_PASS=$(openssl rand -hex 24)
SECRET=$(getenv flash_secret);          [[ -n $SECRET ]]  || SECRET=$(openssl rand -hex 32)
BIND_PW=${LDAP_BIND_PASSWORD:-$(getenv LDAP_BIND_PASSWORD)}
if [[ -z $BIND_PW ]]; then
    if ! { exec 3</dev/tty; } 2>/dev/null; then
        echo "No terminal to ask for the LDAP bind password. Run this script from a normal SSH"
        echo "terminal, or pass it:  sudo LDAP_BIND_PASSWORD='...' bash $0"
        exit 1
    fi
    read -rsp "LDAP bind password for $LDAP_BIND_DN: " BIND_PW <&3 || true; echo; exec 3<&-
    [[ -n $BIND_PW ]] || { echo "A bind password is required."; exit 1; }
fi
umask 077
cat > "$ENVFILE" <<EOF
# Generated by install-bookshelf.sh - edit the script's settings and re-run instead.
Emails=$(envq "$ADMIN_EMAILS")
flash_secret=$(envq "$SECRET")
SESSION_COOKIE_SECURE=1
BOOKSHELF_DATA_DIR=$(envq "$DATA")
BOOKSHELF_LOG_CONSOLE=0

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=$DB_NAME
MYSQL_USER=$DB_USER
MYSQL_PASSWORD=$(envq "$DB_PASS")

BOOKSHELF_STUDENT_AUTH=ldap
LDAP_ALLOW_ADMIN_LOGIN=1
LDAP_DIRECTORY_ID=gndec
LDAP_HOST=$LDAP_HOST
LDAP_PORT=$LDAP_PORT
LDAP_SECURITY=none
LDAP_BIND_DN=$(envq "$LDAP_BIND_DN")
LDAP_BIND_PASSWORD=$(envq "$BIND_PW")
LDAP_SEARCH_BASE=$(envq "$LDAP_SEARCH_BASE")
LDAP_LOGIN_ATTRIBUTE=$LDAP_LOGIN_ATTRIBUTE
LDAP_ID_ATTRIBUTE=$LDAP_ID_ATTRIBUTE
LDAP_USER_FILTER=$(envq "$LDAP_USER_FILTER")
LDAP_PROVISION_STUDENTS=1
# Empty: accounts use an internal address, so administrators can also sign in once
# and then be promoted with bookshelf-make-admin.
LDAP_EMAIL_ATTRIBUTE=
EOF
umask 022
ln -sfn "$ENVFILE" "$APP/.env"          # python-dotenv reads it from the app folder

step "Database $DB_NAME (installed MariaDB)"
mysql -e "CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;"
for h in localhost 127.0.0.1; do
    mysql -e "CREATE USER IF NOT EXISTS '$DB_USER'@'$h' IDENTIFIED BY '$DB_PASS';
              ALTER USER '$DB_USER'@'$h' IDENTIFIED BY '$DB_PASS';
              GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'$h';"
done
mysql -e "FLUSH PRIVILEGES;"

step "Permissions"
chown -R "$OWNER:$OWNER" "$SRC" "$APP" "$VENV"
chown -R "$SVC_USER:$SVC_USER" "$DATA"; chmod 750 "$DATA"
chown root:"$SVC_USER" "$(dirname "$ENVFILE")" "$ENVFILE"
chmod 750 "$(dirname "$ENVFILE")"; chmod 640 "$ENVFILE"
chmod 755 "$BASE"; chmod -R a+rX "$APP" "$VENV"
d="$BASE"; while d=$(dirname "$d"); [[ "$d" != / ]]; do chmod o+x "$d"; done

step "Creating tables"
( cd "$APP" && runuser -u "$SVC_USER" -- "$VENV/bin/python" init_db.py )
echo "Tables: $(mysql -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DB_NAME'")"

step "systemd service bookshelf"
cat > /etc/systemd/system/bookshelf.service <<EOF
[Unit]
Description=Bookshelf (gunicorn)
After=network.target mariadb.service
Wants=mariadb.service

[Service]
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP
ExecStart=$VENV/bin/gunicorn --workers 3 --timeout 120 --bind 127.0.0.1:$PORT --access-logfile - app:app
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable bookshelf >/dev/null 2>&1
systemctl restart bookshelf

step "Admin helper /usr/local/sbin/bookshelf-make-admin"
cat > /usr/local/sbin/bookshelf-make-admin <<EOF
#!/usr/bin/env bash
# Usage: sudo bookshelf-make-admin LOGIN_ID [EMAIL]
# The person must have signed in to Bookshelf once with their LDAP login first.
# EMAIL must be one of the administrator e-mails in install-bookshelf.sh (default: first one).
set -euo pipefail
[[ \$# -ge 1 ]] || { echo "Usage: \$0 LOGIN_ID [EMAIL]"; exit 1; }
login=\$1; email=\${2:-$(echo "$ADMIN_EMAILS" | cut -d, -f1)}
[[ \$login =~ ^[A-Za-z0-9/-]{3,50}\$ && \$email =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\$ ]] || { echo "Bad login or e-mail"; exit 1; }
n=\$(mysql -N $DB_NAME -e "UPDATE users SET email=LOWER('\$email') WHERE UPPER(TRIM(crn))=UPPER('\$login'); SELECT ROW_COUNT();")
[[ \$n == 1 ]] && echo "\$login is now administrator \$email - sign out and in again." \
              || echo "No Bookshelf account for '\$login' yet: sign in once first."
EOF
chmod 750 /usr/local/sbin/bookshelf-make-admin

step "nginx: $URL_PREFIX on $DOMAIN"
cat > /etc/nginx/snippets/bookshelf.conf <<EOF
# Bookshelf - generated by install-bookshelf.sh
location = $URL_PREFIX { return 301 $URL_PREFIX/; }
location ^~ $URL_PREFIX/static/ {
    alias $APP/static/;
    expires 7d;
    access_log off;
}
location ^~ $URL_PREFIX/ {
    client_max_body_size 52m;
    proxy_pass http://127.0.0.1:$PORT/;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_set_header X-Forwarded-Host \$host;
    proxy_set_header X-Forwarded-Prefix $URL_PREFIX;
    proxy_read_timeout 120s;
}
EOF
SITE=/etc/nginx/sites-available/$DOMAIN
cp -a "$SITE" "$SITE.bak-bookshelf"
if ! grep -q 'include snippets/bookshelf.conf;' "$SITE"; then
    # add to the HTTPS server block (the one serving /var/www/html for the domain)
    sed -i '0,/^\s*root \/var\/www\/html;.*$/s##&\n    include snippets/bookshelf.conf;#' "$SITE"
fi
if nginx -t; then systemctl reload nginx; else cp -a "$SITE.bak-bookshelf" "$SITE"; echo "nginx config rejected - restored"; exit 1; fi

step "Checking"
for i in $(seq 1 15); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
systemctl --no-pager --lines=5 status bookshelf || true
curl -sS -o /dev/null -w "https://$DOMAIN$URL_PREFIX/ -> HTTP %{http_code}\n" "https://$DOMAIN$URL_PREFIX/" || true

step "Done"
echo "Bookshelf:  https://$DOMAIN$URL_PREFIX/"
echo "Logs:       journalctl -u bookshelf   and   $DATA/logs/"
echo
echo "To make an administrator: they sign in once with their LDAP login, then run"
echo "  sudo bookshelf-make-admin THEIR_LOGIN_ID"
