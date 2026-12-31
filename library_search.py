"""Search the shared PYQ archive and verified study materials.

A search is read in two steps. plan_search() works out what each word may mean:
the word itself, a short form ("oops"), or the nearest catalogue word when it is
misspelled. Words such as "notes", "sem 3" and "cse" say which material to show
first. The database then finds the matching records, so new, removed and
unverified files are always treated correctly.

The SQL here uses only functions shared by MySQL and MariaDB, because the
college server may run either.
"""

from collections import Counter
from contextlib import closing
from dataclasses import dataclass, replace
from itertools import product
import logging
import re
from threading import Lock
import time

import mysql.connector

from mysql_db import connect, in_clause, transaction
from search_short_forms import DEPARTMENT_WORDS, MATERIAL_WORDS, SHORT_FORMS


logger = logging.getLogger(__name__)

GROUPS = {
    'pyq': ('pyqs', 'PYQs'),
    'notes': ('notes', 'Notes'),
    'assignment': ('assignments', 'Assignments'),
    'mst': ('mst-papers', 'MST Papers'),
    'book': ('digital-books', 'Digital Books'),
}
QUERY_LIMIT = 120
GROUP_LIMIT = 8
PAGE_SIZE = 24

# Columns searched in each table.
PYQ_COLUMNS = ('subject_code', 'subject_name')
RESOURCE_COLUMNS = ('title', 'subject_name')

VOCABULARY_SECONDS = 60
RETRY_SECONDS = 10
MAX_CORRECTED_WORDS = 8
MAX_PLANS = 500

SEPARATORS = "-–/(),.:;_'\""
STOP_WORDS = frozenset('a an and by for in of on or the to using with'.split())
# These help the order of the results but are never required.
EXTRA_WORDS = frozenset('previous year pdf sem semester exam subject lab laboratory practical'.split())
MATERIAL_PHRASES = {tuple(phrase.split()): kind for kind, phrases in MATERIAL_WORDS.items() for phrase in phrases}
ROMAN = ('i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii')
NUMERALS = {form: (str(number), roman) for number, roman in enumerate(ROMAN, 1) for form in (str(number), roman)}
ORDINALS = ('first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth')
ORDINAL_DIGITS = ('1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th')
NUMBERS = {form: number for number, forms in enumerate(zip(ROMAN, ORDINALS, ORDINAL_DIGITS), 1)
           for form in (str(number), *forms)}
SEMESTER_WORDS = frozenset(('sem', 'semester'))
YEAR_WORDS = frozenset(('year', 'yr'))
# First-year files are shared by every department and are not divided by semester.
FIRST_YEAR = frozenset((1, 2))
# Joined words whose initials students write as two letters, as in "dbms".
COMPOUND_INITIALS = {'database': 'db', 'electromagnetic': 'em', 'microprocessor': 'mp', 'microprocessors': 'mp'}

STRONG, INITIALS, WEAK = 30, 20, 10
SEMESTER_MATCH, DEPARTMENT_MATCH = 60, 50


@dataclass(frozen=True)
class Option:
    """One reading of a search word. Spaces in a pattern mark word boundaries."""
    pattern: str
    label: str
    weight: int
    literal: bool = False
    year: int | None = None
    department: str | None = None


@dataclass(frozen=True)
class Plan:
    required: tuple = ()
    optional: tuple = ()
    phrases: tuple = ()
    raw: str = ''
    understood: str | None = None
    meaning: str | None = None
    kinds: tuple = ()
    semesters: tuple = ()
    department: str | None = None


def normalize_query(value):
    return ' '.join(value[:QUERY_LIMIT].split())


def normalize_text(value):
    """Match the text produced by _normalized_sql()."""
    text = value.lower().replace('&', ' and ')
    for separator in SEPARATORS:
        text = text.replace(separator, ' ')
    for _ in range(2):
        text = text.replace('  ', ' ')
    return f' {text} '


def _normalized_sql(*columns):
    text = f"REPLACE(LOWER(CONCAT_WS(' ', {', '.join(columns)})), '&', ' and ')"
    for separator in SEPARATORS:
        quoted = "''" if separator == "'" else separator
        text = f"REPLACE({text}, '{quoted}', ' ')"
    for _ in range(2):
        text = f"REPLACE({text}, '  ', ' ')"
    return f"CONCAT(' ', {text}, ' ')"


