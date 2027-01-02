import logging
import mimetypes
import os
import secrets
import zipfile
import audit_service
import badge_films
import badges
from admin_log_routes import register_routes as register_admin_log_routes
from bookshelf_logs import configure_logging, log_event
import communications_service
import contribution_categories
from contribution_review_routes import register_routes as register_contribution_review_routes
import contribution_service
from contribution_upload import MAX_CONTRIBUTION_PHOTOS, ContributionUploadError, prepare_contribution_upload
import hall_of_fame
import ldap_auth
import library_search
import rewards
import rewards_service
from rewards_routes import claim_after_sign_in, load_rewards, register_routes as register_reward_routes, uploaded_art
from communications_routes import register_routes as register_communications_routes
from role_access import current_actor_email, is_administrator, profile_roles, ROLE_LABELS
from role_routes import register_routes as register_role_routes
import role_service
import streaks
import ui_settings_service
import department_service
from user_manager_routes import register_routes as register_user_manager_routes
from ui_editor_routes import register_routes as register_ui_editor_routes
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from functools import partial, wraps
from pathlib import Path
from urllib.parse import unquote, urlsplit

from flask import (
    Flask, abort, flash, jsonify, redirect, render_template,
    request, session, url_for, g, send_file,
)
from authlib.integrations.flask_client import OAuth
from database import (
    change_password,
    save_banner,
    LoginUnavailableError,
    add_or_update_user,
    check_connection,
    create_tables,
    get_user_by_email,
    get_user_by_ldap_identity,
    provision_ldap_student,
    update_student_course,
    verify_student_login,
)
from admin_user_service import (
    AdminUserServiceError,
    AdminUserValidationError,
    ban_user,
    create_admin_user_schema,
    create_warning,
    delete_warning,
    list_warnings,
    list_warnings_for_users,
    search_users,
    set_contributor_badge,
    adjust_contribution_points,
    unban_user,
)
from storage_agent import (
    CATEGORY_CONTAINER_MAP, delete_file, is_local_storage_url, is_private_contribution_url,
    load_private_contribution, resource_path, upload_file,
)
from storage_usage import get_storage_usage
from pyq_preview import (
    MAX_PREVIEW_BYTES, create_pdf_preview, load_preview_pdf, load_resource_pdf, load_resource_preview_pdf,
    open_resource_blob, supports_preview_url,
)
from pyq_service import (
    PaperStorageError, create_pyq_schema, delete_pyq, import_pdf, list_pyqs,
    get_pyq_summary, rename_pyq, query as pyq_query,
)
from db_agent import (
    DOWNLOAD_CATEGORIES, ResourceLibraryUnavailable, add_resource, get_resources, get_resource_by_id, record_resource_download,
    get_resource_stats, get_resource_catalogue, get_contribution_leaderboard, get_contribution_history, set_note_pin
)
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.routing import IntegerConverter
from werkzeug.utils import secure_filename
from dotenv import load_dotenv


load_dotenv()


def normalize_email(value):
    """Normalize an email address before authentication/authorization checks."""
    return str(value or "").strip().casefold()


ADMIN_EMAILS = frozenset(
    email
    for email in (normalize_email(value) for value in os.getenv("Emails", "").split(","))
    if email
)
if not ADMIN_EMAILS:
    raise RuntimeError("The Emails environment variable must list at least one administrator.")

SUPPORT_EMAIL = os.getenv('BOOKSHELF_CONTACT_EMAIL', '').strip() or 'support.bookshelf@gmail.com'
STUDENT_BAN_MESSAGE = f'This account has been banned. For help, email {SUPPORT_EMAIL}.'

MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_REQUEST_BYTES = MAX_UPLOAD_BYTES + (1024 * 1024)
ALLOWED_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".ppt", ".pptx",
    ".png", ".jpg", ".jpeg", ".webp",
}
ALLOWED_SEMESTERS = {str(value) for value in range(1, 9)}
CONTRIBUTION_SEMESTERS = ALLOWED_SEMESTERS - {'1', '2'}
# Zero means the resource is not scoped to a semester.
APPLIED_SCIENCE_SEMESTER = 0
SUGGESTION_LIMIT = 3


def file_content_matches_extension(file_stream, extension):
    """Validate common document/image signatures instead of trusting the name."""
    file_stream.seek(0)
    header = file_stream.read(1024)
    file_stream.seek(0)

    if extension == '.pdf':
        return b'%PDF-' in header
    if extension in {'.jpg', '.jpeg'}:
        return header.startswith(b'\xff\xd8\xff')
    if extension == '.png':
        return header.startswith(b'\x89PNG\r\n\x1a\n')
    if extension == '.webp':
        return header.startswith(b'RIFF') and header[8:12] == b'WEBP'
    if extension in {'.doc', '.ppt'}:
        return header.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')
    if extension in {'.docx', '.pptx'}:
        expected_folder = 'word/' if extension == '.docx' else 'ppt/'
        try:
            with zipfile.ZipFile(file_stream) as office_file:
                names = set(office_file.namelist())
                return (
                    '[Content_Types].xml' in names
                    and any(name.startswith(expected_folder) for name in names)
                )
        except (OSError, zipfile.BadZipFile):
            return False
        finally:
            file_stream.seek(0)

    return False

# Some Windows installations map PDF.js modules to text/plain.
mimetypes.add_type('text/javascript', '.mjs')
app = Flask(__name__)
# Numeric route parameters are signed database record IDs.
app.url_map.converters['int'] = partial(IntegerConverter, max=9223372036854775807)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)

secret_key = os.getenv("flash_secret")
if not secret_key:
    raise RuntimeError("The flash_secret environment variable must be configured.")

app.config.update(
    SECRET_KEY=secret_key,
    MAX_CONTENT_LENGTH=MAX_REQUEST_BYTES,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.getenv('SESSION_COOKIE_SECURE') == '1',
    SESSION_REFRESH_EACH_REQUEST=True,
    ADMIN_EMAILS=ADMIN_EMAILS,
    ROLE_PROFILE_LOADER=lambda email: get_user_by_email(email),
    LDAP_ADMIN_PROFILE_LOADER=lambda directory_id, subject_id: get_user_by_ldap_identity(directory_id, subject_id),
)
configure_logging(app)


student_auth = os.getenv('BOOKSHELF_STUDENT_AUTH', 'local').strip().lower()
if student_auth not in {'local', 'ldap'}:
    raise RuntimeError('BOOKSHELF_STUDENT_AUTH must be local or ldap.')
app.config['LDAP_AUTH'] = ldap_auth.LDAPAuth.from_env() if student_auth == 'ldap' else None
app.config['LDAP_ALLOW_ADMIN_LOGIN'] = student_auth == 'ldap' and os.getenv('LDAP_ALLOW_ADMIN_LOGIN') == '1'


# Existing administrator accounts were created using Google and may have no
# local CRN/password. Keep their verified Google sign-in alongside student login.
google_client_id = os.getenv('google_Client_ID')
google_client_secret = os.getenv('google_Client_Secret')
app.config['GOOGLE_ADMIN_LOGIN_ENABLED'] = bool(google_client_id and google_client_secret)
oauth = OAuth(app)
google = oauth.register(
    name='google',
    client_id=google_client_id,
    client_secret=google_client_secret,
    server_metadata_url='https://accounts.google.com/.well-known/openid-configuration',
    client_kwargs={'scope': 'openid email profile'},
)


# Limit startup to one availability check before attempting migrations.
# Public pages can still load when the database is temporarily unreachable.
if check_connection() and create_tables():
    try:
        audit_service.create_schema()
    except Exception:
        app.logger.exception('Could not initialize audit history')
    try:
        department_service.create_schema()
    except Exception:
        app.logger.exception('Could not initialize departments')
    try:
        role_service.create_schema()
        ui_settings_service.create_schema()
    except Exception:
        app.logger.exception('Could not initialize role assignments and dashboard appearance')
    try:
        create_pyq_schema()
    except Exception:
        app.logger.exception('Could not initialize the PYQ catalogue')
    try:
        communications_service.create_schema()
    except Exception:
        app.logger.exception('Could not initialize announcements and notifications')
    try:
        rewards_service.create_schema()
    except Exception:
        app.logger.exception('Could not initialize given banners, badges and gift links')
    try:
        create_admin_user_schema()
    except AdminUserServiceError:
        app.logger.exception("Could not initialize user moderation tables")
    try:
        badge_films.create_schema(ADMIN_EMAILS)
    except Exception:
        app.logger.exception('Could not initialize badge films')
else:
    app.logger.warning(
        'Database unavailable: starting Bookshelf with database features temporarily unavailable.'
    )
log_event('service.started')

# PUBLIC ROUTES

@app.errorhandler(LoginUnavailableError)
def account_service_unavailable(error):
    """Fail closed during outages while preserving an existing signed-in session."""
    message = 'Your account is temporarily unavailable. Please try again shortly.'
    if request.path.startswith('/api/') or request.is_json:
        return jsonify(error=message), 503
    flash(message, 'error')
    return render_template('login.html'), 503


@app.route('/')
def home():
    destination = signed_in_dashboard()
    try:
        page_cards = ui_settings_service.get_settings()['page_cards_enabled']
    except Exception:
        app.logger.exception('Could not load the homepage card setting')
        page_cards = False
    return render_template(
        'index.html', account_href=url_for(destination or 'login'),
        account_label='Dashboard' if destination else 'Login', page_cards=page_cards,
    )


def render_policy(template):
    officers = os.getenv('BOOKSHELF_GRIEVANCE_OFFICER', '').strip() or 'Santa Singh, Sehaj Khaira'
    return render_template(template, legal_contact={
        'officers': [name.strip() for name in officers.split(',') if name.strip()],
        'email': SUPPORT_EMAIL,
    })


@app.get('/terms')
def terms():
    return render_policy('terms.html')


