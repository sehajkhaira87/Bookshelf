"""Paths for persistent Bookshelf data on the application host."""

import os
from pathlib import Path

from dotenv import dotenv_values


PROJECT_DIRECTORY = Path(__file__).resolve().parent
_CONFIGURED_DATA_DIR = dotenv_values(PROJECT_DIRECTORY / '.env').get('BOOKSHELF_DATA_DIR') or ''


def data_directory():
    """Resolve relative settings consistently for the web app and CLI tools."""
    configured = os.environ.get('BOOKSHELF_DATA_DIR', _CONFIGURED_DATA_DIR).strip()
    directory = (PROJECT_DIRECTORY / Path(configured or 'storage').expanduser()).resolve()
    public_directory = (PROJECT_DIRECTORY / 'static').resolve()
    if directory.is_relative_to(public_directory) or public_directory.is_relative_to(directory):
        raise ValueError('BOOKSHELF_DATA_DIR must be separate from the public static directory.')
    return directory