def _stem(word):
    """Let singular and plural forms find each other."""
    if len(word) < 4 or not word.isalpha():
        return word
    if word.endswith('ies') and len(word) > 6:
        return word[:-3]
    if word.endswith('sses'):
        return word[:-2]
    if word.endswith('s') and not word.endswith(('ss', 'us', 'is', 'ics')):
        return word[:-1]
    if word.endswith('y') and len(word) > 6:
        return word[:-1]
    return word


def _phrase_pattern(phrase):
    words = normalize_text(phrase).split()
    if not words:
        return ''
    # "Mathematics I" must not match "Mathematics II".
    ending = words[-1] + ' ' if len(words[-1]) == 1 or words[-1] in NUMERALS else _stem(words[-1])
    return ' ' + ' '.join([*words[:-1], ending])


def _initials(subject_name):
    """Return the short forms made from the first letters of a subject name."""
    words = normalize_text(subject_name.split('(')[0]).split()
    while words and (words[-1] in NUMERALS or words[-1] in ('lab', 'laboratory')):
        words.pop()
    main = [word for word in words if word not in STOP_WORDS]
    if len(main) < 2:
        return ' '.join(words), set()
    forms = {''.join(word[0] for word in chosen) for chosen in (words, main)}
    forms.add(''.join(COMPOUND_INITIALS.get(word, word[0]) for word in main))
    return ' '.join(words), {form for form in forms if 2 <= len(form) <= 6 and form.isalpha()}


class CatalogueIndex:
    """Words, subjects and initials currently used in the catalogue."""

    def __init__(self, records=(), departments=()):
        """Read (code, subject name, title, year, number of files) records."""
        self.departments = {code: code for code in departments if code != 'as'} | DEPARTMENT_WORDS
        self.documents = set()
        self.words = Counter()
        self.joined = {}
        self.plans = {}
        initials = {}
        for code, subject, title, year, count in records:
            subject, title = subject or '', title or ''
            self.documents.add((normalize_text(' '.join(filter(None, (code, title, subject)))), year))
            for text in (subject, title):
                words = [word for word in normalize_text(text).split() if len(word) > 1]
                for word in words:
                    self.words[word] += count
                for first, second in zip(words, words[1:]):
                    if len(first) > 2 and len(second) > 2 and (first + second).isalpha():
                        self.joined.setdefault(first + second, f'{first} {second}')
            name, forms = _initials(subject)
            for form in forms:
                initials.setdefault(form, Counter())[name] += count
        self.text = '\n'.join(text for text, _ in self.documents)
        self.years = {year for _, year in self.documents if year}
        self.initials = {form: [name for name, _ in names.most_common(5)] for form, names in initials.items()}

    def has(self, option):
        if option.department:
            return False  # The words here do not record departments; the database checks them.
        return option.year in self.years if option.year else option.pattern in self.text

    def matches_all(self, groups):
        return any(all(any(option.year == year if option.year else option.pattern in text for option in group)
                       for group in groups) for text, year in self.documents)


_index = None
_index_expires = 0.0
_index_lock = Lock()


def _load_index():
    resource_categories = tuple(kind for kind in GROUPS if kind != 'pyq')
    placeholders, categories = in_clause(resource_categories)
    with closing(connect()) as connection, transaction(connection, dictionary=False) as cursor:
        cursor.execute(f"""
            SELECT subject_code, subject_name, NULL, year, COUNT(*)
            FROM pyqs GROUP BY subject_code, subject_name, year
            UNION ALL
            SELECT NULL, subject_name, title, NULL, COUNT(*)
            FROM resources
            WHERE category IN ({placeholders}) AND status = 'verified' AND removed_at IS NULL
            GROUP BY subject_name, title
        """, categories)
        records = cursor.fetchall()
        cursor.execute('SELECT DISTINCT LOWER(branch) FROM resources')
        return CatalogueIndex(records, [branch for branch, in cursor.fetchall()])


