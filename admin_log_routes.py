"""Filtered Bookshelf logs for authorized administrators."""

from datetime import date, datetime, time, timedelta, timezone

from flask import current_app, render_template, request, url_for
from mysql.connector import Error as MySQLError

import audit_service
import bookshelf_logs


TYPES = {'operational': 'Operational', 'audit': 'Audit history', 'roles': 'Role history'}
LEVELS = ('INFO', 'WARNING', 'ERROR', 'CRITICAL')


def _read_date(value):
    day = date.fromisoformat(value)
    if value != day.isoformat() or not 1000 <= day.year < 9999:
        raise ValueError('Use a date in YYYY-MM-DD format.')
    return day


def _optional_id(value):
    if not value:
        return None
    if not value.isascii() or not value.isdecimal() or len(value) > 19 or not 0 < int(value) <= 9223372036854775807:
        raise ValueError('Invalid ID filter.')
    return int(value)


def register_routes(app, admin_required):
    @app.get('/admin/logs')
    @admin_required
    def admin_logs():
        kind = request.args.get('kind', '')
        kind = kind if kind in TYPES else 'audit'
        level = request.args.get('level', '') if kind == 'operational' else ''
        level = level if level in LEVELS else ''
        today = datetime.now(timezone.utc).date()
        start_text = request.args.get('from', (today - timedelta(days=6)).isoformat())
        end_text = request.args.get('to', today.isoformat())
        before = request.args.get('before', '')
        event = request.args.get('event', '') if kind == 'audit' else ''
        actor = request.args.get('actor', '') if kind != 'operational' else ''
        target = request.args.get('target', '') if kind != 'operational' else ''
        rows, next_cursor, error = [], None, None
        status = 200
        try:
            start_day, end_day = _read_date(start_text), _read_date(end_text)
            if start_day > end_day:
                raise ValueError('The start date must be on or before the end date.')
            start = datetime.combine(start_day, time.min)
            end = datetime.combine(end_day + timedelta(days=1), time.min)
            if kind == 'operational':
                rows, next_cursor = bookshelf_logs.list_events(
                    current_app.config['BOOKSHELF_LOG_DIR'], start, end, before=before, level=level,
                )
            else:
                if event and (len(event) > 80 or not audit_service.EVENT.fullmatch(event)):
                    raise ValueError('Invalid event name filter.')
                rows, next_cursor = audit_service.list_events(start, end, before=before, legacy_roles=kind == 'roles',
                                                             event=event, actor_id=_optional_id(actor), target_id=_optional_id(target))
        except ValueError:
            error = 'Check the date range and filters, or reset the page.'
            status = 400
        except (audit_service.AuditUnavailable, bookshelf_logs.LogUnavailable, MySQLError):
            current_app.logger.exception('Could not read the administrator logs')
            error = 'These logs are temporarily unavailable.'
            status = 503

        try:
            urns = audit_service.actor_urns(row.get('actor_id') for row in rows)
        except MySQLError:
            current_app.logger.warning('Could not look up URNs for the administrator logs')
            urns = {}

        filters = {'kind': kind, 'from': start_text, 'to': end_text}
        filters.update((key, value) for key, value in {'level': level, 'event': event, 'actor': actor, 'target': target}.items() if value)
        newest_url = url_for('admin_logs', **filters) if before else None
        older_url = url_for('admin_logs', before=next_cursor, **filters) if next_cursor else None
        return render_template('admin-logs.html', types=TYPES, levels=LEVELS, kind=kind, level=level,
                               start_date=start_text, end_date=end_text, rows=rows, actor_urns=urns, error=error,
                               event_filter=event, actor_filter=actor, target_filter=target,
                               newest_url=newest_url, older_url=older_url), status
