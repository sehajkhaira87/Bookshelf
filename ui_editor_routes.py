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

    def editor_page(error=None, status=200, draft_field=None, department_draft=None):
        unavailable = False
        try:
            settings = service.get_settings()
        except Exception:
            app.logger.exception('Could not load appearance settings')
            settings = dict(service.DEFAULT_SETTINGS)
            error, status, unavailable = 'Appearance settings are temporarily unavailable. Please try again.', 503, True
        effect_values = {field: settings[field] for field in ('season', *service.EFFECT_LABELS)}
        revisions = dict.fromkeys(effect_values, settings['revision'])
        if draft_field:
            submitted = request.form.get(draft_field)
            if draft_field == 'season':
                effect_values['season'] = submitted if submitted in service.SEASONS else settings['season']
            elif submitted in ('on', 'off'):
                effect_values[draft_field] = submitted == 'on'
            revisions[draft_field] = request.form.get('revision', settings['revision'])
        departments_unavailable = False
        try:
            departments = app.config.get('DEPARTMENT_LOADER', department_service.list_departments)()
        except department_service.DepartmentUnavailable:
            app.logger.exception('Could not load departments for UI editor')
            departments, departments_unavailable = [], True
        response = make_response(render_template('ui-editor.html', **effect_values, revisions=revisions, seasons=service.SEASONS,
            error=error, unavailable=unavailable,
            departments=departments, department_icons=department_service.ICONS,
            departments_unavailable=departments_unavailable, department_draft=department_draft or {},
            admin_editor=is_administrator()), status)
        response.headers['Cache-Control'] = 'no-store'
        return response

    def ui_editor_dashboard():
        return editor_page()

    def ui_editor_save():
        return save_effect('season', service.save_season, 'Website season')

    def ui_editor_save_pyq_preview():
        return save_effect('pyq_preview_enabled', service.save_pyq_preview, 'PDF preview', 'pyqPreviewHeading')

    def ui_editor_save_page_cards():
        return save_effect('page_cards_enabled', service.save_page_cards, 'Paper page cards', 'pageCardsHeading')

    def save_effect(field, save, label, anchor=None):
        try:
            save(request.form.get(field), current_actor_email(), request.form.get('revision'))
        except service.AppearanceConflict as exc:
            return editor_page(str(exc), 409, draft_field=field)
        except ValueError as exc:
            return editor_page(str(exc), 400, draft_field=field)
        except Exception:
            app.logger.exception('Could not save the %s setting', label)
            return editor_page(f'The {service.EFFECT_LABELS.get(field, field)} setting could not be saved. Please try again.',
                               503, draft_field=field)
        flash(f'{label} setting saved.', 'success')
        return redirect(editor_url(_anchor=anchor))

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
        ('/pyq-preview', 'POST', ui_editor_save_pyq_preview),
        ('/page-cards', 'POST', ui_editor_save_page_cards),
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