def _catalogue_index():
    """Return the catalogue words, read again at most once a minute per worker."""
    global _index, _index_expires
    with _index_lock:
        if _index is None or time.monotonic() >= _index_expires:
            try:
                _index = _load_index()
                _index_expires = time.monotonic() + VOCABULARY_SECONDS
            except (mysql.connector.Error, ValueError):
                # Direct matches and listed short forms still work without it.
                # Wait before trying again so searches do not queue behind a stopped database.
                logger.warning('Could not read the catalogue words used for spelling suggestions')
                _index = _index or CatalogueIndex()
                _index_expires = time.monotonic() + RETRY_SECONDS
        return _index


def _edit_distance(word, candidate):
    """Count typing mistakes, also against the start of a longer candidate."""
    before_previous, previous = None, list(range(len(candidate) + 1))
    for row, letter in enumerate(word, 1):
        current = [row]
        for column, other in enumerate(candidate, 1):
            cost = min(previous[column] + 1, current[-1] + 1, previous[column - 1] + (letter != other))
            if row > 1 and column > 1 and letter == candidate[column - 2] and word[row - 2] == other:
                cost = min(cost, before_previous[column - 2] + 1)
            current.append(cost)
        before_previous, previous = previous, current
    return previous[-1], min(previous[max(len(word) - 1, 0):], default=previous[-1])


def _corrections(word, index):
    """Find the nearest catalogue words for a misspelled word."""
    size = len(word)
    if size < 4 or not word.isalpha():
        return []
    limit = 1 if size < 6 else 2 if size < 10 else 3
    prefix_limit = 1 if size < 9 else 2
    letters = Counter(word)
    found = []
    candidates = [(known, known, count) for known, count in index.words.items()]
    candidates += [(joined, phrase, 1) for joined, phrase in index.joined.items()]
    candidates += [(short, name, 1) for short, names in SHORT_FORMS.items() if len(short) > 3
                   for name in names if _phrase_pattern(name) in index.text]
    for candidate, meaning, count in candidates:
        if len(candidate) < max(4, size - limit) or not candidate.isalpha():
            continue
        # Each mistake can account for only one letter missing from the candidate.
        if (letters - Counter(candidate)).total() > limit:
            continue
        full, prefix = _edit_distance(word, candidate)
        distance = full if full <= limit else None
        if size >= 5 and prefix <= prefix_limit and (distance is None or prefix + .5 < distance):
            distance = prefix + .5
        if distance is None or (distance >= 2 and word[0] != candidate[0]) or (size < 6 and word[0] != candidate[0]):
            continue
        found.append((distance, -count, meaning))
    if not found:
        return []
    closest = min(found)[0]
    options = {}
    for distance, _, meaning in sorted(found):
        if distance == closest:
            pattern = _phrase_pattern(meaning)
            options.setdefault(pattern, Option(pattern, meaning, WEAK))
    return list(options.values())[:3]


def _is_short_form(word, index):
    return word in SHORT_FORMS or word in index.initials


def _join_letters(words, index):
    """Read "d b m s" and "o.s." as one short form."""
    result, position = [], 0
    while position < len(words):
        end = position
        while end < len(words) and len(words[end]) == 1:
            end += 1
        joined = ''.join(words[position:end])
        if end - position > 1 and _is_short_form(joined, index):
            result.append(joined)
            position = end
        else:
            result.append(words[position])
            position += 1
    return result


def _join_codes(words, index):
    """Keep the letters and number of a paper code together, as in "btcs 502"."""
    result = []
    for word in words:
        if result and result[-1].isalpha() and word.isdigit() and len(word) > 1 and f'{result[-1]} {word}' in index.text:
            result[-1] += f' {word}'
        else:
            result.append(word)
    return result


def _correct_material_word(word, index):
    """Read "assigment" and "semster" as the words they resemble."""
    if len(word) < 4 or not word.isalpha() or _is_short_form(word, index) or f' {word}' in index.text:
        return word
    known = [phrase[0] for phrase in MATERIAL_PHRASES if len(phrase) == 1 and len(phrase[0]) > 3] + ['semester']
    if word in known or word in NUMBERS:
        return word
    limit = 1 if len(word) < 8 else 2
    near = [(_edit_distance(word, other)[0], other) for other in known
            if abs(len(word) - len(other)) <= limit and word[0] == other[0]
            and (len(word) > 4 or word[-1] == other[-1])]
    distance, other = min(near, default=(limit + 1, word))
    return other if distance <= limit else word


