"""Plain-language wording for Bookshelf audit and operational events."""

from contribution_categories import CATEGORY_LABELS
from role_access import ROLE_LABELS


# Tones: danger removes something, caution restricts it, good grants or restores it.
EVENTS = {
    'user.banned': ('Account banned', 'danger'),
    'user.restored': ('Ban lifted', 'good'),
    'user.warning_issued': ('Warning sent', 'caution'),
    'user.warning_deleted': ('Warning removed', ''),
    'user.badge_changed': ('Contributor badge changed', ''),
    'user.points_changed': ('Contribution points changed', ''),
    'user.roles_changed': ('Staff roles changed', 'caution'),
    'resource.uploaded': ('File uploaded', 'good'),
    'resource.approval_decided': ('Contribution reviewed', ''),
    'resource.verification_changed': ('Contribution status changed', ''),
    'resource.removal_requested': ('Removal requested', ''),
    'resource.removal_decided': ('Removal request declined', ''),
    'resource.removed': ('Contribution removed', 'danger'),
    'resource.pinned': ('Note pinned', ''),
    'resource.unpinned': ('Note unpinned', ''),
    'resource.upload_policy_changed': ('Student uploads changed', ''),
    'pyq.uploaded': ('Exam paper uploaded', 'good'),
    'pyq.renamed': ('Exam paper renamed', ''),
    'pyq.deleted': ('Exam paper deleted', 'danger'),
    'announcement.saved': ('Announcement published', 'good'),
    'announcement.removed': ('Announcement removed', 'danger'),
    'notification.sent': ('Notification sent', 'good'),
    'appearance.saved': ('Dashboard appearance saved', ''),
    'appearance.effect_saved': ('Website effect changed', ''),
    'department.added': ('Department added', 'good'),
    'user.reward_given': ('Banner or badge given', 'good'),
    'user.reward_removed': ('Banner or badge taken away', 'caution'),
    'reward.added': ('Banner or badge uploaded', 'good'),
    'reward.changed': ('Banner or badge edited', ''),
    'reward.removed': ('Uploaded item removed', 'danger'),
    'reward.restored': ('Uploaded item brought back', 'good'),
    'gift.created': ('Gift link made', 'good'),
    'gift.changed': ('Gift link edited', ''),
    'gift.paused': ('Gift link paused', 'caution'),
    'gift.resumed': ('Gift link resumed', 'good'),
    'gift.ended': ('Gift link ended', ''),
    'gift.deleted': ('Gift link deleted', 'danger'),
}
OPERATIONAL_EVENTS = {
    'auth.login_succeeded': 'Signed in',
    'auth.login_failed': 'Sign-in failed',
    'auth.login_unavailable': 'Sign-in unavailable',
    'auth.signed_out': 'Signed out',
    'auth.password_changed': 'Password changed',
    'auth.password_change_failed': 'Password change failed',
    'security.access_denied': 'Access denied',
    'security.csrf_rejected': 'Expired or invalid form rejected',
    'audit.exported': 'Audit log downloaded',
    'service.started': 'Bookshelf started',
    'http.traffic': 'Traffic summary',
    'http.request': 'Page request',
}
# Outcomes that say more than the general event name.
DECISIONS = {
    ('resource.approval_decided', 'approve'): ('Contribution approved', 'good'),
    ('resource.approval_decided', 'reject'): ('Contribution declined', 'caution'),
}
STATUSES = {
    ('resource.uploaded', 'pending'): ('Contribution submitted', ''),
    ('resource.verification_changed', 'unverified'): ('Contribution placed on hold', 'caution'),
    ('resource.verification_changed', 'verified'): ('Contribution restored', 'good'),
    ('resource.upload_policy_changed', 'open'): ('Student uploads opened', 'good'),
    ('resource.upload_policy_changed', 'paused'): ('Student uploads paused', 'caution'),
}
AREAS = {
    'users': ('Students & staff', ('user.',)),
    'contributions': ('Contributions', ('resource.',)),
    'papers': ('Exam papers', ('pyq.',)),
    'notices': ('Notices', ('announcement.', 'notification.')),
    'site': ('Site settings', ('appearance.', 'department.')),
    'rewards': ('Banners & badges', ('reward.', 'gift.', 'user.reward_')),
}
# Access, score and deletion changes that an administrator may need to answer for.
SENSITIVE_EVENTS = ('user.banned', 'user.restored', 'user.roles_changed', 'user.points_changed',
                    'user.warning_deleted', 'resource.removed', 'pyq.deleted')
