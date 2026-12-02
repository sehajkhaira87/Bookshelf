"""Contribution review for administrators and delegated user managers."""

from flask import abort, flash, redirect, render_template, request, url_for

import contribution_categories
import contribution_service
from role_access import current_actor_email, current_roles, is_administrator, role_required


def register_routes(app, admin_required, csrf_protected, contribution_page, serve_review_file):
    def manager_scope():
        return app.config['ADMIN_EMAILS'], current_actor_email()

    def approvals(moderation_scope=None):
        page = contribution_page()
        error = None
        try:
            pending, more = contribution_service.list_pending_approvals(page, moderation_scope=moderation_scope)
        except contribution_service.ContributionUnavailable:
            app.logger.exception('Could not load contribution approvals')
            pending, more = [], False
            error = 'Contribution approvals are temporarily unavailable.'
        return render_template(
            'contribution-approvals.html', manager_view=moderation_scope is not None,
            pending=pending, page=page, more=more, error=error,
            category_labels=contribution_categories.CATEGORY_LABELS,
        ), 503 if error else 200

    def decide(resource_id, moderation_scope=None):
        page = contribution_page()
        decision = request.form.get('decision')
        if decision not in ('approve', 'reject'):
            abort(400, 'Choose whether to approve or reject this contribution.')
        try:
            changed = contribution_service.decide_approval(
                resource_id, decision, actor_email=current_actor_email(),
                reason=request.form.get('reason'), moderation_scope=moderation_scope,
            )
        except ValueError as error:
            flash(str(error), 'error')
        except contribution_service.ContributionUnavailable:
            app.logger.exception('Could not review contribution %s', resource_id)
            flash('The review decision could not be saved. Please try again.', 'error')
        else:
            message = 'Contribution approved and published.' if decision == 'approve' else 'Contribution rejected.'
            flash(message if changed else 'This contribution is no longer available for review.',
                  'success' if changed else 'error')
        endpoint = 'admin_contribution_approvals' if moderation_scope is None else 'user_manager_contribution_approvals'
        return redirect(url_for(endpoint, page=page))

    @app.get('/admin/contributions/approvals')
    @admin_required
    def admin_contribution_approvals():
        return approvals()

    @app.post('/admin/contributions/<int:resource_id>/approval-decision')
    @admin_required
    @csrf_protected
    def admin_contribution_approval_decision(resource_id):
        return decide(resource_id)

    @app.get('/dashboard/users/contribution-approvals')
    @role_required('user_manager', allow_admin=False)
    def user_manager_contribution_approvals():
        return approvals(manager_scope())

    @app.post('/dashboard/users/contributions/<int:resource_id>/approval-decision')
    @role_required('user_manager', allow_admin=False)
    @csrf_protected
    def user_manager_contribution_approval_decision(resource_id):
        return decide(resource_id, manager_scope())

    @app.get('/contributions/<int:resource_id>/review-file')
    def contribution_review_file(resource_id):
        scope = None
        if not is_administrator():
            if 'user_manager' not in current_roles():
                abort(404)
            scope = manager_scope()
        try:
            resource = contribution_service.get_review_resource(
                resource_id, moderation_scope=scope, statuses=('pending', 'verified', 'unverified'),
            )
        except contribution_service.ContributionUnavailable:
            app.logger.exception('Could not load contribution %s for preview', resource_id)
            abort(503, 'This file is temporarily unavailable. Please try again.')
        if not resource:
            abort(404)
        return serve_review_file(resource)