def _read_request(words, index):
    """Separate the kind of material, semester and department from the subject."""
    kinds, semesters, subject = [], (), []
    words = [_correct_material_word(word, index) for word in words]
    position = 0
    while position < len(words):
        word, following = words[position], [*words[position + 1:position + 3], '', '']
        used = next((size for size in (3, 2, 1) if tuple(words[position:position + size]) in MATERIAL_PHRASES), 0)
        number = None
        if used:
            kinds.append(MATERIAL_PHRASES[tuple(words[position:position + used])])
        elif word in ('last', 'past', 'previous') and (following[0].startswith('year') or following[1].startswith('year')):
            kinds.append('pyq')
            used = 2 if following[0].startswith('year') else 3
        elif (word, following[0]) in (('applied', 'science'), ('applied', 'sciences')):
            semesters, used = semesters or (1, 2), 2
        elif word in SEMESTER_WORDS | YEAR_WORDS and following[0] in NUMBERS:
            number, unit, used = NUMBERS[following[0]], word, 2
        elif word in NUMBERS and following[0] in SEMESTER_WORDS | YEAR_WORDS and following[1] not in NUMBERS:
            number, unit, used = NUMBERS[word], following[0], 2
        elif (word, following[0]) == ('final', 'year'):
            number, unit, used = 4, 'year', 2
        if number and unit in SEMESTER_WORDS:
            semesters = semesters or (number,)
        elif number and number <= 4:
            semesters = semesters or (2 * number - 1, 2 * number)
        if not used:
            subject.append(word)
        position += used or 1
    if 'mst' in kinds:
        # "MST papers" and "previous year MST" ask for MST papers, not final exam papers.
        kinds = [kind for kind in kinds if kind != 'pyq']

    department = None
    for position, word in enumerate(subject):
        code = index.departments.get(word)
        before, after = subject[max(position - 1, 0):position], subject[position + 1:position + 2]
        named = after and after[0] in ('branch', 'department', 'dept')
        if not code:
            continue
        # Words such as "it" and "electrical" are departments only beside a semester,
        # and never when the catalogue uses them in a subject like "electrical machines".
        shared = _is_short_form(word, index) or f' {word}' in index.text
        in_subject = any(phrase and f" {' '.join(phrase)}" in index.text for phrase in
                         (before and before + [word], after and [word] + after))
        if named or not (in_subject or (shared and not semesters)):
            department = code
            del subject[position:position + (2 if named else 1)]
            break
    return subject, tuple(dict.fromkeys(kinds)), semesters, department


def _query_words(query):
    text = normalize_text(query)
    text = re.sub(r' (sem|semester|year|yr)(\d) ', r' \1 \2 ', text)
    return re.sub(r' (\d(?:st|nd|rd|th)?)(sem|semester|year|yr) ', r' \1 \2 ', text).split()


def _search_words(words, index):
    words = _join_letters(words, index)
    words = _join_letters([word for word in words if word not in STOP_WORDS], index) or words
    result = []
    for word in dict.fromkeys(words):
        # "micro processor" is written as one word in the catalogue.
        if result and min(len(result[-1]), len(word)) > 2 and (result[-1] + word).isalpha():
            joined = _stem(result[-1] + word)
            if f' {result[-1]} {word}' not in index.text and f' {joined}' in index.text:
                result[-1] += word
                continue
        # "btcs502" and "maths3" contain two search words.
        parts = re.fullmatch(r'([a-z]{2,})(\d+)', word)
        if parts and word not in SHORT_FORMS and word not in index.text:
            result.extend(parts.groups())
        else:
            result.append(word)
    return list(dict.fromkeys(_join_codes(result, index)))