OPERATIONAL_AREAS = {
    'signin': ('Sign-ins', ('auth.',)),
    'security': ('Blocked access', ('security.',)),
    'requests': ('Slow, failed and sampled requests', ('http.request',)),
    'traffic': ('Traffic summaries', ('http.traffic',)),
}
STATUS_LABELS = {'pending': 'Waiting for approval', 'verified': 'Live', 'unverified': 'On hold',
                 'rejected': 'Declined', 'removed': 'Removed'}
BADGES = {'none': 'No badge', 'trusted': 'Trusted', 'best_contributor': 'Best Contributor'}
TARGETS = {'user': 'Account', 'resource': 'Resource', 'pyq': 'Exam paper', 'notification': 'Notification',
           'announcement': 'Official announcement', 'appearance': 'Student dashboard', 'department': 'Department',
           'reward': 'Banner or badge', 'gift': 'Gift link'}
# The event name, the affected item or the technical details already show these.
SHOWN_ELSEWHERE = frozenset({'title', 'decision', 'revision', 'warning_id', 'scope', 'category', 'from_roles'})


def words(value):
    return str(value).replace('_', ' ').replace('.', ' ').strip().capitalize()


def event_label(row):
    event, details = row.get('event') or '', row.get('details') or {}
    label = (DECISIONS.get((event, details.get('decision')))
             or STATUSES.get((event, details.get('to_status'))) or EVENTS.get(event))
    if event == 'resource.removed' and details.get('scope') == 'contributor':
        label = ('Pending contribution withdrawn', '')
    if event == 'http.request' and row.get('outcome') in ('failed', 'slow'):
        return words(row['outcome']) + ' request', ''
    return label or (OPERATIONAL_EVENTS.get(event) or words(event), '')


def _roles(values):
    return ', '.join(ROLE_LABELS.get(role, words(role)) for role in values) or 'None'


def describe(row):
    """Return the useful facts about one audit event as (label, text) pairs."""
    details = row.get('details') or {}
    event = row.get('event')
    facts, used = [], set(SHOWN_ELSEWHERE)

    before = details.get('previous_roles', details.get('from_roles'))
    after = details.get('new_roles', details.get('to_roles'))
    if before is not None and after is not None:
        added, removed = [r for r in after if r not in before], [r for r in before if r not in after]
        facts += [('Added', _roles(added))] if added else []
        facts += [('Removed', _roles(removed))] if removed else []
        facts.append(('Roles now', _roles(after)))
        used |= {'previous_roles', 'new_roles', 'to_roles'}
    if 'from_points' in details and 'to_points' in details:
        change = details['to_points'] - details['from_points']
        facts.append(('Points', f"{details['from_points']} → {details['to_points']} ({change:+d})"))
        used |= {'from_points', 'to_points'}
    if 'from_title' in details and 'to_title' in details:
        facts.append(('Renamed', f"{details['from_title']} → {details['to_title']}"))
        used |= {'from_title', 'to_title'}
    if event == 'resource.upload_policy_changed':
        facts.append(('Category', CATEGORY_LABELS.get(details.get('category'), words(details.get('category', '')))))
        used.add('to_status')
    if 'from_status' in details and 'to_status' in details:
        old, new = (STATUS_LABELS.get(details[key], words(details[key])) for key in ('from_status', 'to_status'))
        facts.append(('Status', f'{old} → {new}'))
        used |= {'from_status', 'to_status'}
    if event == 'resource.removed' and details.get('decision') == 'approve':
        facts.append(('Reason', 'The contributor asked for it to be removed'))
    if details.get('notification') == 'suppressed' and details.get('scope') != 'contributor':
        facts.append(('Contributor', 'Not notified'))
    if event in ('user.reward_given', 'user.reward_removed') and details.get('title'):
        facts.append(('Item', details['title']))
    if event in ('user.reward_given', 'user.reward_removed') and details.get('notification'):
        facts.append(('Student', 'Notified' if details['notification'] == 'sent' else 'Not notified'))
    used.add('notification')
    if event == 'notification.sent':
        count = details.get('recipient_count')
        audience = 'All students' if details.get('scope') == 'all' else 'Selected students'
        facts.append(('Sent to', audience + (f' ({count})' if count is not None else '')))
        used.add('recipient_count')
    if event == 'appearance.saved':
        # Saving the form records every setting, whether or not it changed.
        used.add('changed_fields')
    for key, value in details.items():
        if key in used:
            continue
        if key == 'badge':
            text = BADGES.get(value, words(value))
        elif key == 'to_status':
            text = STATUS_LABELS.get(value, words(value))
        elif isinstance(value, list):
            text = ', '.join(map(words, value)) or 'None'
        else:
            text = words(value)
        facts.append(({'to_status': 'Status', 'changed_fields': 'Setting'}.get(key, words(key)), text))
    return facts
