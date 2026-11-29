"""Search the shared PYQ archive and verified study materials."""

from contextlib import closing

from mysql_db import connect, in_clause, transaction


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


def normalize_query(value):
    return ' '.join(value[:QUERY_LIMIT].split())


def find_matches(query, *, category=None, offset=0, limit=GROUP_LIMIT):
    """Return one bounded result window and the full match count per category."""
    terms = dict.fromkeys(query.lower().split())
    if not terms:
        return []

    patterns = [
        '%' + term.replace('!', '!!').replace('%', '!%').replace('_', '!_') + '%'
        for term in terms
    ]
    match_conditions = ' AND '.join("searchable LIKE %s ESCAPE '!'" for _ in patterns)
    resource_categories = tuple(kind for kind in GROUPS if kind != 'pyq')
    placeholders, categories = in_clause(resource_categories)
    category_clause = ' AND category = %s' if category else ''
    params = [*categories, *patterns]
    if category:
        params.append(category)
    params.extend((offset, offset + limit))

    with closing(connect()) as connection, transaction(connection) as cursor:
        cursor.execute(f"""
            WITH catalogue AS (
                SELECT id, 'pyq' AS category, CONCAT(subject_code, ' - ', subject_name) AS title,
                       year, NULL AS branch, NULL AS semester, blob_url, original_filename AS file_name,
                       file_size, NULL AS created_at, LOWER(CONCAT_WS(' ', subject_code, subject_name)) AS searchable
                FROM pyqs
                UNION ALL
                SELECT id, category, title, NULL AS year, branch, semester, blob_url, file_name,
                       file_size, created_at, LOWER(CONCAT_WS(' ', title, subject_name)) AS searchable
                FROM resources
                WHERE category IN ({placeholders}) AND status = 'verified' AND removed_at IS NULL
            ), ranked AS (
                SELECT id, category, title, year, branch, semester, blob_url, file_name, file_size,
                       COUNT(*) OVER (PARTITION BY category) AS total,
                       ROW_NUMBER() OVER (
                           PARTITION BY category ORDER BY year DESC, created_at DESC, id DESC
                       ) AS result_number
                FROM catalogue
                WHERE {match_conditions}{category_clause}
            )
            SELECT id, category, title, year, branch, semester, blob_url, file_name, file_size, total
            FROM ranked
            WHERE result_number > %s AND result_number <= %s
            ORDER BY category, result_number
        """, params)
        return cursor.fetchall()
