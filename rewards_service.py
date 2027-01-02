"""Store uploaded banners and badges, what students were given, and gift links with their claims."""

from collections import Counter
from contextlib import closing, contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta
import re
import secrets
from unicodedata import category

from mysql.connector import Error as DatabaseError

import badges
import hall_of_fame
import streaks
from audit_service import record_audit
from communications_service import add_notice, student_exclusion
from db_agent import CONTRIBUTOR_NAME, get_contribution_history
from mysql_db import connect, in_clause, transaction
from rewards import BUILT_IN, CUSTOM_KEY, KINDS, Item, Rewards


PAGE_SIZE = 50
MAX_STUDENTS = 500
SEARCH_LIMIT = 60
MAX_CLAIMS = 100_000
MAX_NOTE = 300
# Times are stored in UTC. Administrators and students read and type them in India time, which never shifts.
INDIA = timedelta(hours=5, minutes=30)
# Codes leave out letters and digits that look alike, so a link can be copied from a poster.
CODE_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
CODE_LENGTH = 10
GIFT_CODE = re.compile(f'[{CODE_LETTERS}]{{{CODE_LENGTH}}}')
ART_COLUMNS = {'full': 'art_full', 'small': 'art_small', 'row': 'art_row'}


_shared = ContextVar('shared_reward_connection', default=None)


class RewardError(ValueError):
    """Something the administrator can correct. The message is shown on the page."""


@contextmanager
def shared_connection():
    """Run the separate transactions behind one page on a single connection."""
    with closing(connect()) as connection:
        token = _shared.set(connection)
        try:
            yield
        finally:
            _shared.reset(token)


@contextmanager
def _transaction():
    connection = _shared.get()
    if connection:
        with transaction(connection) as cur:
            yield cur
    else:
        with closing(connect()) as connection, transaction(connection) as cur:
            yield cur


