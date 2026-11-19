"""Private contribution history and moderation of removal requests."""

from mysql.connector import Error

from audit_service import record_audit
from communications_service import (
    CONTRIBUTION_ON_HOLD_DESCRIPTION,
    CONTRIBUTION_ON_HOLD_TITLE,
    add_contribution_notice,
)
from mysql_db import get_connection, transaction
from storage_agent import delete_file


PAGE_SIZE = 25
MAX_REASON_LENGTH = 1000
REMOVAL_REASONS = {
    'wrong-file': 'I uploaded the wrong file',
    'duplicate': 'This is a duplicate upload',
    'new-version': 'I have a newer version',
    'outdated': 'The material is incorrect or outdated',
    'personal-info': 'The file contains personal information',
    'other': 'Other',
}
MAX_REASON_DETAILS_LENGTH = MAX_REASON_LENGTH - max(map(len, REMOVAL_REASONS.values())) - 1
PENDING_REMOVAL = ('removed_at IS NULL AND removal_requested_at IS NOT NULL '
                   'AND removal_declined_at IS NULL')


class ContributionUnavailable(RuntimeError):
    """The database or file storage could not complete the operation."""


def _query(sql, params, *, rows=False, audit_event=None, actor_email=None, target_id=None, **details):
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    try:
        with transaction(connection) as cursor:
            cursor.execute(sql, params)
            if rows:
                return cursor.fetchall()
            changed = cursor.rowcount == 1
            if changed and audit_event:
                record_audit(cursor, audit_event, actor_email=actor_email, target_type='resource',
                             target_id=target_id, **details)
            return changed
    except Error as error:
        raise ContributionUnavailable('The contribution database could not complete the operation.') from error
    finally:
        connection.close()


def list_contributions(email, page):
    rows = _query('''
        WITH history AS (
            SELECT id, title, category, branch, semester, subject_name, status, created_at,
                   removed_at, removal_requested_at, removal_reason, removal_declined_at
            FROM resources
            WHERE LOWER(TRIM(uploaded_by)) = %s
        )
        SELECT totals.total, entries.*
        FROM (SELECT COUNT(*) AS total FROM history) totals
        LEFT JOIN (
            SELECT * FROM history
            ORDER BY created_at IS NULL, created_at, id
            LIMIT %s OFFSET %s
        ) entries ON TRUE
        ORDER BY entries.created_at IS NULL, entries.created_at, entries.id
    ''', (email, PAGE_SIZE, (page - 1) * PAGE_SIZE), rows=True)
    # The count row is retained even when there are no entries on this page.
    return [row for row in rows if row['id'] is not None], rows[0]['total']


def request_removal(resource_id, email, reason, *, reason_option=None):
    reason = reason.strip()
    if reason_option is not None:
        label = REMOVAL_REASONS.get(reason_option)
        if label is None:
            raise ValueError('Choose a reason for removal.')
        if reason_option == 'other' and not reason:
            raise ValueError('Explain why you want this contribution removed.')
        if len(reason) > MAX_REASON_DETAILS_LENGTH or '\x00' in reason:
            raise ValueError(f'Keep the details within {MAX_REASON_DETAILS_LENGTH} characters.')
        reason = f'{label}\n{reason}' if reason else label
    if not 1 <= len(reason) <= MAX_REASON_LENGTH or '\x00' in reason:
        raise ValueError('Enter a reason of up to 1,000 characters.')
    # An atomic write checks ownership and prevents a duplicate pending request.
    return _query('''
        UPDATE resources
        SET removal_requested_at = CURRENT_TIMESTAMP(6), removal_reason = %s,
            removal_declined_at = NULL
        WHERE id = %s AND LOWER(TRIM(uploaded_by)) = %s AND removed_at IS NULL
          AND (removal_requested_at IS NULL OR removal_declined_at IS NOT NULL)
    ''', (reason, resource_id, email), audit_event='resource.removal_requested',
        actor_email=email, target_id=resource_id)