@app.get('/privacy')
def privacy():
    return render_policy('privacy.html')


def signed_in_dashboard():
    if is_administrator():
        return 'admin_dashboard'
    if session.get('user'):
        return 'dashboard'
    return None


def uses_ldap_student_profile(user):
    provider = user.get('auth_provider')
    if provider is None:
        # Older student sessions did not record the sign-in provider.
        return bool(user.get('ldap_display_name') or app.config['LDAP_AUTH'])
    return provider == 'ldap'


def _login_response(destination, *, error=None, status=200, **values):
    target = url_for(destination, **values)
    if request.accept_mimetypes.best == 'application/json':
        if error:
            return jsonify(error=error), status
        return jsonify(redirect_url=target)
    if error:
        flash(error, 'error')
    return redirect(target)


@app.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'GET':
        destination = signed_in_dashboard()
        if destination:
            return redirect(url_for(destination))
        return render_template('login.html')

    directory = app.config['LDAP_AUTH']
    if directory:
        validate_csrf_token()

    identifier = request.form.get('username') or request.form.get('crn')
    password = request.form.get('password')
    provider = 'ldap' if directory else 'local'

    if not identifier or not password:
        log_event('auth.login_failed', level=logging.WARNING, provider=provider, reason='missing_credentials')
        return _login_response('login', error='Please enter your CRN and password.', status=400)

    admin_emails = app.config['ADMIN_EMAILS']
    directory_name = None
    linked_directory_account = False
    try:
        if directory:
            identity = directory.verify_login(identifier, password)
            user = None
            if identity:
                directory_name = identity.display_name
                user = get_user_by_ldap_identity(directory.directory_id, identity.subject_id)
                linked_directory_account = user is not None
                if (
                    user is None and directory.provision_students
                    and normalize_email(identity.email) not in admin_emails
                ):
                    user = provision_ldap_student(
                        directory.directory_id, identity.subject_id, identifier, identity.email, directory_name,
                        admin_emails=admin_emails,
                    )
        else:
            user = verify_student_login(identifier, password)
    except LoginUnavailableError:
        log_event('auth.login_unavailable', level=logging.ERROR, provider=provider)
        return _login_response('login', error='Sign-in is temporarily unavailable. Please try again shortly.', status=503)

    email = normalize_email(user.get('email')) if user else ''
    directory_admin_allowed = app.config['LDAP_ALLOW_ADMIN_LOGIN'] and linked_directory_account
    if not user or (directory and email in admin_emails and not directory_admin_allowed):
        log_event('auth.login_failed', level=logging.WARNING, provider=provider, reason='credentials_rejected')
        if directory:
            message = f'College sign-in failed. Check your CRN and password, or email {SUPPORT_EMAIL} for help.'
        else:
            message = 'Incorrect CRN or password. Please try again.'
        return _login_response('login', error=message, status=401)

    if user.get('is_banned'):
        log_event('auth.login_failed', level=logging.WARNING, provider=provider,
                  reason='account_suspended', actor_id=user.get('id'))
        return _login_response('login', error=STUDENT_BAN_MESSAGE, status=403)

    session.clear()
    session.permanent = True
    session['is_admin'] = False

    if email in admin_emails:
        session['is_admin'] = True
        session['admin_user'] = {'id': user.get('id'), 'email': email,
                                 'name': directory_name or user.get('display_name')}
        admin_auth = {'provider': provider}
        if provider == 'ldap':
            admin_auth.update(directory_id=directory.directory_id, subject_id=identity.subject_id)
        session['admin_auth'] = admin_auth
        log_event('auth.login_succeeded', provider=provider)
        return _login_response('admin_dashboard')

    directory_crn = identifier.strip() if directory else None
    session['user'] = {
        'id': user.get('id'),
        'email': email,
        'name': directory_name or directory_crn or user.get('display_name'),
        'crn': directory_crn or user.get('crn'),
        'auth_provider': provider,
        'picture': ''
    }
    if directory_name:
        session['user']['ldap_display_name'] = directory_name
    log_event('auth.login_succeeded', provider=provider)
    gift_code = claim_after_sign_in(user)
    if gift_code:
        return _login_response('gift_page', code=gift_code)
    return _login_response('dashboard')


@app.get('/auth/google')
def auth_google():
    """Start administrator Google login using the previously registered callback."""
    if is_administrator():
        return redirect(url_for('admin_dashboard'))
    if not app.config['GOOGLE_ADMIN_LOGIN_ENABLED']:
        log_event('auth.login_unavailable', level=logging.WARNING, provider='google', reason='not_configured')
        flash('Administrator Google sign-in is not configured. Contact the site owner.', 'error')
        return redirect(url_for('admin_panel'))
    session['oauth_intent'] = 'admin'
    try:
        return google.authorize_redirect(url_for('callback', _external=True), prompt='select_account')
    except Exception:
        session.pop('oauth_intent', None)
        log_event('auth.login_unavailable', level=logging.ERROR, provider='google', reason='redirect_failed')
        flash('Google sign-in is temporarily unavailable. Please try again.', 'error')
        return redirect(url_for('admin_panel'))


@app.get('/callback')
def callback():
    """Exchange and validate Google's response before granting allowlisted access."""
    if session.pop('oauth_intent', None) != 'admin' or not app.config['GOOGLE_ADMIN_LOGIN_ENABLED']:
        log_event('auth.login_failed', level=logging.WARNING, provider='google', reason='invalid_login_session')
        flash('Start administrator sign-in again from this page.', 'error')
        return redirect(url_for('admin_panel'))
    try:
        # Authlib verifies the OAuth state and the OpenID ID token/nonce.
        token = google.authorize_access_token()
        user_info = token.get('userinfo') if isinstance(token, Mapping) else None
    except Exception:
        log_event('auth.login_failed', level=logging.WARNING, provider='google', reason='provider_error')
        flash('Google sign-in could not be completed. Please try again.', 'error')
        return redirect(url_for('admin_panel'))

    if not isinstance(user_info, Mapping):
        log_event('auth.login_failed', level=logging.WARNING, provider='google', reason='missing_profile')
        flash('Google did not return a valid profile. Please try again.', 'error')
        return redirect(url_for('admin_panel'))
    email = normalize_email(user_info.get('email'))
    verified = user_info.get('email_verified')
    if not email or not (verified is True or verified == 'true'):
        log_event('auth.login_failed', level=logging.WARNING, provider='google', reason='unverified_identity')
        flash('A verified Google email address is required.', 'error')
        return redirect(url_for('admin_panel'))
    if email not in ADMIN_EMAILS:
        log_event('auth.login_failed', level=logging.WARNING, provider='google', reason='not_authorized')
        flash('This Google account is not authorized for administrator access.', 'error')
        return redirect(url_for('admin_panel'))
    try:
        profile = get_user_by_email(email)
    except Exception:
        log_event('auth.login_unavailable', level=logging.ERROR, provider='google', reason='profile_lookup_failed')
        profile = None
    if not profile:
        flash('Your administrator account could not be loaded. Contact the site owner.', 'error')
        return redirect(url_for('admin_panel'))
    if profile.get('is_banned'):
        log_event('auth.login_failed', level=logging.WARNING, provider='google',
                  reason='account_suspended', actor_id=profile.get('id'))
        flash('This account has been banned. Contact an administrator for help.', 'error')
        return redirect(url_for('admin_panel'))
    session.clear()
    session.permanent = True
    session['is_admin'] = True
    session['admin_auth'] = {'provider': 'google'}
    session['admin_user'] = {
        'id': profile.get('id'),
        'email': email,
        'name': profile.get('display_name') or str(user_info.get('name') or '').strip() or email.split('@')[0],
    }
    log_event('auth.login_succeeded', provider='google')
    return redirect(url_for('admin_dashboard'))


@app.route('/dashboard')
def dashboard():
    if is_administrator():
        return redirect(url_for('admin_dashboard'))
    user = session.get('user')
    if not user:
        return redirect(url_for('login'))

    profile = get_user_by_email(user.get('email'))
    if not profile:
        session.pop('user', None)
        flash("Your account could not be loaded. Please sign in again.", "error")
        return redirect(url_for('login'))
    if profile.get('is_banned'):
        session.clear()
        flash(STUDENT_BAN_MESSAGE, "error")
        return redirect(url_for('login'))

    warnings = []
    try:
        warnings = list_warnings(profile['id'], limit=10)
    except (AdminUserServiceError, AdminUserValidationError):
        app.logger.exception("Could not load warnings for user %s", profile['id'])

    announcement = None
    try:
        announcement = communications_service.announcement()
    except Exception:
        app.logger.exception('Could not load official announcement')
    try:
        site_appearance = ui_settings_service.get_settings()
    except Exception:
        app.logger.exception('Could not load dashboard appearance')
        site_appearance = ui_settings_service.DEFAULT_SETTINGS.copy()
    hall_place = None
    try:
        hall_place = hall_of_fame.place_held(
            get_contribution_leaderboard(app.config['ADMIN_EMAILS']), normalize_email(profile['email']))
    except Exception:
        app.logger.exception('Could not load the Hall of Fame place for the dashboard')
    streak = None
    try:
        streak = streaks.visit(profile['id'])
    except Exception:
        app.logger.exception('Could not count a streak day')
    return render_template(
        'dashboard.html', user=user, profile=profile, hall_place=hall_place, streak=streak, user_warnings=warnings,
        announcement=announcement, dashboard_roles=profile_roles(profile),
        role_labels=ROLE_LABELS, site_appearance=site_appearance,
        ldap_profile=uses_ldap_student_profile(user),
    )

@app.route('/logout')
def logout():
    if session.get('user') or session.get('admin_user'):
        log_event('auth.signed_out')
    session.clear()
    return redirect(url_for('home'))

# 
# ADMIN ROUTES
# 

@app.route('/admin') 
def admin_panel():
    if is_administrator():
        return redirect(url_for('admin_dashboard'))
    return render_template('admin.html')


