"""Work out who holds each Hall of Fame place, and since when."""

from collections import Counter, defaultdict
from datetime import datetime, timedelta
from heapq import nlargest
from itertools import groupby
from operator import itemgetter

from badges import has_details
from rewards import NO_REWARDS


PLACES = (1, 2, 3)
ORDINALS = {1: '1st', 2: '2nd', 3: '3rd'}
THRONE_HELD_FOR = timedelta(days=7)


def _holders(levels):
    """A place is held only by a student nobody is level with; a shared place is held by no one."""
    holders, above = {}, 0
    top = nlargest(3, levels)
    for points in top:
        if above < 3 and len(levels[points]) == 1:
            holders[above + 1] = next(iter(levels[points]))
        above += len(levels[points])
    # Changes below this many points cannot affect the first three places.
    return holders, top[-1] if above >= 3 else 0


def replay(changes):
    """Replay (time, email, +1 or -1) changes.

    Return {place: (email, time)} for the places held now, and everyone who has taken first
    place from a student who had held it for a week.
    """
    points, levels, holding, floor = Counter(), {}, {}, 0
    breakers, champion = set(), None
    for when, group in groupby(sorted(changes, key=itemgetter(0)), key=itemgetter(0)):
        affected, gained = False, set()
        for _, email, change in group:
            before = points[email]
            after = points[email] = before + change
            if before > 0:
                levels[before].discard(email)
                if not levels[before]:
                    del levels[before]
            if after > 0:
                levels.setdefault(after, set()).add(email)
            if change > 0:
                gained.add(email)
            affected = affected or max(before, after) >= floor
        if not affected:
            continue
        holders, floor = _holders(levels)
        first = holding.get(1)
        if first and first[0] != holders.get(1):
            known = first[1] > datetime.min
            champion = (first[0], known and when - first[1] >= THRONE_HELD_FOR)
        for place in PLACES:
            email = holders.get(place)
            if email is None:
                holding.pop(place, None)
            elif holding.get(place, (None,))[0] != email:
                holding[place] = (email, when)
                if place == 1 and champion and champion[1] and champion[0] != email and email in gained:
                    breakers.add(email)
    return holding, breakers


def held_since(changes):
    return replay(changes)[0]


def duration_text(elapsed):
    hours = max(elapsed, timedelta()) // timedelta(hours=1)
    if hours < 1:
        return 'under an hour'
    days = hours // 24
    number, unit = (hours, 'hour') if days < 1 else (days, 'day') if days < 60 else (days // 30, 'month')
    return f'{number} {unit}{"" if number == 1 else "s"}'


def _name(student):
    return ' '.join((student['contributor_name'] or 'Student').split())


def _branch(student):
    return (student['department'] or '').upper()


def _may_match(mine, theirs):
    return not mine or not theirs or mine == theirs


def year(semester):
    return {1: '1st', 2: '2nd', 3: '3rd', 4: '4th'}.get((semester + 1) // 2) if semester else None


def ordinal(number):
    suffix = 'th' if number % 100 in (11, 12, 13) else {1: 'st', 2: 'nd', 3: 'rd'}.get(number % 10, 'th')
    return f'{number}{suffix}'


def crn_endings(leaders):
    """Return {email: last CRN digits} for students nothing else on a profile can tell apart.

    That means the same name with the same branch and year, where a missing detail counts as the same.
    """
    namesakes, endings = defaultdict(list), {}
    for student in leaders:
        namesakes[_name(student).casefold()].append(student)
    for group in namesakes.values():
        for student in group:
            crn = (student['crn'] or '').strip()
            alike = [(other['crn'] or '').strip() for other in group if other is not student
                     and _may_match(_branch(student), _branch(other))
                     and _may_match(year(student['semester_no']), year(other['semester_no']))]
            if not crn or not alike:
                continue
            # Three digits, or a few more when those are shared too, but never the whole CRN.
            length = 3
            while length < len(crn) - 1 and any(other.endswith(crn[-length:]) for other in alike):
                length += 1
            if length < len(crn):
                endings[student['uploaded_by']] = crn[-length:]
    return endings


def build(leaders, holding, now, standings=None, viewer=None, given=NO_REWARDS):
    """Shape ranked students for the page: three places, the first tie to break, and everyone else.

    Only the viewer's own entry carries progress towards badges that are not earned yet.
    """
    podium, winners, tied_place = [], set(), None
    students, endings = [], crn_endings(leaders)
    for student in leaders:
        email = student['uploaded_by']
        badge = standings[email] if standings is not None else None
        earned = set(badge['earned']) if badge else set()
        if badge and has_details(student):
            earned.add('card')
        earned, banners = given.owned(student['user_id'], earned, student['best_streak'])
        me = email == viewer
        students.append({'place': student['place'], 'points': student['points'], 'email': email, 'name': _name(student),
                         'year': year(student['semester_no']),
                         'branch': _branch(student), 'crn_ending': endings.get(email), 'held': None, 'me': me,
                         'badges': sorted(earned), 'banner': student['banner'] if student['banner'] in banners else '', 'progress': badge['progress'] if badge and me else None})
    above = None
    for place in PLACES:
        level = [student for student in students if student['place'] == place]
        entry = {'place': place, 'ordinal': ORDINALS[place], 'tied': 0, 'winner': None}
        if len(level) == 1:
            winner = entry['winner'] = level[0]
            email, since = holding.get(place, (None, None))
            if email == winner['email'] and since > datetime.min:
                winner['held'] = duration_text(now - since)
            winners.add(winner['email'])
        elif level:
            entry.update(tied=len(level), points=level[0]['points'])
            # One more point wins the place only when it does not just catch up with the student above.
            if tied_place is None and (above is None or above > level[0]['points'] + 1):
                tied_place = ORDINALS[place]
        above = level[0]['points'] if level else above
        podium.append(entry)
    return {'podium': podium, 'tied_place': tied_place, 'ranked': bool(students), 'badges_ready': standings is not None,
            'others': [student for student in students if student['email'] not in winners]}


def place_held(leaders, email):
    """Return 1, 2 or 3 when this student holds that place alone, or None."""
    place = next((student['place'] for student in leaders if student['uploaded_by'] == email), None)
    alone = sum(student['place'] == place for student in leaders) == 1
    return place if place in PLACES and alone else None


def rank_text(hall, student):
    """Describe a student's own place in one line."""
    if student is None:
        return 'Not in the Hall of Fame yet'
    place = student['place']
    if place in PLACES:
        spot = hall['podium'][place - 1]
        if spot['tied']:
            return f"Tied for {spot['ordinal']}" + (', one more takes it' if hall['tied_place'] == spot['ordinal'] else '')
        return f"{spot['ordinal']} place" + (f" for {student['held']}" if student['held'] else '')
    return f'{ordinal(place)} in the Hall of Fame'
