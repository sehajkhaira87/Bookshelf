"""Filtered Bookshelf logs for authorized administrators."""

import csv
from datetime import date, datetime, time, timedelta, timezone
import io

from flask import Response, abort, current_app, render_template, request, url_for
from mysql.connector import Error as MySQLError

import audit_service
import bookshelf_logs
import log_presentation as wording
from contribution_categories import CATEGORY_LABELS
from role_access import ROLE_LABELS


TYPES = {'audit': 'Audit history', 'roles': 'Role history', 'operational': 'Operational'}
LEVELS = ('INFO', 'WARNING', 'ERROR', 'CRITICAL')
MAX_SEARCH_LENGTH = 200
MAX_EXPORT_ROWS = 5000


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


def _read_filters():
    """Return the form values to show again and to carry between pages."""
    kind = request.args.get('kind', '')
    kind = kind if kind in TYPES else 'audit'
    today = datetime.now(timezone.utc).date()
    filters = {'kind': kind, 'from': request.args.get('from', (today - timedelta(days=6)).isoformat()),
               'to': request.args.get('to', today.isoformat())}
    names = {'audit': ('event', 'q', 'actor', 'target_type', 'target'), 'roles': ('q', 'actor', 'target_type', 'target'),
             'operational': ('event', 'level', 'actor')}[kind]
    for name in names:
        value = request.args.get(name, '').strip()
        if value and (name != 'level' or value in LEVELS):
            filters[name] = value
    return filters


def _date_range(filters):
    start_day, end_day = _read_date(filters['from']), _read_date(filters['to'])
    if start_day > end_day:
        raise ValueError('The start date must be on or before the end date.')
    return datetime.combine(start_day, time.min), datetime.combine(end_day + timedelta(days=1), time.min)


def _audit_query(filters):
    """Translate the form values into audit query arguments, rejecting anything unexpected."""
    event, search = filters.get('event', ''), filters.get('q', '')
    query = {'actor_id': _optional_id(filters.get('actor')), 'target_id': _optional_id(filters.get('target')),
             'target_type': filters.get('target_type', ''), 'search': search}
    if len(search) > MAX_SEARCH_LENGTH or (query['target_type'] and query['target_type'] not in wording.TARGETS):
        raise ValueError('Invalid log filter.')
    if event == 'sensitive':
        query['events'] = wording.SENSITIVE_EVENTS
    elif event in wording.AREAS:
        query['prefixes'] = wording.AREAS[event][1]
    elif event:
        if len(event) > 80 or not audit_service.EVENT.fullmatch(event):
            raise ValueError('Invalid event name filter.')
        query['events'] = (event,)
    return query


def _operational_query(filters):
    event = filters.get('event', '')
    if event and event not in wording.OPERATIONAL_AREAS:
        raise ValueError('Invalid log filter.')
    return {'level': filters.get('level', ''), 'actor_id': _optional_id(filters.get('actor')),
            'prefixes': wording.OPERATIONAL_AREAS[event][1] if event else ()}


def _person(account, account_id):
    """Describe an account the way administrators recognise it, preferring a URN over an email address."""
    if not account:
        return {'id': account_id, 'name': 'Unknown account', 'reference': f'Account #{account_id}', 'known': False}
    if account.get('is_private'):
        return {'id': account_id, 'name': account['name'], 'reference': f'Account #{account_id}', 'known': False}
    email = account.get('email') or ''
    if email.strip().casefold() in current_app.config.get('ADMIN_EMAILS', ()):
        role = 'Administrator'
    else:
        role = ', '.join(ROLE_LABELS.get(role, role) for role in account.get('roles') or ()) or 'Student'
    search = account.get('urn') or account.get('crn') or email
    reference = (f"URN {account['urn']}" if account.get('urn') else f"CRN {account['crn']}" if account.get('crn') else email)
    return {'id': account_id, 'name': account.get('name') or email or 'Unnamed account', 'reference': reference,
            'search': search, 'role': role, 'known': True}