def admin_required(view):
    """Require an authenticated administrator for a route."""
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not is_administrator():
            log_event('security.access_denied', level=logging.WARNING, reason='admin_required')
            return redirect(url_for('admin_panel'))
        return view(*args, **kwargs)

    return wrapped


def csrf_token():
    """Return the current session's CSRF token, creating it when needed."""
    token = session.get('_csrf_token')
    if not token:
        token = secrets.token_urlsafe(32)
        session['_csrf_token'] = token
    return token


app.jinja_env.globals['csrf_token'] = csrf_token


def validate_csrf_token():
    expected_token = session.get('_csrf_token', '')
    supplied_token = request.form.get('_csrf_token', '')
    if not expected_token or not secrets.compare_digest(expected_token.encode(), supplied_token.encode()):
        log_event('security.csrf_rejected', level=logging.WARNING)
        abort(400, description="Invalid or missing CSRF token.")


def csrf_protected(view):
    """Reject state-changing requests without the session's CSRF token."""
    @wraps(view)
    def wrapped(*args, **kwargs):
        validate_csrf_token()
        return view(*args, **kwargs)

    return wrapped


def _signed_in_student():
    """Return the active student's saved account, or None for guests, administrators and banned accounts."""
    user = session.get('user')
    if not user or is_administrator():
        return None
    account = get_user_by_email(user.get('email'))
    return account if account and not account.get('is_banned') else None


@app.route('/profile')
def student_profile():
    """Return the profile panel that opens from the dashboard."""
    account = _signed_in_student()
    if account is None:
        abort(401)
    hall = _leaderboard(normalize_email(account['email']))
    mine = hall and hall['my_badges']
    earned = set(mine['earned']) | ({'card'} if badges.has_details(account) else set()) if mine else None
    try:
        streak = streaks.banners(account['id'])
    except Exception:
        app.logger.exception('Could not load streak banners')
        streak = {'best': 0, 'shown': 0}
    given = load_rewards([account['id']])
    owned, banners = given.owned(account['id'], earned or (), streak['best'])
    response = app.make_response(render_template(
        'student-profile.html', account=account, user=session['user'], hall=hall,
        rank=hall_of_fame.rank_text(hall, hall['me']) if hall else None, year=hall_of_fame.year(account.get('semester_no')),
        earned=None if earned is None else owned, streak=streak, banners=banners,
        progress={**mine['progress'], **dict.fromkeys(given.removed(account['id'], 'badge'), rewards.REMOVED)} if mine else {},
        removed=given.removed(account['id'], 'banner'), uploaded=uploaded_art(given, owned | banners),
        banner=account['banner'] if account['banner'] in banners else '',
        can_change_password=not uses_ldap_student_profile(session['user'])))
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.route('/profile/new-badges')
def new_badges():
    """List the rare badges whose film this student has not seen yet."""
    account = _signed_in_student()
    if account is None:
        abort(401)
    try:
        waiting = badge_films.unseen(account['id'], normalize_email(account['email']), app.config['ADMIN_EMAILS'])
    except Exception:
        app.logger.exception('Could not look for new badges')
        waiting = {'badges': [], 'given': []}
    response = jsonify(waiting)
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.route('/profile/badges-seen', methods=['POST'])
@csrf_protected
def badges_seen():
    account = _signed_in_student()
    if account is None:
        abort(401)
    badge_films.mark_seen(account['id'], request.form.getlist('badge'))
    return '', 204


@app.route('/profile/course', methods=['POST'])
@csrf_protected
def save_student_course():
    account = _signed_in_student()
    if account is None:
        return jsonify(message='Please sign in again.'), 401
    try:
        saved = update_student_course(account['email'], request.form.get('department'), request.form.get('semester_no'))
    except ValueError as error:
        return jsonify(message=str(error)), 400
    except department_service.DepartmentUnavailable:
        app.logger.exception('Could not validate a student branch')
        saved = False
    if not saved:
        return jsonify(message='Your details could not be saved. Please try again.'), 503
    return jsonify(message='Saved')


@app.route('/profile/banner', methods=['POST'])
@csrf_protected
def save_student_banner():
    """Save a banner the student has, or none for the plain profile."""
    account = _signed_in_student()
    if account is None:
        return jsonify(message='Please sign in again.'), 401
    chosen = request.form.get('banner', '')
    try:
        allowed = not chosen or rewards_service.has(account, 'banner', chosen, app.config['ADMIN_EMAILS'])
    except Exception:
        app.logger.exception('Could not check a banner')
        return jsonify(message='Your badges could not be checked. Please try again.'), 503
    if not allowed:
        return jsonify(message='You have not unlocked this banner yet.'), 403
    if not save_banner(account['id'], chosen):
        return jsonify(message='Your banner could not be saved. Please try again.'), 503
    return jsonify(message='Saved')


@app.route('/profile/streak-shown', methods=['POST'])
@csrf_protected
def streak_shown():
    account = _signed_in_student()
    if account is None:
        abort(401)
    streaks.mark_shown(account['id'])
    return '', 204


@app.route('/profile/password', methods=['POST'])
@csrf_protected
def change_student_password():
    """Change a Bookshelf password. College passwords belong to the college directory."""
    account = _signed_in_student()
    if account is None:
        return jsonify(message='Please sign in again.'), 401
    if uses_ldap_student_profile(session['user']):
        return jsonify(message='Your password is managed by the college.'), 403
    new_password = request.form.get('new_password', '')
    if new_password != request.form.get('confirm_password', ''):
        return jsonify(message='The new passwords do not match.'), 400
    try:
        changed = change_password(account['id'], request.form.get('current_password', ''), new_password)
    except ValueError as error:
        log_event('auth.password_change_failed', level=logging.WARNING, actor_id=account['id'])
        return jsonify(message=str(error)), 400
    if not changed:
        return jsonify(message='Your password could not be changed. Please try again.'), 503
    log_event('auth.password_changed', actor_id=account['id'])
    return jsonify(message='Password changed')


@app.route('/admin-dashboard')
@admin_required
def admin_dashboard():
    panel = request.args.get('panel')
    if panel not in {'overview', 'upload', 'library', 'users', 'student-uploads'}:
        panel = 'users' if 'q' in request.args else 'overview'

    if panel == 'upload':
        return render_template('admin-dashboard.html', panel=panel)
    if panel == 'student-uploads':
        settings = _student_upload_settings()
        return render_template('admin-dashboard.html', panel=panel, upload_settings=settings,
                               category_labels=contribution_categories.CATEGORY_LABELS), 503 if settings is None else 200
    if panel == 'library':
        resources = _admin_resource_rows(admin_library=True)
        return render_template('admin-dashboard.html', panel=panel, resources=resources), 503 if resources is None else 200
    if panel == 'users':
        users, warnings_by_user = _admin_user_directory()
        return render_template('admin-dashboard.html', panel=panel, users=users,
                               warnings_by_user=warnings_by_user)

    stats = get_resource_stats()
    pyq_total = None
    try:
        pyq_total = get_pyq_summary()['total']
    except Exception:
        app.logger.exception('Could not load PYQ statistics')
        flash('PYQ statistics are temporarily unavailable.', 'error')
    if not stats:
        flash('Resource statistics are temporarily unavailable.', 'error')
    storage_usage = None
    try:
        storage_usage = get_storage_usage()
    except (OSError, ValueError):
        app.logger.exception('Could not load storage usage')
    resources = _admin_resource_rows(limit=6)
    return render_template('admin-dashboard.html', panel=panel, resources=resources,
                           stats=stats, pyq_total=pyq_total, storage_usage=storage_usage)


def _admin_resource_rows(**filters):
    try:
        rows = get_resources(**filters)
    except ResourceLibraryUnavailable:
        app.logger.exception('Could not load the admin resource list')
        return None
    _set_resource_open_links(rows, 'admin_open_resource_pdf')
    return rows


def _admin_user_directory():
    try:
        users = search_users(request.args.get('q', ''))
    except AdminUserValidationError as error:
        users = []
        flash(str(error), "error")
    except AdminUserServiceError:
        users = []
        app.logger.exception("Could not load the admin user database")
        flash("The user database is currently unavailable.", "error")
    try:
        warnings_by_user = list_warnings_for_users(
            [managed_user['id'] for managed_user in users]
        )
    except (AdminUserValidationError, AdminUserServiceError):
        warnings_by_user = {}
        app.logger.exception("Could not load admin warning histories")
        flash("Warning histories could not be loaded.", "error")
    return users, warnings_by_user


def _moderation_redirect():
    return redirect(url_for('admin_dashboard', panel='users'))


@app.route('/admin/users/<int:user_id>/ban', methods=['POST'])
@admin_required
@csrf_protected
def admin_ban_user(user_id):
    try:
        updated = ban_user(user_id)
    except (AdminUserValidationError, AdminUserServiceError) as error:
        app.logger.exception("Could not ban user %s", user_id)
        flash(str(error), "error")
        return _moderation_redirect()

    flash("User banned successfully." if updated else "User not found.",
          "success" if updated else "error")
    return _moderation_redirect()


@app.route('/admin/users/<int:user_id>/badge', methods=['POST'])
@admin_required
@csrf_protected
def admin_contributor_badge(user_id):
    destination = url_for('admin_dashboard', panel='users', q=request.form.get('q', '')[:200])
    try:
        updated = set_contributor_badge(user_id, request.form.get('badge'))
    except (AdminUserValidationError, AdminUserServiceError) as error:
        if isinstance(error, AdminUserServiceError):
            app.logger.exception('Could not set contributor badge for user %s', user_id)
        flash(str(error), 'error')
        return redirect(destination)
    flash('Contributor badge saved.' if updated else 'User not found.', 'success' if updated else 'error')
    return redirect(destination)