def create_schema():
    with _transaction() as cur:
        cur.execute('''CREATE TABLE IF NOT EXISTS reward_items (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            kind VARCHAR(10) NOT NULL CHECK (kind IN ('badge', 'banner')),
            name VARCHAR(40) NOT NULL,
            about VARCHAR(80) NOT NULL DEFAULT '',
            frame VARCHAR(10) NOT NULL,
            version CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
            art_full MEDIUMBLOB NOT NULL,
            art_small MEDIUMBLOB NOT NULL,
            art_row MEDIUMBLOB,
            created_by VARCHAR(255) NOT NULL,
            created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            removed_at DATETIME(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
        cur.execute('''CREATE TABLE IF NOT EXISTS gift_links (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            code CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
            kind VARCHAR(10) NOT NULL,
            item VARCHAR(20) NOT NULL,
            title VARCHAR(80) NOT NULL,
            message VARCHAR(500) NOT NULL DEFAULT '',
            max_claims INTEGER,
            starts_at DATETIME(6),
            ends_at DATETIME(6),
            paused BOOLEAN NOT NULL DEFAULT FALSE,
            created_by VARCHAR(255) NOT NULL,
            created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
        cur.execute('''CREATE TABLE IF NOT EXISTS gift_claims (
            gift_id BIGINT NOT NULL,
            user_id BIGINT NOT NULL,
            claimed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            PRIMARY KEY (gift_id, user_id),
            FOREIGN KEY (gift_id) REFERENCES gift_links(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
        # One row for each change to what a student would have by the normal rules.
        cur.execute('''CREATE TABLE IF NOT EXISTS student_rewards (
            user_id BIGINT NOT NULL,
            kind VARCHAR(10) NOT NULL,
            item VARCHAR(20) NOT NULL,
            given BOOLEAN NOT NULL,
            gift_id BIGINT,
            changed_by VARCHAR(255) NOT NULL,
            changed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            PRIMARY KEY (user_id, kind, item),
            INDEX idx_student_rewards_item (kind, item),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (gift_id) REFERENCES gift_links(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')


# WHAT STUDENTS HAVE

def _uploaded_items(cur):
    cur.execute('''SELECT id, kind, name, about, frame, version, removed_at IS NOT NULL AS removed
        FROM reward_items ORDER BY id DESC''')
    return {item.key: item for item in (
        Item(row['kind'], f"custom-{row['id']}", row['name'], row['about'], row['frame'], row['version'], bool(row['removed']))
        for row in cur.fetchall())}


def _load(cur, user_ids=None):
    items, rows = _uploaded_items(cur), ()
    if user_ids is None or user_ids:
        placeholders, ids = in_clause(user_ids or ())
        cur.execute('SELECT user_id, kind, item, given FROM student_rewards'
                    + (f' WHERE user_id IN ({placeholders})' if ids else ''), ids)
        rows = cur.fetchall()
    changes = {}
    for row in rows:
        changes.setdefault(row['user_id'], {})[row['kind'], row['item']] = bool(row['given'])
    return Rewards(items, changes)


def load(user_ids=None):
    """Read the uploaded items, and what was changed for these students or for everyone."""
    with _transaction() as cur:
        return _load(cur, user_ids)


def _standings(admin_emails):
    _, uploads = get_contribution_history(admin_emails)
    _, breakers = hall_of_fame.replay(badges.point_changes(uploads))
    return badges.standings(uploads, breakers)


def _owned(rewards, standings, student):
    earned = set(standings[student['email']]['earned']) if student['email'] in standings else set()
    if badges.has_details(student):
        earned.add('card')
    return rewards.owned(student['id'], earned, student['best_streak'])


def has(student, kind, key, admin_emails):
    """Return whether a signed-in student has this banner or badge now."""
    rewards = load([student['id']])
    changed = rewards.changes.get(student['id'], {})
    if rewards.item(kind, key) is None:
        return False
    if (kind, key) in changed or CUSTOM_KEY.fullmatch(key):
        return changed.get((kind, key), False)
    best_streak = streaks.banners(student['id'])['best'] if kind == 'banner' else 0
    if kind == 'banner' and key not in badges.BANNERS:
        # Free and streak banners do not depend on uploads, so the full history is not needed.
        return key in badges.unlocked_banners((), best_streak)
    student = {**student, 'email': student['email'].strip().casefold(), 'best_streak': best_streak}
    return key in _owned(rewards, _standings(admin_emails), student)[KINDS.index(kind)]


def _students(cur, admin_emails, user_ids=None):
    exclusion, emails = student_exclusion(admin_emails)
    placeholders, ids = in_clause(user_ids or ())
    cur.execute(f'''SELECT u.id, LOWER(TRIM(u.email)) AS email, COALESCE({CONTRIBUTOR_NAME}, 'Student') AS name, u.crn, u.urn,
            NULLIF(TRIM(u.department), '') AS department, u.semester_no, u.banner, u.is_banned, u.contributor_badge,
            COALESCE(s.best_days, 0) AS best_streak
        FROM users u LEFT JOIN student_streaks s ON s.user_id = u.id
        WHERE TRUE{exclusion}''' + ('' if user_ids is None else f' AND u.id IN ({placeholders})') + ' ORDER BY name, u.id',
        (*emails, *ids))
    return cur.fetchall()


def find_students(term, admin_emails, *, banned=False, limit=SEARCH_LIMIT):
    """Search by name, CRN, URN or email. Several numbers pasted together find all of those students."""
    term = ' '.join(str(term or '').split())[:4000]
    numbers = [number.upper() for number in re.split(r'[\s,;]+', term) if number]
    exclusion, values = student_exclusion(admin_emails)
    if len(numbers) > 1 and all(any(letter.isdigit() for letter in number) for number in numbers):
        placeholders, numbers = in_clause(numbers[:MAX_STUDENTS])
        condition, limit = f'(UPPER(TRIM(u.crn)) IN ({placeholders}) OR UPPER(TRIM(u.urn)) IN ({placeholders}))', MAX_STUDENTS
        values += numbers * 2
    else:
        pattern = '%' + re.sub(r'([!%_])', r'!\1', term[:200]) + '%'
        columns = ('u.preferred_name', 'u.google_name', 'u.name', 'u.crn', 'u.urn', 'u.email')
        condition = '(' + ' OR '.join(f"LOWER({column}) LIKE LOWER(%s) ESCAPE '!'" for column in columns) + ')'
        values += (pattern,) * len(columns)
    with _transaction() as cur:
        cur.execute(f'''SELECT u.id, COALESCE({CONTRIBUTOR_NAME}, 'Student') AS name, u.crn, u.department, u.semester_no, u.is_banned
            FROM users u WHERE {'TRUE' if banned else 'u.is_banned = FALSE'}{exclusion} AND {condition} ORDER BY name, u.id LIMIT %s''', (*values, limit))
        return cur.fetchall()


def everyone(admin_emails):
    """Return every student with their badges and banners. This reads all uploads, so only administrator pages use it."""
    standings = _standings(admin_emails)
    with _transaction() as cur:
        rewards, students = _load(cur), _students(cur, admin_emails)
    for student in students:
        student['badges'], student['banners'] = _owned(rewards, standings, student)
    return rewards, students


def count_holders(students):
    """Count the students who have each item, and who wear each banner."""
    has_item, wears = Counter(), Counter()
    for student in students:
        has_item.update([('badge', key) for key in student['badges']] + [('banner', key) for key in student['banners']])
        if student['banner'] in student['banners']:
            wears[student['banner']] += 1
    return has_item, wears


def _reasons(cur, condition, values):
    """Read who gave or removed items, and through which gift."""
    cur.execute(f'''SELECT r.user_id, r.kind, r.item, r.given, r.changed_by, r.changed_at, r.gift_id, g.title AS gift_title
        FROM student_rewards r LEFT JOIN gift_links g ON g.id = r.gift_id WHERE {condition}''', values)
    return cur.fetchall()


def holders(kind, key, admin_emails, search=''):
    """Return the students who have an item, the most recently given first."""
    _, students = everyone(admin_emails)
    with _transaction() as cur:
        reasons = {row['user_id']: row for row in _reasons(cur, 'r.kind = %s AND r.item = %s AND r.given', (kind, key))}
    search = search.casefold()
    found = []
    for student in students:
        if key in student['badges' if kind == 'badge' else 'banners'] and (not search or any(
                search in str(student[column] or '').casefold() for column in ('name', 'email', 'crn', 'urn'))):
            found.append({**student, 'reason': reasons.get(student['id']), 'wears': kind == 'banner' and student['banner'] == key})
    return sorted(found, key=lambda student: student['reason']['changed_at'] if student['reason'] else datetime.min, reverse=True)


def collection(user_id, admin_emails):
    """Return one student with every item, whether they have it, and why. None for anyone who is not a student."""
    standings = _standings(admin_emails)
    with _transaction() as cur:
        rewards, students = _load(cur, [user_id]), _students(cur, admin_emails, [user_id])
        if not students:
            return None
        reasons = {(row['kind'], row['item']): row for row in _reasons(cur, 'r.user_id = %s', (user_id,))}
    student = students[0]
    student['badges'], student['banners'] = _owned(rewards, standings, student)
    progress = standings[student['email']]['progress'] if student['email'] in standings else {}
    entries = []
    for item in (*(item for item in rewards.items.values() if not item.removed), *BUILT_IN.values()):
        entries.append({'item': item, 'has': item.key in student['badges' if item.kind == 'badge' else 'banners'],
                        'reason': reasons.get((item.kind, item.key)),
                        'progress': progress.get(item.key) if item.kind == 'badge' else None})
    return {'student': student, 'entries': entries, 'given': rewards,
            'worn': rewards.item('banner', student['banner']) if student['banner'] in student['banners'] else None}


# GIVING AND REMOVING

def _single_line(value, label, limit, *, required=True):
    text = ' '.join(str(value or '').split())
    if (required and not text) or len(text) > limit or any(category(letter) in {'Cc', 'Cs'} for letter in text):
        raise RewardError(f'{label} must have {"1 to" if required else "up to"} {limit} characters.')
    return text


def _message(value, limit):
    text = str(value or '').replace('\r\n', '\n').strip()
    if len(text) > limit or any(category(letter) in {'Cc', 'Cs'} and letter != '\n' for letter in text):
        raise RewardError(f'The message must have up to {limit} characters.')
    return text


def _student_ids(values):
    try:
        ids = sorted({int(value) for value in values})
    except (TypeError, ValueError):
        raise RewardError('Choose students from the list.') from None
    if not ids or ids[0] <= 0 or ids[-1] > 9223372036854775807 or len(ids) > MAX_STUDENTS:
        raise RewardError(f'Choose between 1 and {MAX_STUDENTS} students.')
    return ids


def _how_to_use(item):
    if item.kind == 'banner':
        return 'Open your profile and choose Change next to Banner to wear it.'
    return 'It shows on your profile and in the Hall of Fame.'


def _save_change(cur, user_id, item, given, actor, gift_id=None):
    cur.execute('''REPLACE INTO student_rewards (user_id, kind, item, given, gift_id, changed_by)
        VALUES (%s, %s, %s, %s, %s, %s)''', (user_id, item.kind, item.key, given, gift_id, actor))


def _prepare_change(cur, kind, key, ids, admin_emails):
    rewards, students = _load(cur, ids), _students(cur, admin_emails, ids)
    item = rewards.item(kind, key)
    if item is None:
        raise RewardError('This banner or badge is no longer available.')
    if len(students) != len(ids):
        raise RewardError('One of these students is no longer available. Search again.')
    return rewards, students, item


def give(kind, key, user_ids, actor, admin_emails, *, note='', notify=True, link_url=''):
    """Give an item to students. Return the item, how many received it, and how many already had it."""
    ids, note = _student_ids(user_ids), _message(note, MAX_NOTE)
    standings = _standings(admin_emails) if (kind, key) in BUILT_IN else {}
    given = 0
    with _transaction() as cur:
        rewards, students, item = _prepare_change(cur, kind, key, ids, admin_emails)
        for student in students:
            if key in _owned(rewards, standings, student)[KINDS.index(kind)]:
                continue
            _save_change(cur, student['id'], item, True, actor)
            if notify:
                add_notice(cur, student['id'], f'You received a {kind}', '\n\n'.join(filter(None, (
                    f'You have been given the {item.label}.', note, _how_to_use(item)))), actor, link_url=link_url)
            record_audit(cur, 'user.reward_given', actor_email=actor, target_type='user', target_id=student['id'],
                         title=item.label, notification='sent' if notify else 'suppressed')
            given += 1
    return item, given, len(students) - given


def remove(kind, key, user_id, actor, admin_emails, *, note='', notify=False, link_url=''):
    """Take an item from a student, even one they earned. Return the item and whether they had it."""
    ids, note = _student_ids([user_id]), _message(note, MAX_NOTE)
    standings = _standings(admin_emails) if (kind, key) in BUILT_IN else {}
    with _transaction() as cur:
        rewards, (student,), item = _prepare_change(cur, kind, key, ids, admin_emails)
        if key not in _owned(rewards, standings, student)[KINDS.index(kind)]:
            return item, False
        others = {change: given for change, given in rewards.changes.get(student['id'], {}).items() if change != (kind, key)}
        if key in _owned(Rewards(rewards.items, {student['id']: others}), standings, student)[KINDS.index(kind)]:
            # The rules would unlock it again, so remember that it was removed.
            _save_change(cur, student['id'], item, False, actor)
        else:
            cur.execute('DELETE FROM student_rewards WHERE user_id = %s AND kind = %s AND item = %s', (student['id'], kind, key))
            if kind == 'badge':
                # Without the badge its banner is locked again, so a note that the banner was removed has no use.
                cur.execute('''DELETE FROM student_rewards WHERE user_id = %s AND kind = 'banner' AND item = %s AND NOT given''',
                            (student['id'], key))
        if notify:
            add_notice(cur, student['id'], f'A {kind} was removed', '\n\n'.join(filter(None, (
                f'The {item.label} was removed from your account by an administrator.', note))), actor, link_url=link_url)
        record_audit(cur, 'user.reward_removed', actor_email=actor, target_type='user', target_id=student['id'],
                     title=item.label, notification='sent' if notify else 'suppressed')
    return item, True


# UPLOADED BANNERS AND BADGES

def add_item(kind, name, about, frame, art, actor):
    """Save an uploaded banner or badge and return it."""
    if kind not in KINDS:
        raise RewardError('Choose whether this is a banner or a badge.')
    name, about = _single_line(name, 'The name', 40), _single_line(about, 'The description', 80, required=False)
    with _transaction() as cur:
        cur.execute('''INSERT INTO reward_items (kind, name, about, frame, version, art_full, art_small, art_row, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)''',
            (kind, name, about, frame, art.version, art.full, art.small, art.row, actor))
        item = Item(kind, f'custom-{cur.lastrowid}', name, about, frame, art.version)
        record_audit(cur, 'reward.added', actor_email=actor, target_type='reward', target_id=item.id, title=item.label)
    return item


def edit_item(item, name, about, actor, *, frame=None, art=None):
    """Rename an uploaded item, and replace its picture when a new one is supplied."""
    name, about = _single_line(name, 'The name', 40), _single_line(about, 'The description', 80, required=False)
    with _transaction() as cur:
        cur.execute('UPDATE reward_items SET name = %s, about = %s WHERE id = %s AND removed_at IS NULL', (name, about, item.id))
        if not cur.rowcount:
            raise RewardError('This banner or badge is no longer available.')
        if art:
            cur.execute('''UPDATE reward_items SET frame = %s, version = %s, art_full = %s, art_small = %s, art_row = %s
                WHERE id = %s''', (frame, art.version, art.full, art.small, art.row, item.id))
        record_audit(cur, 'reward.changed', actor_email=actor, target_type='reward', target_id=item.id, title=name,
                     changed_fields=['name', 'picture'] if art else ['name'])


def set_item_removed(item, removed, actor):
    """Hide an uploaded item everywhere, or bring it back to everyone who had it."""
    with _transaction() as cur:
        cur.execute(f'''UPDATE reward_items SET removed_at = {'UTC_TIMESTAMP(6)' if removed else 'NULL'}
            WHERE id = %s AND removed_at IS {'NULL' if removed else 'NOT NULL'}''', (item.id,))
        if cur.rowcount:
            record_audit(cur, 'reward.removed' if removed else 'reward.restored', actor_email=actor,
                         target_type='reward', target_id=item.id, title=item.label)
        return bool(cur.rowcount)


def read_art(item_id, version, size):
    """Return one stored picture, or None. Only someone who was shown the address knows the version."""
    with _transaction() as cur:
        cur.execute(f'SELECT {ART_COLUMNS[size]} AS art FROM reward_items WHERE id = %s AND version = %s', (item_id, version))
        row = cur.fetchone()
    return bytes(row['art']) if row and row['art'] is not None else None


# GIFT LINKS

def _status(gift):
    """Say whether a gift can be claimed: 'open', or the reason it cannot."""
    if gift['item'] is None or gift['item'].removed:
        return 'gone'
    if gift['ends_at'] and gift['ends_at'] <= gift['read_at']:
        return 'ended'
    if gift['max_claims'] is not None and gift['claimed'] >= gift['max_claims']:
        return 'full'
    if gift['paused']:
        return 'paused'
    if gift['starts_at'] and gift['starts_at'] > gift['read_at']:
        return 'scheduled'
    return 'open'


def _read_gifts(cur, condition='TRUE', values=(), user_id=None):
    cur.execute(f'''SELECT g.id, g.code, g.kind, g.item AS item_key, g.title, g.message, g.max_claims, g.starts_at, g.ends_at,
            g.paused, g.created_by, g.created_at, UTC_TIMESTAMP(6) AS read_at,
            (SELECT COUNT(*) FROM gift_claims c WHERE c.gift_id = g.id) AS claimed,
            (SELECT MAX(c.claimed_at) FROM gift_claims c WHERE c.gift_id = g.id) AS last_claim,
            (SELECT c.claimed_at FROM gift_claims c WHERE c.gift_id = g.id AND c.user_id = %s) AS mine
        FROM gift_links g WHERE {condition} ORDER BY g.id DESC''', (user_id, *values))
    gifts = cur.fetchall()
    items = _uploaded_items(cur) if any(CUSTOM_KEY.fullmatch(gift['item_key']) for gift in gifts) else {}
    for gift in gifts:
        gift['item'] = BUILT_IN.get((gift['kind'], gift['item_key'])) or items.get(gift['item_key'])
        gift['status'] = _status(gift)
        gift['left'] = None if gift['max_claims'] is None else max(0, gift['max_claims'] - gift['claimed'])
    return gifts


def list_gifts():
    with _transaction() as cur:
        return _read_gifts(cur)


def gifts_with_item(kind, key):
    with _transaction() as cur:
        return _read_gifts(cur, 'g.kind = %s AND g.item = %s', (kind, key))


def get_gift(gift_id):
    with _transaction() as cur:
        return next(iter(_read_gifts(cur, 'g.id = %s', (gift_id,))), None)


def find_gift(code, user_id=None):
    """Return the gift behind a link, with the time this student claimed it, or None."""
    code = str(code or '').lower()
    if not GIFT_CODE.fullmatch(code):
        return None
    with _transaction() as cur:
        return next(iter(_read_gifts(cur, 'g.code = %s', (code,), user_id)), None)


def _india_time(value, label):
    """Read a date and time typed in India time and return it in UTC, or None when left empty."""
    if not value:
        return None
    try:
        typed = datetime.fromisoformat(value)
        if typed.tzinfo is not None or not 2000 <= typed.year <= 2100:
            raise ValueError
    except (TypeError, ValueError):
        raise RewardError(f'Choose a valid {label} date and time.') from None
    return typed - INDIA


def _gift_values(form, now, before=None):
    title, message = _single_line(form.get('title'), 'The title', 80), _message(form.get('message'), 500)
    limit = (form.get('limit') or '').strip()
    if limit:
        if not limit.isascii() or not limit.isdecimal() or not 1 <= int(limit) <= MAX_CLAIMS:
            raise RewardError(f'The number of students must be from 1 to {MAX_CLAIMS:,}.')
        limit = int(limit)
        if before and limit < before['claimed']:
            raise RewardError(f"{before['claimed']} students have already claimed this gift, so the limit cannot be lower than that.")
    starts, ends = _india_time(form.get('starts'), 'start'), _india_time(form.get('ends'), 'end')
    # The form shows minutes, so an end time that was not touched may already have passed.
    unchanged = before and before['ends_at'] and ends == before['ends_at'].replace(second=0, microsecond=0)
    if unchanged:
        ends = before['ends_at']
    elif ends and ends <= now:
        raise RewardError('Choose an end time that has not passed yet.')
    if starts and ends and not unchanged and ends <= starts:
        raise RewardError('The gift must end after it starts.')
    return title, message, limit or None, starts, ends


def _clock(cur):
    cur.execute('SELECT UTC_TIMESTAMP(6) AS clock')
    return cur.fetchone()['clock']


def create_gift(kind, key, form, actor):
    """Make a gift link and return its ID."""
    with _transaction() as cur:
        item = _load(cur, ()).item(kind, key)
        if item is None:
            raise RewardError('Choose a banner or badge for this gift.')
        title, message, limit, starts, ends = _gift_values(form, _clock(cur))
        code = ''.join(secrets.choice(CODE_LETTERS) for _ in range(CODE_LENGTH))
        cur.execute('''INSERT INTO gift_links (code, kind, item, title, message, max_claims, starts_at, ends_at, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)''', (code, kind, key, title, message, limit, starts, ends, actor))
        gift_id = cur.lastrowid
        record_audit(cur, 'gift.created', actor_email=actor, target_type='gift', target_id=gift_id, title=title)
        return gift_id


def _lock_gift(cur, gift_id):
    # Claims and edits of one gift wait for each other here. This must be the first query of its transaction:
    # everything read after it then includes every claim that finished earlier.
    cur.execute('SELECT id FROM gift_links WHERE id = %s FOR UPDATE', (gift_id,))
    return cur.fetchone() is not None


def edit_gift(gift_id, form, actor):
    """Change a gift's words, limit or dates. Return False if it no longer exists."""
    with _transaction() as cur:
        if not _lock_gift(cur, gift_id):
            return False
        gift, = _read_gifts(cur, 'g.id = %s', (gift_id,))
        title, message, limit, starts, ends = _gift_values(form, gift['read_at'], gift)
        cur.execute('''UPDATE gift_links SET title = %s, message = %s, max_claims = %s, starts_at = %s, ends_at = %s
            WHERE id = %s''', (title, message, limit, starts, ends, gift_id))
        record_audit(cur, 'gift.changed', actor_email=actor, target_type='gift', target_id=gift_id, title=title)
        return True


GIFT_ACTIONS = {
    'pause': ('gift.paused', 'UPDATE gift_links SET paused = TRUE WHERE id = %s'),
    'resume': ('gift.resumed', 'UPDATE gift_links SET paused = FALSE WHERE id = %s'),
    'end': ('gift.ended', 'UPDATE gift_links SET ends_at = UTC_TIMESTAMP(6) WHERE id = %s'),
    # Students keep what they claimed. Only the link and its list of claims go away.
    'delete': ('gift.deleted', 'DELETE FROM gift_links WHERE id = %s'),
}


def change_gift(gift_id, action, actor):
    """Pause, resume, end or delete a gift link. Return False if it no longer exists."""
    event, statement = GIFT_ACTIONS[action]
    with _transaction() as cur:
        if not _lock_gift(cur, gift_id):
            return False
        cur.execute('SELECT title FROM gift_links WHERE id = %s', (gift_id,))
        title = cur.fetchone()['title']
        cur.execute(statement, (gift_id,))
        record_audit(cur, event, actor_email=actor, target_type='gift', target_id=gift_id, title=title)
        return True


def claim(code, student, admin_emails, *, link_url=''):
    """Claim a gift once for a student. Return 'claimed', or why nothing was claimed."""
    gift = find_gift(code, student['id'])
    if gift is None:
        return 'missing'
    if gift['mine']:
        return 'already'
    if gift['status'] != 'open':
        return gift['status']
    # Someone who has the item leaves their place for another student. Checking can read every upload,
    # so it happens before the gift is locked.
    if has(student, gift['kind'], gift['item_key'], admin_emails):
        return 'owned'
    with _transaction() as cur:
        if not _lock_gift(cur, gift['id']):
            return 'missing'
        gift, = _read_gifts(cur, 'g.id = %s', (gift['id'],), student['id'])
        if gift['mine']:
            return 'already'
        if gift['status'] != 'open':
            return gift['status']
        item = gift['item']
        cur.execute('INSERT INTO gift_claims (gift_id, user_id) VALUES (%s, %s)', (gift['id'], student['id']))
        _save_change(cur, student['id'], item, True, gift['created_by'], gift['id'])
        add_notice(cur, student['id'], 'Gift claimed',
                   f'The {item.label} from “{gift["title"]}” is now yours.\n\n{_how_to_use(item)}', link_url=link_url)
    return 'claimed'


def claims(gift, search='', page=1, limit=PAGE_SIZE):
    """Return who claimed a gift, newest first, and whether there are more pages."""
    pattern = '%' + re.sub(r'([!%_])', r'!\1', search.strip()[:200]) + '%'
    columns = ('name', 'crn', 'urn', 'email')
    matches = ' OR '.join(f"LOWER(COALESCE({column}, '')) LIKE LOWER(%s) ESCAPE '!'" for column in columns)
    with _transaction() as cur:
        cur.execute(f'''SELECT * FROM (
                SELECT ROW_NUMBER() OVER (ORDER BY c.claimed_at, c.user_id) AS place, c.claimed_at, u.id,
                    IF(u.is_hidden_from_admin, 'Private account', COALESCE({CONTRIBUTOR_NAME}, 'Student')) AS name,
                    IF(u.is_hidden_from_admin, NULL, u.crn) AS crn, IF(u.is_hidden_from_admin, NULL, u.urn) AS urn,
                    IF(u.is_hidden_from_admin, NULL, u.email) AS email, u.department, u.semester_no,
                    u.is_hidden_from_admin AS is_private, COALESCE(r.given, FALSE) AS has_it
                FROM gift_claims c JOIN users u ON u.id = c.user_id
                LEFT JOIN student_rewards r ON r.user_id = c.user_id AND r.kind = %s AND r.item = %s
                WHERE c.gift_id = %s
            ) claimed WHERE {matches} ORDER BY place DESC LIMIT %s OFFSET %s''',
            (gift['kind'], gift['item_key'], gift['id'], *[pattern] * len(columns), limit + 1, (page - 1) * limit))
        rows = cur.fetchall()
    return rows[:limit], len(rows) > limit