def _options(word, index, corrections=(), *, correct=False):
    """List the possible meanings of one search word, strongest first.

    Corrections are added for a word the catalogue does not contain, or on request.
    """
    literal = lambda pattern, weight=STRONG: Option(pattern, word, weight, literal=True)
    if word in NUMERALS:
        return [literal(f' {form} ') for form in NUMERALS[word]]
    if word.isdigit():
        options = [literal(word if len(word) > 2 else f' {word}')]
        if re.fullmatch(r'(19|20)\d\d', word):
            options.append(replace(options[0], year=int(word)))
        return options

    names = SHORT_FORMS.get(word, ())
    options = [Option(_phrase_pattern(name), name, STRONG) for name in names]
    if not word.isalpha():
        options.append(literal(word))
    elif len(word) <= 3 and (names or len(word) == 1 or (len(word) == 2 and word in index.initials)):
        # A short form should not match the start of unrelated words.
        options.append(literal(f' {word} ', INITIALS if names else STRONG))
    else:
        start = literal(f' {_stem(word)}')
        options.append(start)
        if len(word) > 4 or (len(word) == 4 and not index.has(start)):
            options.append(literal(_stem(word), WEAK))
        if word.endswith('ics') and word[:-1] in index.words:
            options.append(literal(f' {word[:-1]} ', WEAK))  # "electronics" and "electronic devices"
    # "datastructure" is two words in the catalogue.
    joined = index.joined.get(word) or index.joined.get(word + 's')
    if joined:
        options.append(Option(_phrase_pattern(joined), joined, STRONG))
    if f' {word} ' not in index.text or (len(word) <= 3 and word not in index.words):
        options += [Option(_phrase_pattern(name), name, INITIALS) for name in index.initials.get(word, ())]

    if correct or not any(index.has(option) for option in options):
        options += corrections
    unique = {}
    for option in options:
        unique.setdefault(option.pattern, option)
    return sorted(unique.values(), key=lambda option: -option.weight)


def _meaning(word, group, index):
    """Describe the reading of one word, or return it unchanged."""
    known = [option for option in group if index.has(option)]
    other = [option for option in known if not option.literal]
    if not other or (other[0].weight < STRONG and any(option.literal and option.weight == STRONG for option in known)):
        return word
    labels = dict.fromkeys(option.label for option in other if option.weight == other[0].weight)
    return ' or '.join(list(labels)[:2])


def _phrases(groups):
    """List whole phrases that should appear first when a record contains one."""
    phrases = []
    readings = [[option.label for option in group if option.weight == group[0].weight] for group in groups[:4]]
    for choice in product(*[list(dict.fromkeys(labels))[:3] for labels in readings]):
        phrases.append(_phrase_pattern(' '.join(choice)))
    return tuple(dict.fromkeys(filter(None, phrases)))[:6]


def _place_name(semesters, department):
    names = [department.upper()] if department else []
    if semesters:
        names.append(f'Semester {semesters[0]}' if len(semesters) == 1 else 'Semesters {} and {}'.format(*semesters))
    return names


def _build_plan(query, index):
    subject, kinds, semesters, department = _read_request(_query_words(query), index)
    if FIRST_YEAR.issuperset(semesters) and semesters:
        department = None
    request = dict(kinds=kinds, semesters=semesters, department=department)
    place = _place_name(semesters, department)
    words = _search_words(subject, index)
    if not words or (any(request.values()) and EXTRA_WORDS.issuperset(words)):
        if any(request.values()):
            return Plan(understood=' · '.join(place) or None, **request)
        return Plan(raw=query.lower())
    corrections = {}
    groups = {}
    for word in words:
        groups[word] = _options(word, index)
        if not any(index.has(option) for option in groups[word]) and len(corrections) < MAX_CORRECTED_WORDS:
            corrections[word] = _corrections(word, index)
            groups[word] = _options(word, index, corrections[word])
    main = [word for word in words if word not in EXTRA_WORDS] or words
    needed = main
    if not index.matches_all([groups[word] for word in main]):
        corrected = dict(groups)
        for word in main:
            if word not in corrections and len(corrections) < MAX_CORRECTED_WORDS:
                corrections[word] = _corrections(word, index)
            corrected[word] = _options(word, index, corrections.get(word, ()), correct=True)
        # Set aside words found nowhere, then unit or part numbers.
        known = [word for word in main if any(index.has(option) for option in corrected[word])]
        unnumbered = [word for word in known if word not in NUMERALS]
        attempts = [main, known, unnumbered]
        # Suggestions appear while the last word is still being typed, as in "physics no".
        if len(main) > 1 and any(word.startswith(main[-1]) for word in ('semester', *(phrase[0] for phrase in MATERIAL_PHRASES))):
            attempts.append(main[:-1])
        # Then allow one word of a longer search to be missing, trying the last first.
        if len(unnumbered) > 2:
            attempts += [unnumbered[:gap] + unnumbered[gap + 1:] for gap in reversed(range(len(unnumbered)))]
        for attempt in attempts:
            if attempt and index.matches_all([corrected[word] for word in attempt]):
                groups, needed = corrected, attempt
                break

    code = index.departments.get(words[0]) if len(words) == 1 and kinds else None
    if code and not department:
        # "Mechanical notes" may mean the subject or the whole department.
        groups[words[0]].append(Option('', code.upper(), INITIALS, department=code))
    required = tuple(tuple(groups[word]) for word in needed)
    optional = tuple(tuple(groups[word]) for word in words if word not in needed)
    meanings = [_meaning(word, groups[word], index) for word in needed]
    meaning = ' '.join(meanings) if meanings != main else None
    understood = ' · '.join([' '.join(meanings), *place]) if place else meaning
    return Plan(required, optional, _phrases(required), understood=understood, meaning=meaning, **request)