@app.route('/admin/users/<int:user_id>/points', methods=['POST'])
@admin_required
@csrf_protected
def admin_contribution_points(user_id):
    destination = url_for('admin_dashboard', panel='users', q=request.form.get('q', '')[:200])
    try:
        total = adjust_contribution_points(
            user_id, request.form.get('action'), request.form.get('amount'),
            request.form.get('current_points'), app.config['ADMIN_EMAILS'])
    except (AdminUserValidationError, AdminUserServiceError) as error:
        if isinstance(error, AdminUserServiceError):
            app.logger.exception('Could not change contribution points for user %s', user_id)
        flash(str(error), 'error')
        return redirect(destination)
    if total is None:
        flash('User not found.', 'error')
    else:
        flash(f"Contribution points saved. New total: {total}.", 'success')
    return redirect(destination)


@app.route('/admin/users/<int:user_id>/unban', methods=['POST'])
@admin_required
@csrf_protected
def admin_unban_user(user_id):
    try:
        updated = unban_user(user_id)
    except (AdminUserValidationError, AdminUserServiceError) as error:
        app.logger.exception("Could not unban user %s", user_id)
        flash(str(error), "error")
        return _moderation_redirect()

    flash("User access restored." if updated else "User not found.",
          "success" if updated else "error")
    return _moderation_redirect()


@app.route('/admin/users/<int:user_id>/warn', methods=['POST'])
@admin_required
@csrf_protected
def admin_warn_user(user_id):
    actor = session.get('admin_user', {}).get('email', 'admin')
    try:
        warning_id = create_warning(user_id, request.form.get('message'), actor)
    except (AdminUserValidationError, AdminUserServiceError) as error:
        if isinstance(error, AdminUserServiceError):
            app.logger.exception("Could not warn user %s", user_id)
        flash(str(error), "error")
        return _moderation_redirect()

    flash("Warning sent successfully." if warning_id else "User not found.",
          "success" if warning_id else "error")
    return _moderation_redirect()


@app.route(
    '/admin/users/<int:user_id>/warnings/<int:warning_id>/delete',
    methods=['POST'],
)
@admin_required
@csrf_protected
def admin_delete_warning(user_id, warning_id):
    try:
        deleted = delete_warning(user_id, warning_id)
    except (AdminUserValidationError, AdminUserServiceError) as error:
        if isinstance(error, AdminUserServiceError):
            app.logger.exception(
                "Could not delete warning %s for user %s", warning_id, user_id
            )
        flash(str(error), "error")
        return _moderation_redirect()

    flash("Warning removed." if deleted else "Warning not found.",
          "success" if deleted else "error")
    return _moderation_redirect()




@app.route('/upload', methods=['POST'])
@admin_required
@csrf_protected
def upload():
    destination = url_for('admin_dashboard', panel='upload')

    # Extract form data
    category = (request.form.get('category') or '').strip().lower()
    branch = (request.form.get('branch') or '').strip().lower()
    semester = (request.form.get('semester') or '').strip()
    title = (request.form.get('title') or '').strip()
    subject_name = request.form.get('subject_name', '').strip() or None
    file = request.files.get('file_upload')

    if not all([category, branch, title, file]):
        flash("All required fields must be filled.", "error")
        return redirect(destination)

    if category not in contribution_categories.CATEGORY_LABELS or (
        branch != 'as' and (semester not in ALLOWED_SEMESTERS or branch not in {
            item['code'].lower() for item in site_departments()
        })
    ):
        flash("Invalid category, branch, or semester.", "error")
        return redirect(destination)
    if branch == 'as':
        semester = APPLIED_SCIENCE_SEMESTER

    if len(title) > 500 or (subject_name and len(subject_name) > 255):
        flash("The title or subject name is too long.", "error")
        return redirect(destination)

    original_filename = secure_filename(file.filename or '')
    if not original_filename:
        flash("No file selected.", "error")
        return redirect(destination)

    extension = Path(original_filename).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        flash("Unsupported file type.", "error")
        return redirect(destination)

    if not file_content_matches_extension(file.stream, extension):
        flash("The file contents do not match the selected file type.", "error")
        return redirect(destination)

    file.stream.seek(0, os.SEEK_END)
    file_size = file.stream.tell()
    file.stream.seek(0)

    if file_size <= 0:
        flash("The selected file is empty.", "error")
        return redirect(destination)

    if file_size > MAX_UPLOAD_BYTES:
        flash("Files must be 50 MB or smaller.", "error")
        return redirect(destination)

    upload_result = upload_file(file.stream, original_filename, category)

    if not upload_result or not upload_result.get("blob_url"):
        flash("The file could not be saved. Please try again.", "error")
        return redirect(destination)

    blob_url = upload_result["blob_url"]

    resource_id = add_resource(
        title=title,
        category=category,
        branch=branch,
        semester=semester,
        blob_url=blob_url,
        file_name=original_filename,
        file_size=file_size,
        status="verified",       # Admin uploads are verified by default
        uploaded_by=session.get('admin_user', {}).get('email', 'admin'),
        subject_name=subject_name,
    )

    if not resource_id:
        cleanup_succeeded = delete_file(blob_url)
        if cleanup_succeeded:
            flash("The database save failed, so the uploaded file was removed.", "error")
        else:
            app.logger.error("Could not clean up an uploaded resource after a database failure")
            flash("The database save failed and the uploaded file could not be removed.", "error")
        return redirect(destination)

    flash(f"'{title}' uploaded successfully!", "success")
    return redirect(destination)



def _student_upload_settings():
    try:
        return contribution_categories.get_settings()
    except Exception:
        app.logger.exception('Could not load student upload settings')
        return None


@app.post('/admin/student-uploads/<category>')
@admin_required
@csrf_protected
def admin_set_student_uploads(category):
    state = request.form.get('state')
    if category not in contribution_categories.CATEGORY_LABELS or state not in ('open', 'paused'):
        abort(400, description='Invalid student upload setting.')
    try:
        contribution_categories.set_enabled(category, state == 'open', current_actor_email())
    except Exception:
        app.logger.exception('Could not update student upload settings')
        flash('The upload setting could not be saved. Please try again.', 'error')
    else:
        flash(f'Student uploads for {contribution_categories.CATEGORY_LABELS[category]} are {state}.', 'success')
    return redirect(url_for('admin_dashboard', panel='student-uploads'))


def _admin_library_url():
    filters = {key: request.args[key][:200] for key in ('resource_q', 'category', 'branch', 'status')
               if request.args.get(key)}
    return url_for('admin_dashboard', panel='library', **filters)


@app.post('/admin/notes/<int:resource_id>/pin')
@admin_required
@csrf_protected
def admin_note_pin(resource_id):
    state = request.form.get('state')
    if state not in ('pinned', 'unpinned'):
        abort(400, description='Choose a pin action.')
    try:
        saved = set_note_pin(resource_id, state == 'pinned', current_actor_email())
    except Exception:
        app.logger.exception('Could not update pin for note %s', resource_id)
        flash('The pin could not be saved. Please try again.', 'error')
    else:
        if saved:
            flash('Note pinned to the top.' if state == 'pinned' else 'Note unpinned.', 'success')
        else:
            flash('This note is unavailable for that action.', 'error')
    return redirect(_admin_library_url())


@app.route('/admin/toggle-status/<int:resource_id>', methods=['POST'])
@admin_required
@csrf_protected
def toggle_status(resource_id):
    """Set the resource status selected in the admin library."""
    destination = _admin_library_url()
    status = request.form.get('status')
    try:
        updated = contribution_service.set_resource_status(
            resource_id, status, actor_email=current_actor_email(), reason=request.form.get('reason'))
    except ValueError as error:
        flash(str(error), 'error')
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not change resource verification for %s', resource_id)
        flash('The resource status could not be saved. Please try again.', 'error')
    else:
        flash('Resource verification updated.' if updated else 'Resource not found.',
              'success' if updated else 'error')
    return redirect(destination)


@app.route('/admin/delete/<int:resource_id>', methods=['POST'])
@admin_required
@csrf_protected
def admin_delete(resource_id):
    """Remove a resource from the library and retain its history."""
    destination = _admin_library_url()
    try:
        removed = contribution_service.remove_resource(
            resource_id, actor_email=current_actor_email(), reason=request.form.get('reason'),
            silent=request.form.get('silent_removal') == 'yes')
    except ValueError as error:
        flash(str(error), 'error')
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not remove resource %s', resource_id)
        flash('Removal could not be completed. Please try again.', 'error')
    else:
        flash('Resource removed.' if removed else 'Resource is already removed or missing.',
              'success' if removed else 'error')
    return redirect(destination)


@app.errorhandler(RequestEntityTooLarge)
def handle_file_too_large(_error):
    if request.endpoint == 'contribute':
        return _contribution_response('Selected files must total 50 MB or less.', 413)
    if request.endpoint == 'admin_import_bulk_pyq':
        return jsonify(error='PDFs must be 50 MB or smaller.'), 413
    if request.endpoint in {'admin_ui_editor_add_department', 'ui_editor_add_department'}:
        flash('Department icons must be 2 MB or smaller.', 'error')
        editor = 'admin_ui_editor_dashboard' if is_administrator() else 'ui_editor_dashboard'
        return redirect(url_for(editor, _anchor='departmentsHeading'))
    flash("Files must be 50 MB or smaller.", "error")
    if is_administrator():
        if request.endpoint == 'upload':
            return redirect(url_for('admin_dashboard', panel='upload'))
        if request.endpoint == 'admin_upload_pyq':
            return redirect(url_for('admin_pyqs'))
    endpoint = 'admin_dashboard' if session.get('is_admin') else 'admin_panel'
    return redirect(url_for(endpoint))


