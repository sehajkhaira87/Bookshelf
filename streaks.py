"""Count the days in a row a student opens the dashboard."""

from contextlib import closing
from datetime import date

from mysql_db import connect, transaction


# Reaching each of these days unlocks the streak banner of the same number, for good.
LEVELS = (1, 7, 15, 25, 50, 100, 200)
SAVED_DAY_EVERY = 7
MOST_SAVED_DAYS = 2
# A day starts at midnight in India.
TODAY_SQL = 'DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)'


def banner_level(banner):
    """Return 50 for 'streak-50', or None for any other banner."""
    name, _, level = (banner or '').partition('-')
    return int(level) if name == 'streak' and level in {str(day) for day in LEVELS} else None


def advance(current: int, saved: int, last_day: date | None, today: date):
    """Return (current, saved) after a visit today. A missed day uses up a saved day, if there is one."""
    missed = (today - last_day).days - 1 if last_day else None
    if missed is not None and missed < 0:
        return current, saved
    if missed is None or missed > saved:
        return 1, 0
    current, saved = current + 1, saved - missed
    if current % SAVED_DAY_EVERY == 0:
        saved = min(MOST_SAVED_DAYS, saved + 1)
    return current, saved


def create_schema(cur):
    cur.execute('''CREATE TABLE IF NOT EXISTS student_streaks (
        user_id BIGINT PRIMARY KEY,
        current_days INTEGER NOT NULL DEFAULT 0,
        best_days INTEGER NOT NULL DEFAULT 0,
        saved_days INTEGER NOT NULL DEFAULT 0,
        last_day DATE NULL,
        shown_level INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB''')


def visit(user_id):
    """Count today's first visit. Return the streak, and the day before it if it has just grown."""
    with closing(connect()) as connection, transaction(connection) as cur:
        # Two tabs opened together wait for each other here, so a day is never counted twice. INSERT IGNORE
        # would only share the row between them, and then each would block the other.
        cur.execute('INSERT INTO student_streaks (user_id) VALUES (%s) ON DUPLICATE KEY UPDATE user_id = student_streaks.user_id', (user_id,))
        cur.execute(f'''SELECT current_days, saved_days, last_day, {TODAY_SQL} AS today
            FROM student_streaks WHERE user_id = %s FOR UPDATE''', (user_id,))
        row = cur.fetchone()
        current, saved = advance(row['current_days'], row['saved_days'], row['last_day'], row['today'])
        if row['last_day'] is None or row['last_day'] < row['today']:
            cur.execute('''UPDATE student_streaks SET current_days = %s, saved_days = %s, last_day = %s,
                best_days = GREATEST(best_days, %s) WHERE user_id = %s''', (current, saved, row['today'], current, user_id))
    grew_from = row['current_days'] if current == row['current_days'] + 1 and current > 1 else None
    return {'days': current, 'grew_from': grew_from}


def banners(user_id):
    """Return the longest streak so far, and the highest unlock the student has already watched."""
    with closing(connect()) as connection, transaction(connection) as cur:
        cur.execute('SELECT best_days AS best, shown_level AS shown FROM student_streaks WHERE user_id = %s', (user_id,))
        return cur.fetchone() or {'best': 0, 'shown': 0}


def mark_shown(user_id):
    """Remember that every banner unlocked so far has had its unlocking moment."""
    with closing(connect()) as connection, transaction(connection) as cur:
        cur.execute('UPDATE student_streaks SET shown_level = best_days WHERE user_id = %s', (user_id,))
