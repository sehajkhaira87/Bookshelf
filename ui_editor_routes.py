"""Appearance tools for administrators and delegated UI editors."""
from hashlib import sha256
from io import BytesIO

from flask import abort, flash, make_response, redirect, render_template, request, send_file, url_for

from role_access import current_actor_email, is_administrator, role_required
import ui_settings_service as service
import department_service


def register_routes(app, admin_required, csrf_protected):
    def editor_url(**kwargs):
        endpoint = 'admin_ui_editor_dashboard' if is_administrator() else 'ui_editor_dashboard'
        return url_for(endpoint, **kwargs)

    def editor_page(error=None, status=200, preserve_draft=False, department_draft=None):
        unavailable = False
        try:
            settings = service.get_settings()
        except Exception:
            app.logger.exception('Could not load appearance settings')
            settings = dict(service.DEFAULT_SETTINGS)
            error, status, unavailable = 'Appearance settings are temporarily unavailable. Please try again.', 503, True
        snowfall_enabled = settings['snowfall_enabled']
        submitted_snowfall = request.form.get('snowfall_enabled') if preserve_draft else None
        if submitted_snowfall in ('on', 'off'):
            snowfall_enabled = submitted_snowfall == 'on'
        departments_unavailable = False
        try:
            departments = app.config.get('DEPARTMENT_LOADER', department_service.list_departments)()
        except department_service.DepartmentUnavailable:
            app.logger.exception('Could not load departments for UI editor')
            departments, departments_unavailable = [], True
        response = make_response(render_template('ui-editor.html', snowfall_enabled=snowfall_enabled,
            draft_revision=request.form.get('revision', settings['revision']) if preserve_draft else settings['revision'],
            error=error, unavailable=unavailable,
            departments=departments, department_icons=department_service.ICONS,
            departments_unavailable=departments_unavailable, department_draft=department_draft or {},
            admin_editor=is_administrator()), status)
        response.headers['Cache-Control'] = 'no-store'
        return response

    def ui_editor_dashboard():
        return editor_page()

    def ui_editor_save():
        try:
            service.save_snowfall(request.form.get('snowfall_enabled'), current_actor_email(), request.form.get('revision'))
        except service.AppearanceConflict as exc:
            return editor_page(str(exc), 409, preserve_draft=True)
        except ValueError as exc:
            return editor_page(str(exc), 400, preserve_draft=True)
        except Exception:
            app.logger.exception('Could not save website snowfall')
            return editor_page('The snowfall setting could not be saved. Please try again.', 503, preserve_draft=True)
        flash('Website snowfall setting saved.', 'success')
        return redirect(editor_url())

    def ui_editor_add_department():
        try:
            icon_file = request.files.get('icon_file')
            if icon_file and icon_file.filename:
                item = department_service.add_department(request.form, current_actor_email(), icon_file=icon_file)
            else:
                item = department_service.add_department(request.form, current_actor_email())
        except ValueError as exc:
            return editor_page(str(exc), 400, department_draft=request.form)
        except department_service.DepartmentUnavailable:
            app.logger.exception('Could not add department')
            return editor_page('The department could not be saved. Please try again.', 503,
                               department_draft=request.form)
        flash(f"{item['name']} ({item['code']}) added to the website.", 'success')
        return redirect(editor_url(_anchor='departmentsHeading'))

    staff_required = role_required('ui_editor', allow_admin=False)
    for suffix, method, view in (
        ('', 'GET', ui_editor_dashboard),
        ('/save', 'POST', ui_editor_save),
        ('/departments', 'POST', ui_editor_add_department),
    ):
        protected_view = csrf_protected(view) if method == 'POST' else view
        app.add_url_rule('/dashboard/appearance' + suffix, view.__name__,
                         staff_required(protected_view), methods=[method])
        app.add_url_rule('/admin/appearance' + suffix, 'admin_' + view.__name__,
                         admin_required(protected_view), methods=[method])

    @app.get('/departments/<code>/icon.png')
    def department_icon(code):
        try:
            icon = department_service.get_department_icon(code)
        except department_service.DepartmentUnavailable:
            app.logger.exception('Could not load department icon')
            abort(503, description='This icon is temporarily unavailable.')
        if icon is None:
            abort(404)
        response = send_file(BytesIO(icon), mimetype='image/png', conditional=True,
                             etag=sha256(icon).hexdigest(), max_age=86400)
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response