@app.route('/api/resources')
def api_resources():
    """Return public metadata for verified resources filtered by category, branch, or semester."""
    category = request.args.get('category')
    if category == 'pyq':
        return api_pyqs()
    branch = request.args.get('branch', '').strip().lower() or None
    semester = request.args.get('semester')

    try:
        resources = get_resources(category=category, branch=branch, semester=semester, status="verified")
    except ResourceLibraryUnavailable:
        app.logger.exception('Could not load the public resource list')
        return jsonify(error='The resource library is temporarily unavailable.'), 503

    public_fields = {'id', 'title', 'category', 'branch', 'semester', 'blob_url', 'file_name',
                     'file_size', 'status', 'subject_name', 'created_at'}
    public_resources = []
    for row in resources:
        resource = {field: value for field, value in row.items() if field in public_fields}
        if branch == 'as' or resource['branch'].lower() == 'as':
            resource['semester'] = None
        reference = resource['blob_url']
        if is_local_storage_url(reference) or is_private_contribution_url(reference):
            resource['blob_url'] = url_for('open_resource_file', resource_id=resource['id'], _external=True)
        else:
            resource['blob_url'] = _external_file_url(reference)
        public_resources.append(resource)
    return jsonify(public_resources)


@app.route('/pyqs')
def pyqs():
    return _pyq_catalogue(False)


def _pdf_preview_enabled():
    try:
        return ui_settings_service.get_settings()['pyq_preview_enabled']
    except ui_settings_service.AppearanceUnavailable:
        app.logger.warning('Could not load the PDF preview setting')
        return False


@app.get('/pyqs/<int:paper_id>/preview.pdf')
def pyq_preview_pdf(paper_id):
    """Serve a short copy of a catalogued paper to the preview viewer."""
    if not _pdf_preview_enabled():
        return 'PDF preview is unavailable.', 404, {'Cache-Control': 'no-store'}
    return _serve_pyq_pdf(paper_id, preview=True)


@app.get('/admin/pyqs/<int:paper_id>/open.pdf')
@admin_required
def admin_open_pyq_pdf(paper_id):
    return _serve_pyq_pdf(paper_id)


@app.get('/pyqs/<int:paper_id>/open.pdf')
def open_pyq_pdf(paper_id):
    return _serve_pyq_pdf(paper_id)


@app.get('/pyqs/<int:paper_id>/download')
def download_pyq_pdf(paper_id):
    return _serve_pyq_pdf(paper_id, attachment=True)


def _serve_pyq_pdf(paper_id, *, preview=False, attachment=False):
    try:
        paper = pyq_query('SELECT blob_url, original_filename FROM pyqs WHERE id = %s', (paper_id,), one=True)
    except Exception:
        app.logger.warning('PYQ lookup unavailable for paper %s', paper_id)
        abort(503, 'This PDF is temporarily unavailable. Please try again shortly.')
    if paper is None:
        abort(404)
    filename = f'paper-{paper_id}.pdf'
    reference = paper['blob_url']
    if preview:
        return _serve_inline_pdf(filename, load_preview_pdf, reference)
    if attachment:
        original_name = secure_filename(paper.get('original_filename') or '')
        if original_name.lower().endswith('.pdf'):
            filename = original_name
    local = is_local_storage_url(reference)
    if local or attachment:
        if not supports_preview_url(reference, 'pyq'):
            abort(404)
        if local:
            return _serve_local_file(reference, 'pyq', filename, 'application/pdf', attachment=attachment)
        try:
            return _send_archive_download(open_resource_blob(reference), filename, 'application/pdf')
        except (OSError, RuntimeError):
            abort(503, 'The PDF could not be downloaded. Please try again shortly.')
    return _serve_inline_pdf(filename, load_resource_pdf, reference, 'pyq')


def _serve_inline_pdf(filename, load, *load_args):
    try:
        document = load(*load_args)
    except (ValueError, RuntimeError):
        app.logger.warning('PDF unavailable for %s', filename)
        abort(503, 'This PDF is temporarily unavailable. Please try again shortly.')
    return _send_storage_file(document, filename, 'application/pdf')


def _send_storage_file(document, filename, mimetype, *, attachment=False, conditional=True):
    response = send_file(document, mimetype=mimetype, as_attachment=attachment,
                         download_name=filename, conditional=conditional)
    response.headers['Cache-Control'] = 'private, no-store'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response


def _send_archive_download(blob, filename, mimetype):
    try:
        response = _send_storage_file(blob.raw, filename, mimetype, attachment=True, conditional=False)
        for header in ('Content-Length', 'Content-Encoding'):
            if blob.headers.get(header):
                response.headers[header] = blob.headers[header]
    except Exception:
        blob.close()
        raise
    response.direct_passthrough = False
    response.call_on_close(blob.close)
    return response


def _serve_local_file(reference, category, filename, mimetype, *, attachment=False):
    path = resource_path(reference, category, private=is_private_contribution_url(reference))
    if path is None:
        abort(404)
    try:
        return _send_storage_file(path, filename, mimetype, attachment=attachment,
                                  conditional=not attachment)
    except FileNotFoundError:
        abort(404, 'The stored file could not be found.')
    except OSError:
        app.logger.warning('A stored file could not be opened')
        abort(503, 'The file is temporarily unavailable. Please try again.')


def _pyq_open_url(paper, *, admin=False, external=False):
    reference = paper['blob_url']
    local = is_local_storage_url(reference)
    if local or (admin and paper['can_open_pdf']):
        endpoint = 'admin_open_pyq_pdf' if admin else 'open_pyq_pdf'
        return url_for(endpoint, paper_id=paper['id'], _external=external)
    return _external_file_url(reference)


@app.route('/api/pyqs')
def api_pyqs():
    try:
        page = int(request.args.get('page', '1'))
        year = int(request.args['year']) if request.args.get('year') else None
        if not 1 <= page <= 1000000 or (year is not None and not 1900 <= year <= 9999):
            raise ValueError()
    except ValueError:
        return jsonify(error='Invalid page or year.'), 400
    try:
        papers, total = list_pyqs(request.args.get('q', '').strip()[:200], year, page)
        items = [{key: paper[key] for key in
                  ('id', 'title', 'subject_code', 'subject_name', 'year', 'blob_url')}
                 for paper in papers]
        for item in items:
            item['category'] = 'pyq'
            item['blob_url'] = _pyq_open_url(item, external=True)
        return jsonify(items=items, total=total, page=page, page_size=50)
    except Exception:
        app.logger.exception('Could not load PYQ API')
        return jsonify(error='The PYQ catalogue is temporarily unavailable.'), 503


def _pyq_catalogue(admin):
    search = request.args.get('q', '').strip()[:200]
    try:
        page = max(1, int(request.args.get('page', '1')))
        year = int(request.args['year']) if request.args.get('year') else None
        if page > 1000000 or (year is not None and not 1900 <= year <= 9999):
            raise ValueError()
    except ValueError:
        abort(400, 'Invalid page or year.')
    try:
        papers, total = list_pyqs(search, year, page)
        archive = get_pyq_summary()
    except Exception:
        app.logger.exception('Could not load PYQs')
        return 'The PYQ catalogue is temporarily unavailable.', 503
    for paper in papers:
        paper['can_download'] = supports_preview_url(paper['blob_url'], 'pyq')
        paper['can_open_pdf'] = paper['can_download'] and (paper.get('file_size') or 0) <= MAX_PREVIEW_BYTES
        paper['open_url'] = _pyq_open_url(paper, admin=admin)
    return render_template('admin-pyqs.html' if admin else 'pyqs.html', papers=papers, total=total, page=page,
                           search=search, year=year, admin=admin, archive=archive,
                           understood=library_search.plan_search(search).meaning if search and papers else None,
                           pyq_preview_enabled=not admin and any(paper['can_open_pdf'] for paper in papers)
                           and _pdf_preview_enabled())


@app.route('/admin/pyqs')
@admin_required
def admin_pyqs():
    return _pyq_catalogue(True)


@app.get('/admin/pyqs/bulk-upload')
@admin_required
def admin_bulk_pyqs():
    return render_template('admin-pyq-bulk-upload.html', max_pdf_bytes=MAX_UPLOAD_BYTES,
                           max_exam_year=datetime.now().year + 1)


@app.route('/admin/pyqs/<int:paper_id>/rename', methods=['POST'])
@admin_required
@csrf_protected
def admin_rename_pyq(paper_id):
    try:
        saved = rename_pyq(paper_id, request.form.get('subject_name'), request.form.get('expected_name'))
        flash('Subject name updated.' if saved else 'This paper was removed or changed since you opened it. Refresh and try again.',
              'success' if saved else 'error')
    except ValueError as error:
        flash(str(error), 'error')
    except Exception:
        app.logger.exception('Could not rename PYQ %s', paper_id)
        flash('The name could not be saved. Please try again.', 'error')
    try:
        page = max(1, min(1000000, int(request.form.get('page', '1'))))
        year = int(request.form['filter_year']) if request.form.get('filter_year') else ''
        if year and not 1900 <= year <= 9999:
            year = ''
    except ValueError:
        page, year = 1, ''
    return redirect(url_for('admin_pyqs', q=request.form.get('q', '')[:200], year=year, page=page))


def _import_submitted_pyq():
    file = request.files.get('file_upload')
    if not file or not file.filename:
        raise ValueError('Choose a PDF file.')
    filename = file.filename.replace('\\', '/').rsplit('/', 1)[-1]
    return import_pdf(file.stream, filename, request.form.get('subject_code'),
                      request.form.get('subject_name'), request.form.get('year'),
                      session['admin_user']['email'])


@app.route('/admin/pyqs/upload', methods=['POST'])
@admin_required
@csrf_protected
def admin_upload_pyq():
    try:
        _, created = _import_submitted_pyq()
        flash('PYQ uploaded.' if created else 'This PDF is already in the catalogue.', 'success')
    except ValueError as error:
        flash(str(error), 'error')
    except Exception:
        app.logger.exception('PYQ upload failed')
        flash('PYQ upload failed. Please retry or check the server log.', 'error')
    return redirect(url_for('admin_pyqs'))


