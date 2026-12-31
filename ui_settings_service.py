"""Persist a bounded set of dashboard appearance options."""
from contextlib import contextmanager
from datetime import timezone
from unicodedata import category

from audit_service import record_audit
from mysql_db import ensure_column, get_connection, transaction as database_transaction


PALETTES = {
    'classic': {'label': 'Bookshelf gold', 'accent': '#9a7b32', 'highlight': '#f2c14e', 'tint': '#fffcf5'},
    'forest': {'label': 'Forest green', 'accent': '#34634a', 'highlight': '#95c8a7', 'tint': '#f0f7f1'},
    'ocean': {'label': 'Ocean blue', 'accent': '#326b89', 'highlight': '#8fc8e5', 'tint': '#eef6fb'},
    'plum': {'label': 'Soft plum', 'accent': '#765181', 'highlight': '#cbb0da', 'tint': '#f8f1fb'},
}
SHAPES = {'rounded': {'card_radius': 24, 'small_radius': 12},
          'soft': {'card_radius': 16, 'small_radius': 10},
          'square': {'card_radius': 4, 'small_radius': 4}}
DENSITIES = {'comfortable': {'card_gap': 24, 'card_padding': 24},
             'compact': {'card_gap': 16, 'card_padding': 18}}
SEASONS = {'off': 'Off', 'winter': 'Winter snowfall', 'autumn': 'Autumn leaves', 'lohri': 'Lohri bonfire',
           'diwali': 'Diwali diyas', 'exam': 'Exam time'}
EFFECT_LABELS = {'snowfall_enabled': 'snowfall', 'pyq_preview_enabled': 'PDF preview',
                 'page_cards_enabled': 'paper page cards'}
SETTING_FIELDS = ('dashboard_title', 'dashboard_subtitle', 'banner_text', 'palette', 'card_shape', 'density', 'season', *EFFECT_LABELS)
DEFAULT_VALUES = {
    'dashboard_title': '',
    'dashboard_subtitle': 'Select your department to continue.',
    'banner_text': '',
    'palette': 'classic',
    'card_shape': 'rounded',
    'density': 'comfortable',
    'season': 'off',
    'snowfall_enabled': False,
    'pyq_preview_enabled': False,
    'page_cards_enabled': False,
}


class AppearanceUnavailable(RuntimeError):
    """The saved appearance could not be read or written."""


class AppearanceConflict(ValueError):
    """Another editor saved after the displayed version was loaded."""


def _with_tokens(values, revision=0, updated_at=None):
    return {**values, **PALETTES[values['palette']], **SHAPES[values['card_shape']],
            **DENSITIES[values['density']], 'revision': revision, 'updated_at': updated_at}


DEFAULT_SETTINGS = _with_tokens(DEFAULT_VALUES)


def validate_settings(values):
    """Return only recognized values; no user input becomes CSS or HTML."""
    result = {}
    for field, label, limit, required in (
        ('dashboard_title', 'Dashboard title', 100, False),
        ('dashboard_subtitle', 'Dashboard subtitle', 180, True),
        ('banner_text', 'Welcome banner', 300, False),
    ):
        value = values.get(field, '')
        if not isinstance(value, str):
            raise ValueError(f'{label} must be plain text.')
        value = value.strip()
        if (required and not value) or len(value) > limit:
            raise ValueError(f'{label} must contain {"1 to " if required else "at most "}{limit} characters.')
        if any(category(character) in {'Cc', 'Cs'} for character in value):
            raise ValueError(f'{label} must be a single line of text.')
        result[field] = value
    for field, choices, label in (('palette', PALETTES, 'accent palette'),
                                   ('card_shape', SHAPES, 'card shape'),
                                   ('density', DENSITIES, 'spacing')):
        value = values.get(field)
        if not isinstance(value, str) or value not in choices:
            raise ValueError(f'Choose a valid {label}.')
        result[field] = value
    for field in EFFECT_LABELS:
        result[field] = _effect_enabled(field, values.get(field, DEFAULT_VALUES[field]))
    result['season'] = _season(values.get('season') or ('winter' if result['snowfall_enabled'] else 'off'))
    result['snowfall_enabled'] = result['season'] == 'winter'
    return result


