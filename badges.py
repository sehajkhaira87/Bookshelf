"""Decide which badges each student has earned. Names and artwork live in static/badges.js."""

from collections import defaultdict
from datetime import datetime

import streaks


CONTRIBUTIONS = (25, 50, 100)
APPROVED_IN_A_ROW = 10
STUDENTS_HELPED = 50
# Keep these the same as the names in static/banners.js.
BANNER_NAMES = {'ink': 'Ink blue', 'sage': 'Sage', 'maroon': 'Maroon', 'marigold': 'Marigold', 'cat': 'Cat’s corner',
                '25': 'Green study', '50': 'Night library', '100': 'Golden hall', 'throne': 'Broken throne',
                **{f'streak-{days}': f'{days} day streak' for days in streaks.LEVELS}}
# Each of these badges unlocks the profile banner of the same name.
BANNERS = ('cat', '25', '50', '100', 'throne')
# Everyone can use these from the start.
FREE_BANNERS = ('ink', 'sage', 'maroon', 'marigold')


def is_accepted(upload):
    return upload['status'] not in ('pending', 'rejected')


def added_at(upload):
    """An upload counts from its approval, or from the upload time when none was recorded."""
    return upload['decided_at'] or upload['created_at'] or datetime.min


def point_changes(uploads):
    """Return every (time, email, +1 or -1) change behind the Hall of Fame."""
    changes = []
    for upload in uploads:
        if upload['is_student'] and is_accepted(upload):
            changes.append((added_at(upload), upload['email'], 1))
            if upload['removed_at']:
                changes.append((upload['removed_at'], upload['email'], -1))
    return changes


def _subject(upload):
    name = ' '.join((upload['subject_name'] or '').split()).casefold()
    return ((upload['branch'] or '').strip().upper(), upload['semester'], name) if name else None


def _subject_openers(uploads):
    """Students whose upload was the first anyone added for its subject, and is still there."""
    first = {}
    for upload in uploads:
        subject = _subject(upload)
        if subject and is_accepted(upload):
            order = (added_at(upload), upload['id'])
            if subject not in first or order < first[subject][0]:
                first[subject] = (order, upload)
    return {upload['email'] for _, upload in first.values() if upload['is_student'] and not upload['removed_at']}


def _streaks(uploads):
    """Return the longest and the current run of approvals with no decline between them."""
    longest = current = 0
    for upload in sorted(uploads, key=lambda upload: (added_at(upload), upload['id'])):
        if upload['status'] != 'pending':
            current = current + 1 if is_accepted(upload) else 0
            longest = max(longest, current)
    return longest, current


def unlocked_banners(earned, best_streak=0):
    """Return the free banners, and those a student's badges and longest streak have unlocked."""
    return {*FREE_BANNERS, *(banner for banner in BANNERS if banner in earned),
            *(f'streak-{days}' for days in streaks.LEVELS if best_streak >= days)}


def has_details(student):
    return bool(student.get('department') and student.get('semester_no'))


def standings(uploads, throne_breakers):
    """Return {email: {'earned': set, 'progress': {badge: text}}} for everyone who has uploaded."""
    openers, mine = _subject_openers(uploads), defaultdict(list)
    for upload in uploads:
        if upload['is_student']:
            mine[upload['email']].append(upload)
    result = defaultdict(lambda: summary([]))
    for email, own in mine.items():
        result[email] = summary(own, opener=email in openers, throne=email in throne_breakers)
    return result


def summary(uploads, *, opener=False, throne=False):
    live = [upload for upload in uploads if is_accepted(upload) and not upload['removed_at']]
    longest, current = _streaks(uploads)
    helped = max((upload['downloads'] for upload in live), default=0)
    earned = {str(count) for count in CONTRIBUTIONS if len(live) >= count}
    for badge, won in (('page', live), ('missing', opener), ('cat', longest >= APPROVED_IN_A_ROW),
                       ('saver', helped >= STUDENTS_HELPED), ('throne', throne)):
        if won:
            earned.add(badge)
    progress = {str(count): f'{len(live)} of {count}' for count in CONTRIBUTIONS}
    progress.update(cat=f'{current} of {APPROVED_IN_A_ROW}', saver=f'{helped} of {STUDENTS_HELPED} students')
    return {'earned': earned, 'progress': {badge: text for badge, text in progress.items() if badge not in earned}}