@app.post('/admin/pyqs/bulk-upload')
@admin_required
@csrf_protected
def admin_import_bulk_pyq():
    try:
        paper_id, created = _import_submitted_pyq()
    except ValueError as error:
        return jsonify(error=str(error)), 422
    except Exception:
        app.logger.exception('Bulk PYQ upload failed')
        return jsonify(error='The server could not save this PDF. Try again.'), 503
    return jsonify(status='uploaded' if created else 'duplicate', paper_id=paper_id), 201 if created else 200


@app.route('/admin/pyqs/<int:paper_id>/delete', methods=['POST'])
@admin_required
@csrf_protected
def admin_delete_pyq(paper_id):
    try:
        removed = delete_pyq(paper_id)
        flash('PYQ deleted.' if removed else 'PYQ not found.', 'success' if removed else 'error')
    except PaperStorageError as error:
        flash(str(error), 'error')
    except Exception:
        app.logger.exception('PYQ deletion failed')
        flash('PYQ deletion failed. Please retry.', 'error')
    return redirect(url_for('admin_pyqs'))


def _leaderboard(viewer=None):
    try:
        leaders = get_contribution_leaderboard(app.config['ADMIN_EMAILS'])
    except Exception:
        app.logger.exception('Could not load the contribution leaderboard')
        return None
    now, holding, standings = datetime.min, {}, None
    try:
        now, uploads = get_contribution_history(app.config['ADMIN_EMAILS'])
        holding, breakers = hall_of_fame.replay(badges.point_changes(uploads))
        standings = badges.standings(uploads, breakers)
    except Exception:
        # The ranking is still useful without the holding times and badges.
        app.logger.exception('Could not work out the Hall of Fame holding times and badges')
    given = load_rewards([leader['user_id'] for leader in leaders])
    hall = hall_of_fame.build(leaders, holding, now, standings, viewer, given)
    students = [spot['winner'] for spot in hall['podium'] if spot['winner']] + hall['others']
    hall['uploaded'] = uploaded_art(given, {key for student in students for key in (student['banner'], *student['badges'])})
    hall['me'] = next((student for student in students if student['me']), None)
    hall['my_badges'] = standings[viewer] if standings is not None and viewer else None
    return hall


def _contribution_response(message, status=400, resource_id=None):
    """Use JSON for the upload UI and flashes for ordinary form submissions."""
    if request.accept_mimetypes.best == 'application/json':
        payload = {'message': message}
        if resource_id is not None:
            payload['resource_id'] = resource_id
            payload['leaderboard_html'] = render_template('contribution-rankings.html',
                                                          hall=_leaderboard(normalize_email(current_actor_email())))
        return jsonify(payload), status
    flash(message, 'success' if status < 400 else 'error')
    return redirect(url_for('my_contributions' if resource_id is not None else 'contribute'))


@app.route('/contribute', methods=['GET', 'POST'])
def contribute():
    admin = is_administrator()
    identity = session.get('admin_user') if admin else session.get('user')
    email = normalize_email((identity or {}).get('email'))
    if not email:
        if request.method == 'POST' and request.accept_mimetypes.best == 'application/json':
            return _contribution_response('Please sign in before uploading a contribution.', 401)
        return redirect(url_for('login'))

    try:
        profile = get_user_by_email(email)
    except Exception:
        app.logger.exception('Could not verify contribution access')
        if request.method == 'POST':
            return _contribution_response('Your account could not be checked. Please try again.', 503)
        abort(503, description='Your account could not be checked. Please try again.')
    if not profile or profile.get('is_banned'):
        session.clear()
        message = (STUDENT_BAN_MESSAGE
                   if profile else 'Your account could not be loaded. Please sign in again.')
        if request.method == 'POST' and request.accept_mimetypes.best == 'application/json':
            return _contribution_response(message, 401)
        flash(message, 'error')
        return redirect(url_for('login'))

    if request.method == 'GET':
        labels = contribution_categories.CATEGORY_LABELS
        settings = dict.fromkeys(labels, True) if admin else _student_upload_settings()
        return render_template('contribute.html', contribution_max_bytes=MAX_UPLOAD_BYTES,
                               contribution_max_photos=MAX_CONTRIBUTION_PHOTOS, hall=_leaderboard(email),
                               category_labels=labels, upload_settings=settings)

    expected_token = session.get('_csrf_token', '')
    supplied_token = request.form.get('_csrf_token', '')
    if not expected_token or not supplied_token or not secrets.compare_digest(expected_token.encode(), supplied_token.encode()):
        return _contribution_response('Your upload session expired. Refresh this page and try again.', 400)
    if request.form.get('accept_terms') != 'yes':
        return _contribution_response('Accept the Contribution Terms and Conditions before uploading.')

    category = request.form.get('category', '').strip().lower()
    branch = request.form.get('branch', '').strip().lower()
    semester = request.form.get('semester', '').strip()
    subject = request.form.get('subject', '').strip()
    title = request.form.get('title', '').strip()
    if not title:
        return _contribution_response('Enter a document title.')
    if category not in contribution_categories.CATEGORY_LABELS:
        return _contribution_response('Choose a valid category.')
    if branch == 'as':
        semester = APPLIED_SCIENCE_SEMESTER
    elif semester not in CONTRIBUTION_SEMESTERS:
        return _contribution_response('Choose a valid semester for this branch.')
    if not admin:
        settings = _student_upload_settings()
        if settings is None:
            return _contribution_response('Upload settings are temporarily unavailable. Please try again.', 503)
        if not settings[category]:
            return _contribution_response(str(contribution_categories.UploadsPaused(category)), 403)
    if branch != 'as':
        try:
            departments = app.config.get('DEPARTMENT_LOADER', department_service.list_departments)
            valid_branches = {item['code'].lower() for item in departments()}
        except Exception:
            app.logger.exception('Could not validate the contribution department')
            return _contribution_response('Departments are temporarily unavailable. Please try again.', 503)
        if branch not in valid_branches:
            return _contribution_response('Choose a valid branch.')
    if not subject or len(subject) > 255 or len(title) > 500 or '\x00' in subject or '\x00' in title:
        return _contribution_response('Enter a subject of up to 255 characters and a title of up to 500 characters.')

    fields = [(name, file) for name, file in request.files.items(multi=True) if file.filename]
    field_names = {name for name, _ in fields}
    if len(field_names) > 1 or field_names - {'file', 'camera_file'}:
        return _contribution_response('Select a file using the contribution form.')
    files = [file for _, file in fields]
    try:
        with prepare_contribution_upload(files, MAX_UPLOAD_BYTES) as (stream, original_filename, file_size):
            upload_result = upload_file(stream, original_filename, category, private=True)
    except ContributionUploadError as error:
        return _contribution_response(str(error), error.status)
    except Exception:
        app.logger.exception('Contribution upload failed')
        upload_result = None
    if not upload_result or not upload_result.get('blob_url'):
        return _contribution_response('The file could not be uploaded. Please try again.', 503)

    blob_url = upload_result['blob_url']
    save_error = 'Your contribution could not be saved. Please try again.'
    save_status = 503
    try:
        resource_id = add_resource(
            title=title, category=category, branch=branch, semester=semester,
            blob_url=blob_url, file_name=original_filename, file_size=file_size,
            status='pending', uploaded_by=email, subject_name=subject, student_upload=not admin,
        )
    except contribution_categories.UploadsPaused as error:
        resource_id = None
        save_error, save_status = str(error), 403
    except Exception:
        app.logger.exception('Could not save contribution metadata')
        resource_id = None
    if not resource_id:
        try:
            cleanup_succeeded = delete_file(blob_url)
        except Exception:
            app.logger.exception('Could not clean up the failed contribution')
            cleanup_succeeded = False
        if not cleanup_succeeded:
            app.logger.error('Could not remove the stored contribution after its database save failed')
        return _contribution_response(save_error, save_status)

    return _contribution_response('Contribution uploaded and waiting for approval.', 201, resource_id)


def contribution_account_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        identity = session.get('admin_user') if is_administrator() else session.get('user')
        email = normalize_email((identity or {}).get('email'))
        profile = get_user_by_email(email) if email else None
        if not profile:
            return redirect(url_for('login'))
        if profile.get('is_banned'):
            abort(403, 'This account cannot access contributions.')
        return view(email, *args, **kwargs)

    return wrapped


def contribution_page():
    try:
        page = int(request.args.get('page', 1))
        if 1 <= page <= 100000:
            return page
    except ValueError:
        pass
    abort(400, 'Choose a valid page.')


@app.get('/dashboard/contributions')
@contribution_account_required
def my_contributions(email):
    page = contribution_page()
    try:
        contributions, total = contribution_service.list_contributions(email, page)
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not load contribution history')
        return render_template('my-contributions.html', error='Your contribution history is temporarily unavailable.'), 503
    return render_template('my-contributions.html', contributions=contributions, page=page, total=total,
                           more=page * contribution_service.PAGE_SIZE < total,
                           removal_reasons=contribution_service.REMOVAL_REASONS,
                           max_reason_details_length=contribution_service.MAX_REASON_DETAILS_LENGTH)


@app.post('/dashboard/contributions/<int:resource_id>/delete-pending')
@contribution_account_required
@csrf_protected
def delete_pending_contribution(email, resource_id):
    page = contribution_page()
    if request.form.get('confirm_delete') != 'yes':
        abort(400, 'Confirm deletion of your pending upload.')
    try:
        deleted = contribution_service.delete_pending_contribution(resource_id, email)
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not delete pending contribution %s', resource_id)
        flash('The upload could not be deleted. Please try again.', 'error')
    else:
        flash('Pending upload deleted.' if deleted else 'This upload is no longer available to delete.',
              'success' if deleted else 'error')
    return redirect(url_for('my_contributions', page=page))


