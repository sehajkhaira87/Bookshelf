"""Private contribution history, approval, and removal."""

from contextlib import ExitStack

from mysql.connector import Error

from audit_service import record_audit
from communications_service import (
    CONTRIBUTION_ON_HOLD_DESCRIPTION,
    CONTRIBUTION_ON_HOLD_TITLE,
    add_contribution_notice,
)
from db_agent import LIBRARY_RESOURCES
from mysql_db import get_connection, in_clause, transaction
from storage_agent import remove_file
from user_manager_service import RESOURCE_CATEGORIES, student_scope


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
PENDING_REMOVAL = ("status IN ('verified', 'unverified') AND removed_at IS NULL "
                   "AND removal_requested_at IS NOT NULL AND removal_declined_at IS NULL")
REVIEW_FIELDS = ('r.id, r.title, r.category, r.branch, r.semester, r.subject_name, '
                 'r.blob_url, r.file_name, r.file_size, r.uploaded_by, r.status, r.created_at')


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
                   verification_reason, removed_at, removal_requested_at, removal_reason, removal_declined_at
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


def _review_scope(statuses, moderation_scope, *, lock_owner=False):
    placeholders, params = in_clause(statuses)
    clause = f'r.removed_at IS NULL AND r.status IN ({placeholders})'
    if moderation_scope is not None:
        student_clause, student_params = student_scope(*moderation_scope)
        categories, category_params = in_clause(RESOURCE_CATEGORIES)
        owner_lock = ' FOR SHARE' if lock_owner else ''
        clause += f''' AND r.category IN ({categories}) AND EXISTS (
            SELECT 1 FROM users u
            WHERE u.email = LOWER(TRIM(r.uploaded_by)) AND {student_clause}{owner_lock}
        )'''
        params = (*params, *category_params, *student_params)
    return clause, params


def list_pending_approvals(page, *, moderation_scope=None):
    clause, params = _review_scope(('pending',), moderation_scope)
    rows = _query(f'''
        SELECT {REVIEW_FIELDS} FROM resources r WHERE {clause}
        ORDER BY r.created_at ASC, r.id ASC
        LIMIT %s OFFSET %s
    ''', (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE), rows=True)
    return rows[:PAGE_SIZE], len(rows) > PAGE_SIZE


def get_review_resource(resource_id, *, moderation_scope=None, statuses=('pending',)):
    clause, params = _review_scope(statuses, moderation_scope)
    rows = _query(f'SELECT {REVIEW_FIELDS} FROM resources r WHERE r.id = %s AND {clause}',
                  (resource_id, *params), rows=True)
    return rows[0] if rows else None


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
          AND status IN ('verified', 'unverified')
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
    elif status == 'rejected':
        subject = 'Contribution declined'
        description = 'was declined during review.'
    else:
        subject = CONTRIBUTION_ON_HOLD_TITLE
        description = CONTRIBUTION_ON_HOLD_DESCRIPTION
    body = f'Your contribution “{title}” {description}'
    if reason:
        label = 'Message' if status == 'verified' else 'Reason'
        body += f'\n\n{label}: {reason}'
    add_contribution_notice(cursor, resource['uploaded_by'], subject, body, actor_email)


def _moderation_reason(reason):
    reason = str(reason or '').strip()
    if len(reason) > MAX_REASON_LENGTH or '\x00' in reason:
        raise ValueError('Keep the reason within 1,000 characters.')
    return reason