def plan_search(query):
    """Work out what a student is looking for."""
    query = normalize_query(query)
    index = _catalogue_index()
    plan = index.plans.get(query)
    if plan is None:
        plan = _build_plan(query, index)
        if len(index.plans) >= MAX_PLANS:
            index.plans.clear()
        index.plans[query] = plan
    return plan


def understood_as(query):
    """Return the wording used when it differs from what the student typed."""
    return plan_search(query).understood


def group_order(query):
    """Return every kind of material, starting with the kinds the student asked for."""
    return list(dict.fromkeys((*plan_search(query).kinds, *GROUPS)))


def _like(text, *, before='%'):
    return before + text.replace('!', '!!').replace('%', '!%').replace('_', '!_') + '%'


def _option_sql(option):
    if option.year:
        return 'exam_year = %s', option.year
    if option.department:
        return 'LOWER(branch) = %s', option.department
    return "searchable LIKE %s ESCAPE '!'", _like(option.pattern)


def _place_sql(plan):
    """Return a (condition, values, score) entry for the semester and the department."""
    places = []
    if plan.semesters:
        placeholders, values = in_clause(plan.semesters)
        first_year = FIRST_YEAR.issuperset(plan.semesters)
        shared = "OR LOWER(branch) = 'as'" if first_year else "AND LOWER(branch) <> 'as'"
        places.append((f'(semester IN ({placeholders}) {shared})', list(values), SEMESTER_MATCH))
    if plan.department:
        places.append(('LOWER(branch) = %s', [plan.department], DEPARTMENT_MATCH))
    return places


def place_order(query):
    """Return a sort value that puts the requested semester and department first."""
    places = _place_sql(plan_search(query))
    return (' + '.join(f'CASE WHEN {sql} THEN {score} ELSE 0 END' for sql, _, score in places),
            [value for _, values, _ in places for value in values])


def _condition_sql(plan):
    if plan.raw:
        return "original LIKE %s ESCAPE '!'", [_like(plan.raw)]
    if not plan.required:
        # "Sem 3 notes" names no subject, so the semester itself must match.
        places = _place_sql(plan)
        return (' AND '.join(sql for sql, _, _ in places) or '1 = 1',
                [value for _, values, _ in places for value in values])
    conditions, params = [], []
    for group in plan.required:
        parts = [_option_sql(option) for option in group]
        conditions.append('(' + ' OR '.join(sql for sql, _ in parts) + ')')
        params.extend(value for _, value in parts)
    return ' AND '.join(conditions), params