@app.post('/dashboard/contributions/<int:resource_id>/request-removal')
@contribution_account_required
@csrf_protected
def request_contribution_removal(email, resource_id):
    page = contribution_page()
    try:
        submitted = contribution_service.request_removal(
            resource_id, email, request.form.get('reason', ''),
            reason_option=request.form.get('reason_option'))
    except ValueError as error:
        flash(str(error), 'error')
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not save removal request for contribution %s', resource_id)
        flash('Your request could not be saved. Please try again.', 'error')
    else:
        flash('Removal request sent for review.' if submitted else 'A new removal request is unavailable for this contribution.',
              'success' if submitted else 'error')
    return redirect(url_for('my_contributions', page=page))


@app.get('/admin/contributions/removal-requests')
@admin_required
def admin_removal_requests():
    page = contribution_page()
    try:
        pending, more = contribution_service.list_removal_requests(page)
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not load contribution removal requests')
        return render_template('admin-removal-requests.html', error='Removal requests are temporarily unavailable.'), 503
    return render_template('admin-removal-requests.html', pending=pending, page=page, more=more)


@app.post('/admin/contributions/<int:resource_id>/removal-decision')
@admin_required
@csrf_protected
def admin_removal_decision(resource_id):
    decision = request.form.get('decision')
    if decision not in ('approve', 'decline'):
        abort(400, 'Choose a removal decision.')
    if decision == 'approve' and request.form.get('confirm_delete') != 'yes':
        abort(400, 'Confirm removal of the contribution file.')
    try:
        requested_at = datetime.fromisoformat(request.form.get('requested_at', ''))
        if requested_at.tzinfo is None:
            raise ValueError('Missing time zone.')
        # The database stores the decision token as a UTC datetime.
        requested_at = requested_at.astimezone(timezone.utc).replace(tzinfo=None)
    except (ValueError, OverflowError):
        abort(400, 'Refresh the page and select a removal request.')
    try:
        actor = current_actor_email()
        if decision == 'approve':
            changed = contribution_service.remove_resource(
                resource_id, requested_at=requested_at, actor_email=actor, reason=request.form.get('reason'),
                silent=request.form.get('silent_removal') == 'yes')
            message = 'Request approved. Contribution removed from the library.'
        else:
            changed = contribution_service.decline_removal(resource_id, requested_at, actor_email=actor)
            message = 'Request declined. Contribution kept.'
    except ValueError as error:
        flash(str(error), 'error')
    except contribution_service.ContributionUnavailable:
        app.logger.exception('Could not resolve removal request for contribution %s', resource_id)
        flash('The decision could not be saved. Please try again.', 'error')
    else:
        flash(message if changed else 'This request is no longer pending.', 'success' if changed else 'error')
    return redirect(url_for('admin_removal_requests'))


@app.route('/books')
def books():
    return _resource_catalogue('book', 'Digital Books', 'books')

@app.route('/notes')
def notes():
    return _resource_catalogue('notes', 'Notes', 'notes')


def _resource_has_pdf(resource):
    if (resource.get('file_size') or 0) > MAX_PREVIEW_BYTES:
        return False
    return _resource_file_name(resource).lower().endswith('.pdf')


def _resource_file_name(resource):
    filename = resource.get('file_name')
    if not filename:
        try:
            filename = unquote(urlsplit(resource['blob_url']).path)
        except ValueError:
            filename = ''
    filename = Path(filename.replace('\\', '/')).name
    return filename if filename.isprintable() and filename != '..' else f"resource-{resource['id']}"


def _set_resource_open_links(resources, pdf_endpoint, category=None):
    for resource in resources:
        blob_url = resource['blob_url']
        resource_category = category or resource['category']
        private = is_private_contribution_url(blob_url)
        local = is_local_storage_url(blob_url)
        in_storage = private or supports_preview_url(blob_url, resource_category)
        resource['can_open_pdf'] = in_storage and _resource_has_pdf(resource)
        resource['can_download'] = in_storage and category in DOWNLOAD_CATEGORIES
        if resource['can_download']:
            name = _resource_file_name(resource)
            resource['download_only'] = name.lower().endswith(('.doc', '.docx', '.ppt', '.pptx'))
        if private and pdf_endpoint == 'admin_open_resource_pdf':
            resource['open_url'] = url_for('contribution_review_file', resource_id=resource['id'])
        elif resource['can_open_pdf']:
            resource['open_url'] = url_for(pdf_endpoint, resource_id=resource['id'])
        elif private or local:
            endpoint = 'admin_open_resource_file' if pdf_endpoint == 'admin_open_resource_pdf' else 'open_resource_file'
            resource['open_url'] = url_for(endpoint, resource_id=resource['id'])
        else:
            resource['open_url'] = _external_file_url(blob_url)


@app.get('/notes/<int:resource_id>/preview.pdf', defaults={'category': 'notes'})
@app.get('/books/<int:resource_id>/preview.pdf', defaults={'category': 'book'})
@app.get('/assignments/<int:resource_id>/preview.pdf', defaults={'category': 'assignment'})
@app.get('/mst-papers/<int:resource_id>/preview.pdf', defaults={'category': 'mst'})
def resource_preview_pdf(resource_id, category):
    if not _pdf_preview_enabled():
        return 'PDF preview is unavailable.', 404, {'Cache-Control': 'no-store'}
    return _serve_resource_pdf(resource_id, category, preview=True)


@app.get('/resources/<int:resource_id>/open.pdf')
def open_resource_pdf(resource_id):
    return _serve_resource_pdf(resource_id)


@app.get('/resources/<int:resource_id>/file')
def open_resource_file(resource_id):
    resource = get_resource_by_id(resource_id)
    if (not resource or resource['status'] != 'verified'
            or resource['category'] not in contribution_categories.CATEGORY_LABELS):
        abort(404)
    return _serve_resource_file(resource)


@app.get('/admin/resources/<int:resource_id>/file')
@admin_required
def admin_open_resource_file(resource_id):
    resource = get_resource_by_id(resource_id)
    if not resource or resource['status'] not in (None, 'pending', 'verified', 'unverified'):
        abort(404)
    return _serve_resource_file(resource)


def _serve_resource_file(resource, *, attachment=False):
    reference = resource['blob_url']
    if is_local_storage_url(reference):
        filename = _resource_file_name(resource)
        extension = Path(filename).suffix.lower()
        mimetype = mimetypes.guess_type(filename)[0] if extension in ALLOWED_EXTENSIONS else None
        inline = extension in {'.pdf', '.png', '.jpg', '.jpeg', '.webp'}
        return _serve_local_file(reference, resource['category'], filename,
                                 mimetype or 'application/octet-stream', attachment=attachment or not inline)
    if is_private_contribution_url(reference):
        return _serve_private_contribution(resource, attachment=attachment)
    if not attachment and supports_preview_url(reference, resource['category']):
        return redirect(reference)
    abort(404)


def _serve_private_contribution(resource, *, attachment=False, preview=False):
    filename = _resource_file_name(resource)
    mimetype = {'.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'}.get(
        Path(filename).suffix.lower())
    if mimetype is None:
        abort(404)
    try:
        document = load_private_contribution(resource['blob_url'], MAX_UPLOAD_BYTES)
        if preview:
            with document as source:
                document = create_pdf_preview(source)
    except (ValueError, RuntimeError):
        app.logger.warning('Contribution file unavailable for resource %s', resource['id'])
        abort(503, 'The file is temporarily unavailable. Please try again.')
    return _send_storage_file(document, filename, mimetype, attachment=attachment)


@app.post('/resources/<int:resource_id>/download')
@csrf_protected
def download_resource(resource_id):
    resource = get_resource_by_id(resource_id)
    if not resource or resource['category'] not in DOWNLOAD_CATEGORIES or resource['status'] != 'verified':
        abort(404)
    blob_url = resource['blob_url']
    private = is_private_contribution_url(blob_url)
    local = is_local_storage_url(blob_url)
    if not private and not supports_preview_url(blob_url, resource['category']):
        abort(404)
    filename = _resource_file_name(resource)
    blob = None
    response = _serve_resource_file(resource, attachment=True) if local or private else None
    if response is None:
        try:
            blob = open_resource_blob(blob_url)
        except RuntimeError:
            abort(503, 'The file is temporarily unavailable. Please try again.')
    try:
        if blob is not None:
            response = _send_storage_file(blob.raw, filename, 'application/octet-stream',
                                          attachment=True, conditional=False)
            for header in ('Content-Length', 'Content-Encoding'):
                if blob.headers.get(header):
                    response.headers[header] = blob.headers[header]
        identity = session.get('admin_user') if is_administrator() else session.get('user')
        identity = identity or {}
        available = record_resource_download(resource_id, identity.get('id'), normalize_email(identity.get('email')))
    except Exception:
        if blob is not None:
            blob.close()
        elif response is not None:
            response.close()
        app.logger.exception('Could not start download for resource %s', resource_id)
        abort(503, 'The download could not be started. Please try again.')
    if not available:
        response.close()
        if blob is not None:
            blob.close()
        abort(404)
    return response


@app.get('/admin/resources/<int:resource_id>/open.pdf')
@admin_required
def admin_open_resource_pdf(resource_id):
    return _serve_resource_pdf(resource_id, admin=True)


def _serve_resource_pdf(resource_id, expected_category=None, *, admin=False, preview=False):
    resource = get_resource_by_id(resource_id)
    if not resource or not _resource_has_pdf(resource):
        abort(404)
    category = resource['category']
    if (category not in CATEGORY_CONTAINER_MAP or (expected_category and category != expected_category)
            or (not admin and (resource['status'] != 'verified' or category == 'pyq'))):
        abort(404)
    reference = resource['blob_url']
    private = is_private_contribution_url(reference)
    if private and resource['status'] not in ('verified', 'unverified'):
        abort(404)
    filename = _resource_file_name(resource)
    if private and (preview or not is_local_storage_url(reference)):
        return _serve_private_contribution(resource, preview=preview)
    if is_local_storage_url(reference):
        if preview:
            return _serve_inline_pdf(filename, load_resource_preview_pdf, reference, category)
        return _serve_local_file(reference, category, filename, 'application/pdf')
    load = load_resource_preview_pdf if preview else load_resource_pdf
    return _serve_inline_pdf(filename, load, reference, category)


