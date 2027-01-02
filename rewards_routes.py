"""The Banners & badges pages for administrators, and the public page behind each gift link."""

import csv
from datetime import timedelta
from functools import wraps
from io import BytesIO, StringIO
import time

from flask import Response, abort, current_app, flash, g, jsonify, redirect, render_template, request, send_file, session, url_for
from werkzeug.exceptions import RequestEntityTooLarge

import admin_user_service
import badges
import reward_art as art
import rewards
import rewards_service as service
from admin_log_routes import _csv_cell as csv_cell
from badge_films import RARE
from database import save_banner
from role_access import current_actor_email, is_administrator
from rewards_service import INDIA, RewardError


# How long a gift stays with a visitor who went to sign in.
SIGN_IN_TIME = 30 * 60
JUST_CLAIMED = timedelta(minutes=1)
STATUS = {'open': ('Running', 'verified'), 'scheduled': ('Not started', 'unverified'), 'paused': ('Paused', 'unverified'),
          'full': ('Fully claimed', ''), 'ended': ('Ended', ''), 'gone': ('Item removed', 'banned')}
FINISHED = ('full', 'ended', 'gone')


# SHARED WITH THE DASHBOARD AND THE HALL OF FAME

def load_rewards(user_ids):
    """Read what was given and removed. Without it, students still see everything they earned."""
    try:
        return service.load(user_ids)
    except Exception:
        current_app.logger.exception('Could not load given banners and badges')
        return rewards.NO_REWARDS


def art_url(item, size='small'):
    """Return the address of an item's picture: 'small' for lists, 'full' for a large view."""
    if item.custom:
        return url_for('reward_art', item_id=item.id, version=item.version, size=size)
    if item.kind == 'badge':
        return url_for('static', filename=f"images/badges/{item.key}.{'webp' if item.key in RARE else 'svg'}", v='1')
    name = f'{item.key}.svg' if item.key in badges.FREE_BANNERS else f'{item.key}-small.webp'
    return url_for('static', filename=f'images/banners/{name}', v='1')


def uploaded_art(given, keys):
    """Describe uploaded items for the scripts that draw badges and banners."""
    drawn = {}
    for key in sorted(keys):
        item = given.items.get(key)
        if item:
            drawn[key] = {'key': key, 'kind': item.kind, 'name': item.name, 'about': item.about, 'custom': True,
                          'rare': item.frame in art.METALS, 'small': art_url(item),
                          'art': art_url(item, 'small' if item.kind == 'badge' else 'full')}
            if item.kind == 'banner':
                drawn[key]['row'] = art_url(item, 'row')
                if item.frame in art.METALS:
                    drawn[key]['frame'] = url_for('static', filename=art.overlay_file('banner', item.frame), v='1')
    return drawn


def claim_after_sign_in(student):
    """Claim the gift a student came for, and return its code. Signing in never fails because of a gift."""
    code = g.get('waiting_gift')
    if code:
        try:
            outcome = service.claim(code, student, current_app.config['ADMIN_EMAILS'], link_url=_profile_link())
        except Exception:
            # The gift page offers the claim again.
            current_app.logger.exception('Could not claim a gift after sign-in')
            outcome = None
        return None if outcome == 'missing' else code
    return None


def _profile_link():
    return url_for('dashboard', _anchor='profile')


# HOW TIMES ARE SHOWN

def india_time(value, *, date_only=False):
    local = value + INDIA
    day = f'{local.day} {local:%b %Y}'
    # The fixed space keeps "pm" on the same line as its time.
    return day if date_only else f"{day}, {local.hour % 12 or 12}:{local:%M}\N{NO-BREAK SPACE}{'am' if local.hour < 12 else 'pm'}"


def india_input(value):
    """The same time for a date field on a form."""
    return f'{value + INDIA:%Y-%m-%dT%H:%M}' if value else ''