def decide_approval(resource_id, decision, *, actor_email, reason='', moderation_scope=None):
    statuses = {'approve': 'verified', 'reject': 'rejected'}
    if decision not in statuses:
        raise ValueError('Choose Approve or Decline.')
    new_status = statuses[decision]
    reason = _moderation_reason(reason)
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    clause, params = _review_scope(('pending',), moderation_scope, lock_owner=True)
    try:
        with transaction(connection) as cursor:
            cursor.execute(f'''SELECT r.title, r.uploaded_by, r.category FROM resources r
                WHERE r.id = %s AND {clause} FOR UPDATE''', (resource_id, *params))
            resource = cursor.fetchone()
            if resource is None:
                return False
            cursor.execute('UPDATE resources SET status = %s, verification_reason = %s WHERE id = %s',
                           (new_status, reason if decision == 'reject' and reason else None, resource_id))
            record_audit(cursor, 'resource.approval_decided', actor_email=actor_email, target_type='resource',
                         target_id=resource_id, from_status='pending', to_status=new_status,
                         scope='user_manager' if moderation_scope is not None else 'admin',
                         category=resource['category'], decision=decision)
            _notice(cursor, resource, new_status, actor_email, reason)
            return True
    except Error as error:
        raise ContributionUnavailable('The contribution database could not save the decision.') from error
    finally:
        connection.close()


def set_resource_status(resource_id, new_status, *, actor_email=None, reason='', moderation_scope=None):
    if new_status not in (None, 'verified', 'unverified'):
        raise ValueError('Choose Verified or Unverified.')
    reason = _moderation_reason(reason)
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    try:
        with transaction(connection) as cursor:
            cursor.execute(f'''SELECT title, uploaded_by, category, status FROM resources
                WHERE id = %s AND {LIBRARY_RESOURCES} FOR UPDATE''', (resource_id,))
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
                         scope=moderation_scope, category=resource['category'])
            _notice(cursor, resource, new_status, actor_email, reason if new_status == 'unverified' else '')
            return True
    except Error as error:
        raise ContributionUnavailable('The contribution database could not update the status.') from error
    finally:
        connection.close()


def remove_resource(resource_id, *, requested_at=None, actor_email=None, reason='', moderation_scope=None,
                    silent=False):
    """Remove the file and retain the last verification state in history."""
    reason = _moderation_reason(reason)
    clause = LIBRARY_RESOURCES if requested_at is None else PENDING_REMOVAL + ' AND removal_requested_at = %s'
    params = () if requested_at is None else (requested_at,)
    return _remove_resource(resource_id, clause, params, actor_email=actor_email, reason=reason,
                            moderation_scope=moderation_scope, silent=silent,
                            decision='approve' if requested_at is not None else None)


def delete_pending_contribution(resource_id, email):
    """Delete only this contributor's submission while it is waiting for review."""
    return _remove_resource(
        resource_id, "removed_at IS NULL AND status = 'pending' AND LOWER(TRIM(uploaded_by)) = %s",
        (email,), actor_email=email, moderation_scope='contributor', silent=True)


def _remove_resource(resource_id, clause, params, *, actor_email, reason='', moderation_scope=None,
                     silent=False, decision=None):
    connection = get_connection()
    if connection is None:
        raise ContributionUnavailable('The contribution database is unavailable.')
    try:
        # Keep the file staged until the database commit has completed.
        with ExitStack() as staged, transaction(connection) as cursor:
            # Serialize deletion with decisions and verification for this row.
            cursor.execute(f'''SELECT blob_url, title, uploaded_by, category, status FROM resources
                WHERE id = %s AND {clause} FOR UPDATE''', (resource_id, *params))
            resource = cursor.fetchone()
            if resource is None:
                return False
            cursor.execute('UPDATE resources SET removed_at = CURRENT_TIMESTAMP(6) WHERE id = %s',
                           (resource_id,))
            record_audit(cursor, 'resource.removed', actor_email=actor_email, target_type='resource',
                         target_id=resource_id, from_status=resource['status'], to_status='removed',
                         notification='suppressed' if silent else None,
                         scope=moderation_scope, category=resource['category'], decision=decision)
            if not silent:
                _notice(cursor, resource, 'removed', actor_email, reason)
            staged.enter_context(remove_file(resource['blob_url']))
            return True
    except OSError as error:
        raise ContributionUnavailable('The contribution file could not be removed.') from error
    except Error as error:
        raise ContributionUnavailable('The contribution database could not complete the removal.') from error
    finally:
        connection.close()