@app.route('/assignments')
def assignments():
    return _resource_catalogue('assignment', 'Assignments', 'assignments')


@app.route('/mst-papers')
def mst_papers():
    return _resource_catalogue('mst', 'MST Papers', 'mst_papers')


def _resource_catalogue(category, title, endpoint):
    branch = request.args.get('branch', '').strip().lower()
    semester = '' if branch == 'as' else request.args.get('semester', '').strip()
    search = request.args.get('q', '').strip()[:200]
    try:
        page = int(request.args.get('page', '1'))
        if not 1 <= page <= 1000000 or (branch and branch not in {item['code'].lower() for item in resource_departments()}) or (semester and semester not in ALLOWED_SEMESTERS):
            raise ValueError()
    except ValueError:
        abort(400, 'Invalid department, semester or page.')
    error = None
    try:
        resources, total = get_resource_catalogue(category, branch or None, semester or None, search, page)
        _set_resource_open_links(resources, 'open_resource_pdf', category)
        for resource in resources:
            uploader = normalize_email(resource.get('uploaded_by'))
            resource['is_admin_upload'] = uploader == 'admin' or uploader in app.config['ADMIN_EMAILS']
            resource['uploader_label'] = (
                'Admin' if resource['is_admin_upload']
                else resource.get('contributor_name') or 'User'
            )
    except Exception:
        app.logger.exception('Could not load the %s catalogue', category)
        resources, total = [], 0
        error = 'This library is temporarily unavailable. Please try again shortly.'
    return render_template('resource-catalogue.html', title=title, endpoint=endpoint,
        resources=resources, total=total, branch=branch, semester=semester, search=search,
        page=page, error=error, category=category,
        understood=library_search.understood_as(search) if search and resources else None,
        pdf_preview_enabled=any(item['can_open_pdf'] for item in resources) and _pdf_preview_enabled()), 503 if error else 200


def site_departments():
    if not hasattr(g, 'site_departments'):
        try:
            g.site_departments = app.config.get('DEPARTMENT_LOADER', department_service.list_departments)()
        except department_service.DepartmentUnavailable:
            app.logger.exception('Could not load the department catalogue')
            g.site_departments = department_service.DEFAULT_DEPARTMENTS
    return g.site_departments


def resource_departments():
    departments = list(site_departments())
    if not any(item['code'].lower() == 'as' for item in departments):
        departments.append({'code': 'AS', 'name': 'Applied Science'})
    return departments


@app.template_filter('resource_scope')
def resource_scope(branch, semester, short=False):
    if branch.lower() == 'as':
        return 'Applied Science'
    label = 'Sem' if short else 'Semester'
    return f'{branch.upper()} · {label} {semester}'


def _upload_date(created_at):
    """Return the calendar date in India for a stored UTC time."""
    return (created_at + timedelta(hours=5, minutes=30)).date() if created_at else None


def _external_file_url(url):
    try:
        parts = urlsplit(url or '')
        if (parts.scheme in ('http', 'https') and parts.hostname and not (parts.username or parts.password)
                and not is_private_contribution_url(url)):
            return url
    except ValueError:
        pass
    return None


@app.get('/search')
def search_library():
    query = library_search.normalize_query(request.args.get('q', ''))
    category = request.args.get('category') or None
    try:
        page = int(request.args.get('page', 1))
    except ValueError:
        abort(400, 'Invalid page.')
    if (category and category not in library_search.GROUPS) or not 1 <= page <= 100000:
        abort(400, 'Invalid resource type or page.')
    page = page if category else 1
    limit = library_search.PAGE_SIZE if category else library_search.GROUP_LIMIT
    groups = []
    error = None
    if query:
        try:
            rows = library_search.find_matches(query, category=category, offset=(page - 1) * limit, limit=limit)
        except Exception:
            app.logger.exception('Could not search the study-material catalogues')
            rows = []
            error = 'Search is temporarily unavailable. Please try again shortly.'
        by_category = {}
        for row in rows:
            by_category.setdefault(row['category'], []).append(row)
        for kind in library_search.group_order(query) if rows else ():
            anchor, label = library_search.GROUPS[kind]
            items = by_category.get(kind)
            if not items:
                continue
            if kind != 'pyq':
                _set_resource_open_links(items, 'open_resource_pdf', kind)
            for item in items:
                if kind == 'pyq':
                    item['open_url'] = _pyq_open_url(item)
                    item['metadata'] = f"Exam year · {item['year']}"
                    item['open_label'] = 'Open PDF'
                else:
                    item['metadata'] = resource_scope(item['branch'], item['semester'])
                    item['upload_date'] = _upload_date(item['created_at'])
                    item['open_label'] = 'Open PDF' if item['can_open_pdf'] else 'Open file'
            groups.append({'category': kind, 'anchor': anchor, 'label': label,
                           'items': items, 'total': items[0]['total']})
    request_plan = library_search.plan_search(query) if groups and not category else None
    found = {group['category'] for group in groups}
    requested = [(kind, library_search.GROUPS[kind][1]) for kind in request_plan.kinds] if request_plan else []
    return render_template(
        'library-search.html', query=query, groups=groups, category=category,
        shown_first=[label for kind, label in requested if kind in found] if len(groups) > 1 else [],
        not_found=[{'notes': 'notes', 'assignment': 'assignments', 'book': 'books'}.get(kind, label)
                   for kind, label in requested if kind not in found],
        needs_subject=bool(request_plan and not request_plan.required and 'pyq' not in found),
        category_label=library_search.GROUPS[category][1] if category else None,
        total=sum(group['total'] for group in groups), query_limit=library_search.QUERY_LIMIT,
        page=page, has_next=bool(category and groups and page * limit < groups[0]['total']),
        error=error, understood=library_search.understood_as(query) if groups else None,
    ), 503 if error else 200


@app.get('/api/search/suggestions')
def library_search_suggestions():
    query = library_search.normalize_query(request.args.get('q', ''))
    if len(query) < 2:
        return jsonify(items=[])
    try:
        rows = library_search.find_matches(query, limit=SUGGESTION_LIMIT)
        order = library_search.group_order(query)
        kinds = library_search.plan_search(query).kinds
    except Exception:
        app.logger.warning('Search suggestions are temporarily unavailable')
        return jsonify(items=[]), 503
    by_category = {}
    for row in rows:
        by_category.setdefault(row['category'], []).append(row)
    # Offer two of the requested kind and one of each other kind, then more of the requested kind.
    first_choice = 2 if len(kinds) == 1 else 1
    chosen = [row for kind in order for row in by_category.get(kind, [])[:first_choice if kind in kinds else 1]]
    chosen += [row for kind in kinds for row in by_category.get(kind, [])[first_choice:]]
    items = []
    for row in chosen[:SUGGESTION_LIMIT]:
        kind = row['category']
        if kind == 'pyq':
            open_url = _pyq_open_url(row)
            detail = row['year']
        else:
            _set_resource_open_links([row], 'open_resource_pdf', kind)
            open_url = row['open_url']
            detail = resource_scope(row['branch'], row['semester'], short=True)
        # A record without a usable file still leads to its matching results.
        items.append({'title': row['title'], 'category': f'{library_search.GROUPS[kind][1]} · {detail}',
                      'url': open_url or url_for('search_library', q=query, category=kind)})
    total = sum(group[0]['total'] for group in by_category.values())
    return jsonify(items=items, more_url=url_for('search_library', q=query) if total > len(items) else None)


@app.get('/api/site-effects')
def site_effects():
    try:
        settings = ui_settings_service.get_settings()
        # Pages opened before the seasons existed still ask for snowfall_enabled.
        response = jsonify(season=settings['season'], snowfall_enabled=settings['snowfall_enabled'])
    except Exception:
        app.logger.exception('Could not load website effects')
        response = jsonify(season='off', snowfall_enabled=False)
        response.status_code = 503
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.context_processor
def department_context():
    # Lazy: only templates with department controls need a database read.
    return {'site_departments': site_departments, 'resource_departments': resource_departments}


register_communications_routes(app, admin_required, csrf_protected, ADMIN_EMAILS)
register_role_routes(app, admin_required, csrf_protected, ADMIN_EMAILS)
register_user_manager_routes(app, csrf_protected, ADMIN_EMAILS)
register_contribution_review_routes(app, admin_required, csrf_protected, contribution_page, _serve_resource_file)
register_ui_editor_routes(app, admin_required, csrf_protected)
register_reward_routes(app, admin_required, csrf_protected, _signed_in_student)
register_admin_log_routes(app, admin_required)


@app.context_processor
def role_workspace_context():
    # Role guards have already loaded and checked these grants for this request.
    from flask import g
    return {'assigned_workspace_roles': getattr(g, 'assigned_workspace_roles', ()),
            'profile_roles': profile_roles}


@app.after_request
def private_page_response(response):
    if (
        request.endpoint in {'home', 'login', 'logout', 'auth_google', 'callback',
                             'contribution_review_file', 'open_resource_file', 'open_pyq_pdf', 'pyq_preview_pdf',
                             'download_pyq_pdf', 'open_resource_pdf', 'resource_preview_pdf', 'search_library',
                             'library_search_suggestions'}
        or request.path.startswith(('/dashboard', '/admin', '/contribute'))
    ):
        response.headers['Cache-Control'] = 'private, no-store'
    return response


if __name__ == '__main__':
    app.run(debug=os.getenv('FLASK_DEBUG') == '1', port=8000)