def _actor(row, people, kind):
    actor_id = row.get('actor_id')
    if type(actor_id) is int:
        person = _person(people.get(actor_id), actor_id)
        if (row.get('details') or {}).get('scope') == 'user_manager':
            person['role'] = 'Acting as student manager'
        return person
    if row.get('actor_email'):
        return {'name': row['actor_email'], 'reference': 'No matching account', 'known': False}
    if kind != 'operational':
        return {'name': 'Not recorded', 'reference': 'No signed-in account was linked to this action', 'known': False}
    if str(row.get('event')).startswith(('auth.', 'security.')):
        return {'name': 'Not signed in', 'known': False}
    return {'name': 'Visitor or system' if row.get('route') else 'System', 'known': False}


def _target(row, people, titles):
    kind, target_id = row.get('target_type'), row.get('target_id')
    if not kind:
        return None
    if kind == 'user' and type(target_id) is int:
        return {**_person(people.get(target_id), target_id), 'type': kind}
    details = row.get('details') or {}
    item = titles.get(kind, {}).get(target_id) or {}
    label = wording.TARGETS.get(kind, wording.words(kind))
    title = details.get('to_title') or item.get('title') or details.get('title')
    single = kind in ('announcement', 'appearance', 'department')
    target = {'type': kind, 'id': None if single else target_id, 'known': bool(title) and not single,
              'name': title or (label if single or not target_id else f'{label} #{target_id}'), 'reference': label}
    if kind == 'resource':
        category = item.get('category') or details.get('category')
        target['reference'] = CATEGORY_LABELS.get(category, label)
        if item.get('uploaded_by') == 'admin':
            target['owner'] = {'name': 'Administrator', 'known': False}
        elif item.get('owner_id'):
            target['owner'] = _person(people.get(item['owner_id']), item['owner_id'])
    elif kind == 'pyq' and item.get('year'):
        target['reference'] = f"{label} · {item['year']}"
    elif kind == 'pyq' and not item:
        target['reference'] = f'{label} · no longer in the library'
    elif single and not title:
        target['reference'] = ''
    return target


def _present(rows, kind, extra_ids=()):
    """Add names and plain wording to stored events with a few batched lookups."""
    titles, people = {}, {}
    try:
        with audit_service.shared_connection():
            titles = audit_service.item_titles(rows) if kind != 'operational' else {}
            ids = {row.get('actor_id') for row in rows if type(row.get('actor_id')) is int} | set(extra_ids)
            ids |= {row.get('target_id') for row in rows if row.get('target_type') == 'user'}
            ids |= {item.get('owner_id') for item in titles.get('resource', {}).values()}
            people = audit_service.accounts(ids)
    except (audit_service.AuditUnavailable, MySQLError):
        current_app.logger.warning('Could not look up names for the administrator logs')
    for row in rows:
        row.setdefault('details', {})
        row['label'], row['tone'] = wording.event_label(row)
        row['actor'] = _actor(row, people, kind)
        row['target'] = _target(row, people, titles)
        row['facts'] = wording.describe(row)
    return people


def _summary(totals, people):
    events = totals['events']
    return {
        'total': sum(events.values()),
        'sensitive': sum(events.get(event, 0) for event in wording.SENSITIVE_EVENTS),
        'areas': [(key, label, count) for key, (label, prefixes) in wording.AREAS.items()
                  if (count := sum(total for event, total in events.items() if event.startswith(prefixes)))],
        'people': len(totals['actors']),
        'actors': [(_person(people.get(actor_id), actor_id), count) for actor_id, count in totals['actors'][:3]],
    }


def _csv_cell(value):
    # Spreadsheets run cells that start with these characters as formulas.
    text = '' if value is None else str(value)
    return "'" + text if text.startswith(('=', '+', '-', '@', '\t', '\r')) else text