def _season(value):
    if not isinstance(value, str) or value not in SEASONS:
        raise ValueError('Choose a valid season.')
    return value


def _effect_enabled(field, value):
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value in ('on', 'off'):
        return value == 'on'
    raise ValueError(f'Choose whether {EFFECT_LABELS[field]} is on or off.')


def _revision(value):
    if not isinstance(value, (str, int)) or isinstance(value, bool):
        raise ValueError('Reload the editor before saving.')
    value = str(value)
    if not value.isascii() or not value.isdecimal() or len(value) > 19:
        raise ValueError('Reload the editor before saving.')
    parsed = int(value)
    if parsed >= 9223372036854775807:
        raise ValueError('Reload the editor before saving.')
    return parsed


@contextmanager
def _transaction():
    conn = get_connection()
    if conn is None:
        raise AppearanceUnavailable('Appearance settings are temporarily unavailable.')
    try:
        with database_transaction(conn) as cur:
            yield cur
    except ValueError:
        raise
    except Exception as exc:
        raise AppearanceUnavailable('Appearance settings are temporarily unavailable.') from exc
    finally:
        conn.close()


def create_schema(seed=True):
    with _transaction() as cur:
        cur.execute('''
            CREATE TABLE IF NOT EXISTS site_appearance (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                dashboard_title VARCHAR(100) NOT NULL DEFAULT '',
                dashboard_subtitle VARCHAR(180) NOT NULL DEFAULT 'Select your department to continue.',
                banner_text VARCHAR(300) NOT NULL DEFAULT '',
                palette VARCHAR(20) NOT NULL DEFAULT 'classic'
                    CHECK (palette IN ('classic', 'forest', 'ocean', 'plum')),
                card_shape VARCHAR(20) NOT NULL DEFAULT 'rounded'
                    CHECK (card_shape IN ('rounded', 'soft', 'square')),
                density VARCHAR(20) NOT NULL DEFAULT 'comfortable'
                    CHECK (density IN ('comfortable', 'compact')),
                revision BIGINT NOT NULL DEFAULT 0,
                updated_by VARCHAR(255),
                updated_at DATETIME(6),
                snowfall_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (snowfall_enabled IN (0, 1)),
                pyq_preview_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (pyq_preview_enabled IN (0, 1)),
                page_cards_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (page_cards_enabled IN (0, 1)),
                season VARCHAR(20) NOT NULL DEFAULT ''
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs
        ''')
        ensure_column(cur, 'site_appearance', 'snowfall_enabled', 'BOOLEAN NOT NULL DEFAULT FALSE')
        ensure_column(cur, 'site_appearance', 'pyq_preview_enabled', 'BOOLEAN NOT NULL DEFAULT FALSE')
        ensure_column(cur, 'site_appearance', 'page_cards_enabled', 'BOOLEAN NOT NULL DEFAULT FALSE')
        # Empty until a season is first saved; until then the older snowfall setting decides.
        ensure_column(cur, 'site_appearance', 'season', "VARCHAR(20) NOT NULL DEFAULT ''")
        if seed:
            cur.execute('''INSERT INTO site_appearance (id) VALUES (1)
                ON DUPLICATE KEY UPDATE id=id''')


