"""Work out who holds each Hall of Fame place, and since when."""

from collections import Counter
from datetime import datetime, timedelta
from heapq import nlargest
from itertools import groupby
from operator import itemgetter


PLACES = (1, 2, 3)
ORDINALS = {1: '1st', 2: '2nd', 3: '3rd'}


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


def held_since(changes):
    """Replay (time, email, +1 or -1) changes and return {place: (email, time)} for the places held now."""
    points, levels, holding, floor = Counter(), {}, {}, 0
    for when, group in groupby(sorted(changes, key=itemgetter(0)), key=itemgetter(0)):
        affected = False
        for _, email, change in group:
            before = points[email]
            after = points[email] = before + change
            if before > 0:
                levels[before].discard(email)
                if not levels[before]:
                    del levels[before]
            if after > 0:
                levels.setdefault(after, set()).add(email)
            affected = affected or max(before, after) >= floor
        if not affected:
            continue
        holders, floor = _holders(levels)
        for place in PLACES:
            email = holders.get(place)
            if email is None:
                holding.pop(place, None)
            elif holding.get(place, (None,))[0] != email:
                holding[place] = (email, when)
    return holding


def duration_text(elapsed):
    hours = max(elapsed, timedelta()) // timedelta(hours=1)
    if hours < 1:
        return 'under an hour'
    days = hours // 24
    number, unit = (hours, 'hour') if days < 1 else (days, 'day') if days < 60 else (days // 30, 'month')
    return f'{number} {unit}{"" if number == 1 else "s"}'


def _name(student):
    return ' '.join((student['contributor_name'] or 'Student').split())


def _year(semester):
    return {1: '1st', 2: '2nd', 3: '3rd', 4: '4th'}.get((semester + 1) // 2) if semester else None


def build(leaders, holding, now):
    """Shape ranked students for the page: three places, the first tie to break, and everyone else."""
    podium, winners, tied_place = [], set(), None
    students = [{'place': student['place'], 'points': student['points'], 'email': student['uploaded_by'],
                 'name': _name(student), 'crn': student['crn'], 'year': _year(student['semester_no']),
                 'branch': (student['department'] or '').upper(), 'held': None}
                for student in leaders]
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
            tied_place = tied_place or ORDINALS[place]
        podium.append(entry)
    return {'podium': podium, 'tied_place': tied_place, 'ranked': bool(students),
            'others': [student for student in students if student['email'] not in winners]}