def register_routes(app, admin_required):
    @app.get('/admin/logs')
    @admin_required
    def admin_logs():
        filters = _read_filters()
        kind, before = filters['kind'], request.args.get('before', '')
        rows, next_cursor, totals, error, status = [], None, None, None, 200
        try:
            start, end = _date_range(filters)
            if kind == 'operational':
                rows, next_cursor = bookshelf_logs.list_events(
                    current_app.config['BOOKSHELF_LOG_DIR'], start, end, before=before, **_operational_query(filters))
            else:
                query = dict(_audit_query(filters), legacy_roles=kind == 'roles')
                with audit_service.shared_connection():
                    rows, next_cursor = audit_service.list_events(start, end, before=before, **query)
                    if not before:
                        totals = audit_service.summarize_events(start, end, **query)
        except ValueError:
            error = 'Check the date range and filters, or reset the page.'
            status = 400
        except (audit_service.AuditUnavailable, bookshelf_logs.LogUnavailable, MySQLError):
            current_app.logger.exception('Could not read the administrator logs')
            error = 'These logs are temporarily unavailable.'
            status = 503
            rows, next_cursor = [], None

        chosen = {name: int(filters[name]) for name in ('actor', 'target') if status == 200 and name in filters}
        lookups = {chosen['actor']} if 'actor' in chosen else set()
        if 'target' in chosen and filters.get('target_type') == 'user':
            lookups.add(chosen['target'])
        lookups |= {actor_id for actor_id, _ in totals['actors'][:3]} if totals else set()
        people = _present(rows, kind, lookups)

        # Name the person or item that a link on this page narrowed the list to.
        narrowed = []
        if 'actor' in chosen:
            narrowed.append(('Done by', _person(people.get(chosen['actor']), chosen['actor'])['name'], ('actor',)))
        if 'target' in chosen:
            match = next((row['target']['name'] for row in rows if row['target'] and row['target']['id'] == chosen['target']), None)
            if filters.get('target_type') == 'user':
                match = _person(people.get(chosen['target']), chosen['target'])['name']
            narrowed.append(('Affecting', match or f"#{chosen['target']}", ('target', 'target_type')))

        def page_url(**changes):
            values = {key: value for key, value in {**filters, **changes}.items() if value is not None}
            return url_for('admin_logs', **values)

        today = datetime.now(timezone.utc).date()
        ranges = [(label, (today - timedelta(days=days)).isoformat(), today.isoformat())
                  for label, days in (('Today', 0), ('7 days', 6), ('30 days', 29), ('90 days', 89))]
        return render_template(
            'admin-logs.html', types=TYPES, levels=LEVELS, kind=kind, filters=filters, rows=rows, error=error,
            page_url=page_url, ranges=ranges, narrowed=narrowed, max_export=MAX_EXPORT_ROWS,
            areas=wording.OPERATIONAL_AREAS if kind == 'operational' else wording.AREAS, event_names=wording.EVENTS,
            summary=_summary(totals, people) if totals else None,
            newest_url=page_url() if before else None,
            older_url=page_url(before=next_cursor) if next_cursor else None,
            export_url=url_for('admin_logs_export', **filters) if rows and kind != 'operational' else None), status

    @app.get('/admin/logs/export.csv')
    @admin_required
    def admin_logs_export():
        filters = _read_filters()
        if filters['kind'] == 'operational':
            abort(404)
        try:
            start, end = _date_range(filters)
            rows, more = audit_service.list_events(start, end, limit=MAX_EXPORT_ROWS,
                                                   legacy_roles=filters['kind'] == 'roles', **_audit_query(filters))
        except ValueError:
            abort(400, description='Check the date range and filters.')
        except (audit_service.AuditUnavailable, MySQLError):
            current_app.logger.exception('Could not export the administrator logs')
            abort(503, description='These logs are temporarily unavailable.')
        _present(rows, filters['kind'])
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(['Time (UTC)', 'Action', 'Done by', 'Done by: reference', 'Done by: role', 'Affected',
                         'Affected: reference', 'Uploaded by', 'Details', 'Event code', 'Affected: ID', 'Request ID'])
        for row in rows:
            actor, target = row['actor'], row['target'] or {}
            writer.writerow(map(_csv_cell, (
                row['timestamp'][:19].replace('T', ' '), row['label'], actor['name'], actor.get('reference'),
                actor.get('role'), target.get('name'), target.get('reference'), (target.get('owner') or {}).get('name'),
                '; '.join(f'{label}: {text}' for label, text in row['facts']), row['event'], target.get('id'),
                row.get('request_id'))))
        if more:
            writer.writerow([f'Only the newest {MAX_EXPORT_ROWS} entries are included. Choose a shorter date range for the rest.'])
        bookshelf_logs.log_event('audit.exported')
        name = f"bookshelf-{filters['kind']}-{filters['from']}-to-{filters['to']}.csv"
        # The byte order mark lets Excel read names in any script.
        return Response('\ufeff' + output.getvalue(), mimetype='text/csv',
                        headers={'Content-Disposition': f'attachment; filename="{name}"'})