def get_settings():
    with _transaction() as cur:
        cur.execute('''SELECT dashboard_title, dashboard_subtitle, banner_text, palette,
            card_shape, density, season, snowfall_enabled, pyq_preview_enabled, page_cards_enabled, revision, updated_at
            FROM site_appearance WHERE id = 1''')
        row = cur.fetchone()
    if not row:
        return dict(DEFAULT_SETTINGS)
    try:
        # Connector/Python returns MySQL BOOLEAN/TINYINT fields as integers.
        for field, label in EFFECT_LABELS.items():
            if row[field] not in (0, 1):
                raise ValueError(f'Saved {label} setting is invalid.')
            row[field] = bool(row[field])
        updated_at = row.get('updated_at')
        if updated_at is not None:
            updated_at = (updated_at.replace(tzinfo=timezone.utc) if updated_at.tzinfo is None
                          else updated_at.astimezone(timezone.utc))
        return _with_tokens(validate_settings(row), _revision(row['revision']), updated_at)
    except (ValueError, KeyError, TypeError) as exc:
        raise AppearanceUnavailable('Saved appearance settings could not be loaded.') from exc


def _editor_actor(actor):
    actor = str(actor or '').strip()
    if not actor or len(actor) > 255:
        raise ValueError('An authenticated editor is required.')
    return actor


def save_settings(values, actor, revision):
    values, revision = validate_settings(values), _revision(revision)
    actor = _editor_actor(actor)
    with _transaction() as cur:
        cur.execute('''UPDATE site_appearance SET dashboard_title=%s, dashboard_subtitle=%s,
            banner_text=%s, palette=%s, card_shape=%s, density=%s, season=%s, snowfall_enabled=%s,
            pyq_preview_enabled=%s, page_cards_enabled=%s, updated_by=%s,
            updated_at=CURRENT_TIMESTAMP(6), revision=revision+1
            WHERE id=1 AND revision=%s''',
            tuple(values[field] for field in SETTING_FIELDS) + (actor, revision))
        if cur.rowcount != 1:
            raise AppearanceConflict('The appearance changed while you were editing. Reload the editor and try again.')
        record_audit(cur, 'appearance.saved', actor_email=actor, target_type='appearance', target_id=1,
                     changed_fields=SETTING_FIELDS, revision=revision + 1)


def reset_settings(actor, revision):
    save_settings(DEFAULT_VALUES, actor, revision)


def save_season(value, actor, revision):
    season, actor, revision = _season(value), _editor_actor(actor), _revision(revision)
    with _transaction() as cur:
        # The older snowfall setting follows along, so an earlier release still reads it correctly.
        cur.execute('''UPDATE site_appearance SET season=%s, snowfall_enabled=%s, updated_by=%s,
            updated_at=CURRENT_TIMESTAMP(6), revision=revision+1
            WHERE id=1 AND revision=%s''', (season, season == 'winter', actor, revision))
        if cur.rowcount != 1:
            raise AppearanceConflict('Appearance settings changed while you were editing. Reload the editor and try again.')
        record_audit(cur, 'appearance.effect_saved', actor_email=actor, target_type='appearance', target_id=1,
                     changed_fields=('season',), revision=revision + 1, to_status=season)


def save_pyq_preview(value, actor, revision):
    _save_effect('pyq_preview_enabled', value, actor, revision)


def save_page_cards(value, actor, revision):
    _save_effect('page_cards_enabled', value, actor, revision)


def _save_effect(field, value, actor, revision):
    # The setting identifier comes from the fixed callers above.
    enabled, actor, revision = _effect_enabled(field, value), _editor_actor(actor), _revision(revision)
    with _transaction() as cur:
        cur.execute(f'''UPDATE site_appearance SET {field}=%s, updated_by=%s,
            updated_at=CURRENT_TIMESTAMP(6), revision=revision+1
            WHERE id=1 AND revision=%s''', (enabled, actor, revision))
        if cur.rowcount != 1:
            raise AppearanceConflict('Appearance settings changed while you were editing. Reload the editor and try again.')
        record_audit(cur, 'appearance.effect_saved', actor_email=actor, target_type='appearance', target_id=1,
                     changed_fields=(field,), revision=revision + 1, to_status='enabled' if enabled else 'disabled')