def time_from(value, now):
    """Describe a time as 'in 2 days' or '5 minutes ago'."""
    seconds = (value - now).total_seconds()
    size = abs(seconds)
    for length, unit in ((86400, 'day'), (3600, 'hour'), (60, 'minute')):
        if size >= length:
            count = int(size // length)
            words = f"{count} {unit}{'' if count == 1 else 's'}"
            return f'in {words}' if seconds > 0 else f'{words} ago'
    return 'in under a minute' if seconds > 0 else 'just now'


def register_routes(app, admin_required, csrf_protected, signed_in_student):
    app.jinja_env.filters.update(reward_art=art_url, india_time=india_time, india_input=india_input, time_from=time_from)

    def admins():
        return app.config['ADMIN_EMAILS']

    def admin_page(view):
        """An administrator page that explains itself when the database cannot be reached."""
        @admin_required
        @wraps(view)
        def wrapped(*args, **kwargs):
            try:
                with service.shared_connection():
                    return view(*args, **kwargs)
            except service.DatabaseError:
                app.logger.exception('Could not open a banners and badges page')
                return render_template('rewards/layout.html', unavailable=True), 503
        return wrapped

    def saved(change, describe, destination, **parameters):
        """Save a change, say what happened, and go back to a page."""
        try:
            result = change()
        except RewardError as error:
            flash(str(error), 'error')
        except service.DatabaseError:
            app.logger.exception('Could not save a change to banners and badges')
            flash('That could not be saved. Please try again.', 'error')
        else:
            message, worked = describe(result)
            flash(message, 'success' if worked else 'error')
        return redirect(url_for(destination, **parameters))

    def page_number():
        try:
            number = int(request.args.get('page', 1))
        except ValueError:
            number = 0
        if not 1 <= number <= 100000:
            abort(400, 'Choose a valid page.')
        return number

    def find_item(kind, key, *, removed=False):
        """Return the item and everything uploaded, or show a 404."""
        given = service.load(())
        item = given.item(kind, key)
        if item is None and removed:
            item = given.items.get(key)
            item = item if item and item.kind == kind else None
        if item is None:
            abort(404, 'This banner or badge does not exist.')
        return item, given

    def choices(given):
        """Every item that can be given, grouped for the pickers and the library."""
        built_in = rewards.BUILT_IN.values()
        uploaded = [item for item in given.items.values() if not item.removed]
        return [(title, items) for title, items in (
            ('Uploaded', uploaded),
            ('Banners', [item for item in built_in if item.kind == 'banner' and not item.key.startswith('streak-')]),
            ('Badges', [item for item in built_in if item.kind == 'badge']),
            ('Streak banners', [item for item in built_in if item.key.startswith('streak-')]),
        ) if items]

    # GIFT LINKS

    def gift_link(gift):
        return url_for('gift_page', code=gift['code'], _external=True)

    app.jinja_env.globals.update(gift_link=gift_link, GIFT_STATUS=STATUS)

    @app.get('/admin/rewards')
    @admin_page
    def admin_rewards():
        gifts = service.list_gifts()
        return render_template('rewards/gifts.html', running=[gift for gift in gifts if gift['status'] not in FINISHED],
                               finished=[gift for gift in gifts if gift['status'] in FINISHED])

    @app.route('/admin/rewards/gifts/new', methods=['GET', 'POST'])
    @admin_page
    def admin_new_gift():
        return create_gift() if request.method == 'POST' else gift_form(request.args)

    def gift_form(values, error=None, status=200):
        given = service.load(())
        kind, _, key = values.get('item', '').partition(':')
        return render_template('rewards/new-gift.html', groups=choices(given), chosen=given.item(kind, key),
                               values=values, error=error), status

    @csrf_protected
    def create_gift():
        kind, _, key = request.form.get('item', '').partition(':')
        try:
            gift_id = service.create_gift(kind, key, request.form, current_actor_email())
        except RewardError as error:
            return gift_form(request.form, str(error), 400)
        flash('Gift link ready. Copy it and share it with students.', 'success')
        return redirect(url_for('admin_gift', gift_id=gift_id))

    def open_gift(gift_id):
        gift = service.get_gift(gift_id)
        if gift is None:
            abort(404, 'This gift link no longer exists.')
        return gift

    @app.get('/admin/rewards/gifts/<int:gift_id>')
    @admin_page
    def admin_gift(gift_id):
        gift, search, page = open_gift(gift_id), request.args.get('q', '').strip()[:200], page_number()
        claimed, more = service.claims(gift, search, page)
        return render_template('rewards/gift.html', gift=gift, claims=claimed, more=more, page=page, search=search)

    @app.post('/admin/rewards/gifts/<int:gift_id>')
    @admin_page
    @csrf_protected
    def admin_edit_gift(gift_id):
        return saved(lambda: service.edit_gift(gift_id, request.form, current_actor_email()),
                     lambda found: ('Changes saved.', True) if found else ('This gift link no longer exists.', False),
                     'admin_gift', gift_id=gift_id)

    @app.post('/admin/rewards/gifts/<int:gift_id>/<any(pause, resume, end, delete):action>')
    @admin_page
    @csrf_protected
    def admin_change_gift(gift_id, action):
        message = {'pause': 'Gift link paused.', 'resume': 'Gift link running again.', 'end': 'Gift link ended.',
                   'delete': 'Gift link deleted. Students keep what they claimed.'}[action]
        destination = {'destination': 'admin_rewards'} if action == 'delete' else {'destination': 'admin_gift', 'gift_id': gift_id}
        return saved(lambda: service.change_gift(gift_id, action, current_actor_email()),
                     lambda found: (message, True) if found else ('This gift link no longer exists.', False), **destination)

    @app.get('/admin/rewards/gifts/<int:gift_id>/claims.csv')
    @admin_page
    def admin_gift_claims_csv(gift_id):
        gift = open_gift(gift_id)
        rows, _ = service.claims(gift, limit=service.MAX_CLAIMS)
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(['Number', 'Name', 'CRN', 'URN', 'Email', 'Branch', 'Semester', 'Claimed (India time)', 'Still has it'])
        for row in reversed(rows):
            email = row['email'] or ''
            writer.writerow([row['place'], *map(csv_cell, (row['name'], row['crn'], row['urn'],
                             '' if email.endswith('.invalid') else email, row['department'], row['semester_no'])),
                             f"{row['claimed_at'] + INDIA:%Y-%m-%d %H:%M:%S}", 'Yes' if row['has_it'] else 'No'])
        # The byte order mark lets Excel read names in any script.
        return Response('\ufeff' + output.getvalue(), mimetype='text/csv',
                        headers={'Content-Disposition': f'attachment; filename="gift-{gift_id}-claims.csv"'})

    # STUDENTS

    @app.get('/admin/rewards/students')
    @admin_page
    def admin_reward_students():
        search = request.args.get('q', '').strip()[:200]
        found = service.find_students(search, admins(), banned=True)
        return render_template('rewards/students.html', students=found, given=service.load([student['id'] for student in found]),
                               search=search, limit=service.SEARCH_LIMIT)

    @app.post('/admin/rewards/find-students')
    @admin_page
    @csrf_protected
    def admin_find_reward_students():
        # A long list of CRNs can be pasted here, which is too much for an address.
        found = service.find_students(request.form.get('q'), admins())
        return jsonify(students=[{
            'id': student['id'], 'name': student['name'], 'crn': student['crn'] or '',
            'course': ' · '.join(filter(None, ((student['department'] or '').upper(),
                                               f"Sem {student['semester_no']}" if student['semester_no'] else '')))}
            for student in found])

    @app.get('/admin/rewards/students/<int:user_id>')
    @admin_page
    def admin_reward_student(user_id):
        found = service.collection(user_id, admins())
        if found is None:
            abort(404, 'This student is not available.')
        groups = {}
        for entry in found['entries']:
            item = entry['item']
            title = ('Uploaded' if item.custom else 'Badges' if item.kind == 'badge'
                     else 'Streak banners' if item.key.startswith('streak-') else 'Banners')
            groups.setdefault(title, []).append(entry)
        drawn = uploaded_art(found['given'], {found['worn'].key} if found['worn'] else ())
        return render_template('rewards/student.html', **found, drawn=drawn, badge_names=admin_user_service.CONTRIBUTOR_BADGES,
                               groups=[(title, groups[title]) for title in ('Uploaded', 'Badges', 'Banners', 'Streak banners')
                                       if title in groups])

    @app.post('/admin/rewards/students/<int:user_id>/<any(badge, banner):kind>/<key>')
    @admin_page
    @csrf_protected
    def admin_change_reward(user_id, kind, key):
        """Give one item to a student, or remove it, from the student's page or an item's page."""
        if request.form.get('change') not in ('give', 'remove'):
            abort(400, 'Choose whether to give or remove this item.')
        giving = request.form['change'] == 'give'
        options = {'note': request.form.get('note'), 'notify': request.form.get('notify') == 'yes', 'link_url': _profile_link()}
        told = ' The student was notified.' if options['notify'] else ''

        def describe(result):
            item, worked = result[0], result[1]
            if giving:
                return (f'{item.name} given.{told}', True) if worked else (f'This student already has {item.name}.', False)
            return (f'{item.name} removed.{told}', True) if worked else (f'This student does not have {item.name}.', False)

        def change():
            if giving:
                return service.give(kind, key, [user_id], current_actor_email(), admins(), **options)
            return service.remove(kind, key, user_id, current_actor_email(), admins(), **options)

        if request.form.get('from') == 'item':
            return saved(change, describe, 'admin_reward_item', kind=kind, key=key)
        return saved(change, describe, 'admin_reward_student', user_id=user_id, _anchor=f'{kind}-{key}')

    @app.post('/admin/rewards/students/<int:user_id>/label')
    @admin_page
    @csrf_protected
    def admin_change_reward_label(user_id):
        """Set the Trusted or Best Contributor label with the same service the Students page uses."""
        label = request.form.get('badge')
        notify = bool(label) and request.form.get('notify') == 'yes'

        def change():
            try:
                return admin_user_service.set_contributor_badge(user_id, label, notify=notify, actor_email=current_actor_email())
            except admin_user_service.AdminUserValidationError as error:
                raise RewardError(str(error)) from error
            except admin_user_service.AdminUserServiceError as error:
                raise service.DatabaseError('Could not save a contributor badge') from error
        return saved(change, lambda result: (admin_user_service.badge_saved_message(result, notify), True) if result
                     else ('User not found.', False), 'admin_reward_student', user_id=user_id)

    # THE LIBRARY OF BANNERS AND BADGES

    @app.get('/admin/rewards/library')
    @admin_page
    def admin_reward_library():
        given, students = service.everyone(admins())
        has_item, wears = service.count_holders(students)
        return render_template('rewards/library.html', groups=choices(given), has_item=has_item, wears=wears,
                               removed=[item for item in given.items.values() if item.removed])

    def upload_form(values, item=None, error=None, status=200):
        kind = item.kind if item else values.get('kind')
        frames = {}
        for each in rewards.KINDS:
            frames[each] = [{'key': key, 'name': name, 'size': art.canvas_size(each, key), 'window': art.window(each, key),
                             'overlay': static_art(art.overlay_file(each, key)), 'mask': static_art(art.mask_file(each, key))}
                            for key, name in art.FRAMES.items()]
        return render_template('rewards/upload.html', item=item, kind=kind if kind in rewards.KINDS else 'banner', frames=frames,
                               values=values, defaults=art.DEFAULTS, zoom=art.ZOOM, max_bytes=art.MAX_BYTES, error=error), status

    def static_art(name):
        return url_for('static', filename=name, v='1') if name else ''

    def read_upload(kind):
        """Return the chosen frame and the finished pictures."""
        frame = request.form.get('frame')
        if frame not in art.FRAMES:
            raise RewardError('Choose a frame.')
        file = request.files.get('picture')
        try:
            if not file or not file.filename:
                raise ValueError('Choose a picture to upload.')
            return frame, art.make(art.read_picture(file.stream), kind, frame, **art.read_placement(request.form))
        except ValueError as error:
            raise RewardError(str(error)) from error

    def upload(save, *item):
        try:
            return save(*item)
        except RequestEntityTooLarge:
            return upload_form({}, *item, error='The picture must be 10 MB or smaller.', status=413)

    @app.route('/admin/rewards/upload', methods=['GET', 'POST'])
    @admin_page
    def admin_reward_upload():
        return upload(create_item) if request.method == 'POST' else upload_form(request.args)

    @csrf_protected
    def create_item():
        kind = request.form.get('kind')
        if kind not in rewards.KINDS:
            abort(400, 'Choose whether this is a banner or a badge.')
        try:
            frame, pictures = read_upload(kind)
            item = service.add_item(kind, request.form.get('name'), request.form.get('about'), frame, pictures, current_actor_email())
        except RewardError as error:
            return upload_form(request.form, error=str(error), status=400)
        flash(f'{item.name} is ready to give to students.', 'success')
        if request.form.get('next') == 'gift':
            return redirect(url_for('admin_new_gift', item=f'{kind}:{item.key}'))
        return redirect(url_for('admin_reward_item', kind=kind, key=item.key))

    @app.get('/admin/rewards/<any(badge, banner):kind>/<key>')
    @admin_page
    def admin_reward_item(kind, key):
        item, given = find_item(kind, key, removed=True)
        search, page = request.args.get('q', '').strip()[:200], page_number()
        people = [] if item.removed else service.holders(kind, key, admins(), search)
        first = (page - 1) * service.PAGE_SIZE
        return render_template('rewards/item.html', item=item, people=people[first:first + service.PAGE_SIZE], total=len(people),
                               wears=sum(person['wears'] for person in people), page=page, more=first + service.PAGE_SIZE < len(people),
                               search=search, gifts=service.gifts_with_item(kind, key), drawn=uploaded_art(given, {key}))

    @app.route('/admin/rewards/<any(badge, banner):kind>/<key>/edit', methods=['GET', 'POST'])
    @admin_page
    def admin_edit_reward(kind, key):
        item, _ = find_item(kind, key)
        if not item.custom:
            abort(404, 'Built-in banners and badges cannot be changed.')
        return upload(change_item, item) if request.method == 'POST' else upload_form({}, item)

    @csrf_protected
    def change_item(item):
        try:
            file = request.files.get('picture')
            frame, pictures = read_upload(item.kind) if file and file.filename else (None, None)
            service.edit_item(item, request.form.get('name'), request.form.get('about'), current_actor_email(), frame=frame, art=pictures)
        except RewardError as error:
            return upload_form(request.form, item, str(error), 400)
        flash('Changes saved.', 'success')
        return redirect(url_for('admin_reward_item', kind=item.kind, key=item.key))

    @app.post('/admin/rewards/<any(badge, banner):kind>/<key>/<any(remove, restore):action>')
    @admin_page
    @csrf_protected
    def admin_remove_reward(kind, key, action):
        item, _ = find_item(kind, key, removed=True)
        if not item.custom:
            abort(404, 'Built-in banners and badges cannot be removed.')
        words = ('removed from every profile. You can bring it back from the library.' if action == 'remove'
                 else 'is back for everyone who had it.')
        return saved(lambda: service.set_item_removed(item, action == 'remove', current_actor_email()),
                     lambda changed: (f'{item.name} {words}', True) if changed else ('Nothing changed.', False),
                     'admin_reward_library' if action == 'remove' else 'admin_reward_item',
                     **({} if action == 'remove' else {'kind': kind, 'key': key}))

    @app.post('/admin/rewards/<any(badge, banner):kind>/<key>/give')
    @admin_page
    @csrf_protected
    def admin_give_reward(kind, key):
        """Give one item to several students at once."""
        notify = request.form.get('notify') == 'yes'

        def describe(result):
            item, given, had = result
            words = [f"{item.name} given to {given} student{'' if given == 1 else 's'}." if given else 'Nothing was given.']
            if had:
                words.append(f'{had} already had it.')
            if given and notify:
                words.append('They were notified.' if given > 1 else 'The student was notified.')
            return ' '.join(words), bool(given)
        return saved(lambda: service.give(kind, key, request.form.getlist('students'), current_actor_email(), admins(),
                                          note=request.form.get('note'), notify=notify, link_url=_profile_link()),
                     describe, 'admin_reward_item', kind=kind, key=key)

    @app.get('/rewards/<int:item_id>/<version>/<any(full, small, row):size>.webp')
    def reward_art(item_id, version, size):
        """Serve an uploaded picture. Its address changes with the picture, so browsers can keep it."""
        picture = service.read_art(item_id, version, size)
        if picture is None:
            abort(404)
        response = send_file(BytesIO(picture), mimetype='image/webp', max_age=31536000)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    # THE PAGE BEHIND A GIFT LINK

    @app.before_request
    def keep_waiting_gift():
        # Signing in starts a new session, so the gift is read before that happens.
        if request.endpoint == 'login':
            waiting = session.get('waiting_gift') or {}
            if time.time() - waiting.get('since', 0) < SIGN_IN_TIME:
                g.waiting_gift = waiting.get('code')

    def waiting_gift():
        """The gift a visitor is signing in for, shown above the sign-in form."""
        try:
            gift = service.find_gift(g.get('waiting_gift'))
        except service.DatabaseError:
            app.logger.exception('Could not load the gift for the sign-in page')
            return None
        return gift if gift and gift['status'] == 'open' else None

    app.jinja_env.globals['waiting_gift'] = waiting_gift

    def visitor_page(view):
        @wraps(view)
        def wrapped(code):
            try:
                with service.shared_connection():
                    return view(code)
            except service.DatabaseError:
                app.logger.exception('Could not open a gift link')
                abort(503, 'This gift is temporarily unavailable. Please try again shortly.')
        return wrapped

    @app.get('/gift/<code>')
    @visitor_page
    def gift_page(code):
        student = signed_in_student()
        gift = service.find_gift(code, student['id'] if student else None)
        view, drawn = 'missing', {}
        if gift:
            view = gift['status']
            if gift['item']:
                drawn = uploaded_art(service.load(()), {gift['item'].key})
            if gift['mine']:
                view = 'claimed'
            elif view == 'open' and student and service.has(student, gift['kind'], gift['item_key'], admins()):
                view = 'owned'
        response = app.make_response((render_template(
            'rewards/gift-page.html', gift=gift, view=view, student=student, drawn=drawn, preview=is_administrator(),
            new=view == 'claimed' and gift['read_at'] - gift['mine'] < JUST_CLAIMED,
            still_has=view == 'claimed' and service.has(student, gift['kind'], gift['item_key'], admins())), 200 if gift else 404))
        response.headers['Cache-Control'] = 'private, no-store'
        return response

    @app.get('/gift/<code>/sign-in')
    @visitor_page
    def gift_sign_in(code):
        """Remember the gift while the student signs in. Signing in then claims it."""
        gift = service.find_gift(code)
        if gift is None or gift['status'] != 'open' or is_administrator() or signed_in_student():
            return redirect(url_for('gift_page', code=code))
        if session.get('user'):
            # A banned account. The dashboard signs it out and explains why.
            return redirect(url_for('dashboard'))
        session['waiting_gift'] = {'code': gift['code'], 'since': int(time.time())}
        return redirect(url_for('login'))

    @app.post('/gift/<code>/claim')
    @visitor_page
    @csrf_protected
    def claim_gift(code):
        student = signed_in_student()
        if student is None:
            return redirect(url_for('gift_sign_in', code=code))
        service.claim(code, student, admins(), link_url=_profile_link())
        # The page itself says what happened: it is claimed, or why it is not.
        return redirect(url_for('gift_page', code=code))

    @app.post('/gift/<code>/wear')
    @visitor_page
    @csrf_protected
    def wear_gift(code):
        """Put a claimed banner on the student's profile."""
        student, gift = signed_in_student(), service.find_gift(code)
        if (student and gift and gift['kind'] == 'banner' and service.has(student, 'banner', gift['item_key'], admins())
                and save_banner(student['id'], gift['item_key'])):
            return redirect(_profile_link())
        return redirect(url_for('gift_page', code=code))
