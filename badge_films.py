"""Play each rare badge's film once, the next time its owner opens the dashboard."""

from contextlib import closing

import badges
import hall_of_fame
from db_agent import get_contribution_history
from mysql_db import connect, transaction


# The biggest moment comes first when several badges were earned since the last visit.
RARE = ('100', 'throne', '50', '25')
# Kept in a row without a student: badges earned before films existed have been marked as seen.
READY = 'ready'


def _rare_badges(admin_emails):
    _, uploads = get_contribution_history(admin_emails)
    _, breakers = hall_of_fame.replay(badges.point_changes(uploads))
    return {email: [badge for badge in RARE if badge in student['earned']]
            for email, student in badges.standings(uploads, breakers).items()}


def create_schema(admin_emails):
    with closing(connect()) as connection, transaction(connection) as cur:
        cur.execute('''CREATE TABLE IF NOT EXISTS badge_films_seen (
            id BIGINT AUTO_INCREMENT PRIMARY KEY,
            user_id BIGINT NULL,
            badge VARCHAR(20) NOT NULL,
            seen_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
            UNIQUE KEY badge_film_per_user (user_id, badge),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs''')
        cur.execute('SELECT 1 FROM badge_films_seen WHERE user_id IS NULL AND badge = %s LIMIT 1', (READY,))
        if cur.fetchone():
            return
        earned = [(badge, email) for email, won in _rare_badges(admin_emails).items() for badge in won]
        if earned:
            cur.executemany('''INSERT IGNORE INTO badge_films_seen (user_id, badge)
                SELECT id, %s FROM users WHERE LOWER(TRIM(email)) = %s''', earned)
        cur.execute('INSERT INTO badge_films_seen (user_id, badge) VALUES (NULL, %s)', (READY,))


def unseen(user_id, email, admin_emails):
    """Return the rare badges this student has but has not watched yet, biggest first, and which of them were given."""
    with closing(connect()) as connection, transaction(connection) as cur:
        cur.execute('SELECT badge FROM badge_films_seen WHERE user_id = %s OR user_id IS NULL', (user_id,))
        seen = {row['badge'] for row in cur.fetchall()}
        if READY not in seen or seen.issuperset(RARE):
            return {'badges': [], 'given': []}
        cur.execute("SELECT item, given FROM student_rewards WHERE user_id = %s AND kind = 'badge'", (user_id,))
        changed = {row['item']: bool(row['given']) for row in cur.fetchall()}
        # Most students have not uploaded anything, so they never wait for the full history.
        cur.execute('SELECT 1 FROM resources WHERE LOWER(TRIM(uploaded_by)) = %s LIMIT 1', (email,))
        uploaded = cur.fetchone()
    earned = _rare_badges(admin_emails).get(email, ()) if uploaded else ()
    waiting = [badge for badge in RARE if badge not in seen and changed.get(badge, badge in earned)]
    return {'badges': waiting, 'given': [badge for badge in waiting if badge not in earned]}


def mark_seen(user_id, watched):
    watched = [(user_id, badge) for badge in RARE if badge in watched]
    if watched:
        with closing(connect()) as connection, transaction(connection) as cur:
            cur.executemany('INSERT IGNORE INTO badge_films_seen (user_id, badge) VALUES (%s, %s)', watched)
