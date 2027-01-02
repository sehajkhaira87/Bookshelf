"""Initialize all MySQL tables without importing or starting the Flask app."""
import database
import admin_user_service
import audit_service
import communications_service
import department_service
import pyq_service
import rewards_service
import role_service
import ui_settings_service


def initialize_schema(seed=True):
    if not database.create_tables(seed=seed):
        raise RuntimeError('Could not initialize users/resources. Check your MySQL connection.')
    department_service.create_schema(seed=seed)
    role_service.create_schema()
    ui_settings_service.create_schema(seed=seed)
    pyq_service.create_pyq_schema()
    communications_service.create_schema(seed=seed)
    rewards_service.create_schema()
    admin_user_service.create_admin_user_schema()
    audit_service.create_schema()


if __name__ == '__main__':
    initialize_schema()
    print('All Bookshelf MySQL tables are ready.')