def _score_sql(plan):
    """Put the closest reading first, then records that begin with the phrase."""
    scores, params = ['0'], []
    for group in (*plan.required, *plan.optional):
        cases = []
        for option in group:
            sql, value = _option_sql(option)
            cases.append(f'WHEN {sql} THEN {option.weight}')
            params.append(value)
        scores.append(f"CASE {' '.join(cases)} ELSE 0 END")
    if plan.phrases:
        starts = ' OR '.join(["searchable LIKE %s ESCAPE '!'", "subject LIKE %s ESCAPE '!'"] * len(plan.phrases))
        contains = ' OR '.join(["searchable LIKE %s ESCAPE '!'"] * len(plan.phrases))
        scores.append(f'CASE WHEN {starts} THEN 25 WHEN {contains} THEN 15 ELSE 0 END')
        params.extend(_like(phrase, before='') for phrase in plan.phrases for _ in range(2))
        params.extend(_like(phrase) for phrase in plan.phrases)
    for sql, values, score in _place_sql(plan):
        scores.append(f'CASE WHEN {sql} THEN {score} ELSE 0 END')
        params.extend(values)
    return ' + '.join(scores), params


# LIMIT makes the database prepare the text once per record instead of once per comparison.
_PREPARE_ONCE = 'LIMIT 1000000000'


def search_condition(query, table, columns, *, year_column='NULL', branch_column='NULL', semester_column='NULL'):
    """Return a WHERE condition and its values for a single-table listing.

    The table and column names must come from this application, not a request.
    """
    condition, params = _condition_sql(plan_search(query))
    return f"""id IN (SELECT id FROM (
        SELECT id, {_normalized_sql(*columns)} AS searchable, LOWER(CONCAT_WS(' ', {', '.join(columns)})) AS original,
               {year_column} AS exam_year, {branch_column} AS branch, {semester_column} AS semester
        FROM {table} {_PREPARE_ONCE}
    ) AS search_text WHERE {condition})""", params


def find_matches(query, *, category=None, offset=0, limit=GROUP_LIMIT):
    """Return one bounded result window and the full match count per category."""
    query = normalize_query(query)
    if not query:
        return []

    plan = plan_search(query)
    condition, condition_params = _condition_sql(plan)
    score, score_params = _score_sql(plan)
    resource_categories = tuple(kind for kind in GROUPS if kind != 'pyq')
    placeholders, categories = in_clause(resource_categories)
    category_clause = ' AND category = %s' if category else ''
    params = [*categories, *score_params, *condition_params]
    if category:
        params.append(category)
    params.extend((offset, offset + limit))

    with closing(connect()) as connection, transaction(connection) as cursor:
        cursor.execute(f"""
            WITH catalogue AS (
                SELECT id, 'pyq' AS category, CONCAT(subject_code, ' - ', subject_name) AS title,
                       year, NULL AS branch, NULL AS semester, blob_url, original_filename AS file_name,
                       file_size, NULL AS created_at, year AS exam_year,
                       {_normalized_sql(*PYQ_COLUMNS)} AS searchable, {_normalized_sql('subject_name')} AS subject,
                       LOWER(CONCAT_WS(' ', {', '.join(PYQ_COLUMNS)})) AS original
                FROM pyqs
                UNION ALL
                SELECT id, category, title, NULL AS year, branch, semester, blob_url, file_name,
                       file_size, created_at, NULL AS exam_year,
                       {_normalized_sql(*RESOURCE_COLUMNS)} AS searchable, {_normalized_sql('subject_name')} AS subject,
                       LOWER(CONCAT_WS(' ', {', '.join(RESOURCE_COLUMNS)})) AS original
                FROM resources
                WHERE category IN ({placeholders}) AND status = 'verified' AND removed_at IS NULL
                {_PREPARE_ONCE}
            ), scored AS (
                SELECT id, category, title, year, branch, semester, blob_url, file_name, file_size, created_at,
                       {score} AS score
                FROM catalogue
                WHERE {condition}{category_clause}
            ), ranked AS (
                SELECT id, category, title, year, branch, semester, blob_url, file_name, file_size, created_at,
                       COUNT(*) OVER (PARTITION BY category) AS total,
                       ROW_NUMBER() OVER (
                           PARTITION BY category ORDER BY score DESC, year DESC, created_at DESC, id DESC
                       ) AS result_number
                FROM scored
            )
            SELECT id, category, title, year, branch, semester, blob_url, file_name, file_size, created_at, total
            FROM ranked
            WHERE result_number > %s AND result_number <= %s
            ORDER BY category, result_number
        """, params)
        return cursor.fetchall()