def list_removal_requests(page):
    rows = _query(f'''
        SELECT id, title, category, status, uploaded_by, removal_requested_at, removal_reason
        FROM resources WHERE {PENDING_REMOVAL}
        ORDER BY removal_requested_at ASC, id ASC
        LIMIT %s OFFSET %s
    ''', (PAGE_SIZE + 1, (page - 1) * PAGE_SIZE), rows=True)
    return rows[:PAGE_SIZE], len(rows) > PAGE_SIZE


def decline_removal(resource_id, requested_at, *, actor_email=None):
    return _query(f'''
        UPDATE resources SET removal_declined_at = CURRENT_TIMESTAMP(6)
        WHERE id = %s AND {PENDING_REMOVAL} AND removal_requested_at = %s
    ''', (resource_id, requested_at), audit_event='resource.removal_decided',
        actor_email=actor_email, target_id=resource_id, decision='decline')


def _notice(cursor, resource, status, actor_email, reason=''):
    title = str(resource['title'] or 'Untitled contribution').replace('\x00', '')
    if status == 'removed':
        subject = 'Contribution removed'
        description = 'was removed from Bookshelf.'
    elif status == 'verified':
        subject = 'Contribution is live'
        description = 'is now live in the resource library.'
    else:
        subject = CONTRIBUTION_ON_HOLD_TITLE
        description = CONTRIBUTION_ON_HOLD_DESCRIPTION
    body = f'Your contribution “{title}” {description}'
    if reason:
        body += f'\n\nReason: {reason}'
    add_contribution_notice(cursor, resource['uploaded_by'], subject, body, actor_email)


def set_resource_status(resource_id, new_status, *, actor_email=None, reason=''):
    if new_status not in (None, 'verified', 'unverified'):
        raise ValueError('Choose Verified or Unverified.')
    reason = str(reason or '').strip()
    if len(reason) > MAX_REASON_LENGTH or '\x00' in reason:
        raise ValueError('Keep the reason within 1,000 characters.')
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    try:
        with transaction(connection) as cursor:
            cursor.execute('''SELECT title, uploaded_by, category, status FROM resources
                WHERE id = %s AND removed_at IS NULL FOR UPDATE''', (resource_id,))
            resource = cursor.fetchone()
            if resource is None:
                return False
            if new_status is None:
                new_status = 'unverified' if resource['status'] == 'verified' else 'verified'
            if resource['status'] == new_status:
                return True
            cursor.execute('UPDATE resources SET status = %s WHERE id = %s', (new_status, resource_id))
            record_audit(cursor, 'resource.verification_changed', actor_email=actor_email, target_type='resource',
                         target_id=resource_id, from_status=resource['status'], to_status=new_status,
                         category=resource['category'])
            _notice(cursor, resource, new_status, actor_email, reason if new_status == 'unverified' else '')
            return True
    except Error as error:
        raise ContributionUnavailable('The contribution database could not update the status.') from error
    finally:
        connection.close()


def remove_resource(resource_id, *, requested_at=None, actor_email=None):
    """Remove the file and retain the last verification state in history."""
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    clause = 'removed_at IS NULL'
    params = (resource_id,)
    if requested_at is not None:
        clause = PENDING_REMOVAL + ' AND removal_requested_at = %s'
        params += (requested_at,)
    try:
        with transaction(connection) as cursor:
            # Serialize deletion with decisions and verification for this row.
            cursor.execute(f'''SELECT blob_url, title, uploaded_by, category, status FROM resources
                WHERE id = %s AND {clause} FOR UPDATE''', params)
            resource = cursor.fetchone()
            if resource is None:
                return False
            cursor.execute('UPDATE resources SET removed_at = CURRENT_TIMESTAMP(6) WHERE id = %s',
                           (resource_id,))
            record_audit(cursor, 'resource.removed', actor_email=actor_email, target_type='resource',
                         target_id=resource_id, from_status=resource['status'], to_status='removed',
                         category=resource['category'], decision='approve' if requested_at is not None else None)
            _notice(cursor, resource, 'removed', actor_email)
            try:
                deleted = delete_file(resource['blob_url'])
            except Exception as error:
                raise ContributionUnavailable('The contribution file could not be removed.') from error
            if not deleted:
                raise ContributionUnavailable('The contribution file could not be removed.')
            return True
    except Error as error:
        raise ContributionUnavailable('The contribution database could not complete the removal.') from error
    finally:
        connection.close()
