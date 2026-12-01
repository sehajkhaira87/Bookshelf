"""Measure uploaded files and the free space on their filesystem."""

import os
from pathlib import Path
import shutil
import stat

from storage_paths import data_directory


STORAGE_GROUPS = (
    ('notes', 'Notes, books & MSTs'),
    ('assignments', 'Assignments'),
    ('pyq', 'Exam papers'),
    ('student-contributions', 'Student contributions'),
)


def _folder_usage(folder):
    used_bytes = file_count = 0
    pending = [folder]
    while pending:
        directory = pending.pop()
        if directory != directory.resolve():
            raise OSError('Storage usage cannot follow redirected directories.')
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    try:
                        metadata = entry.stat(follow_symlinks=False)
                    except FileNotFoundError:
                        # Uploads and removals can finish during the scan.
                        continue
                    if stat.S_ISREG(metadata.st_mode):
                        used_bytes += metadata.st_size
                        file_count += 1
                    elif stat.S_ISDIR(metadata.st_mode):
                        child = Path(entry.path)
                        if child == child.resolve():
                            pending.append(child)
        except FileNotFoundError:
            continue
    return used_bytes, file_count


def get_storage_usage():
    """Measure managed file sizes, independently of catalogue records."""
    data_root = data_directory()
    files_root = data_root / 'files'
    if files_root != files_root.resolve():
        raise OSError('Storage usage cannot follow a redirected files directory.')
    groups = []
    for container, label in STORAGE_GROUPS:
        used_bytes, file_count = _folder_usage(files_root / container)
        groups.append({'label': label, 'used_bytes': used_bytes, 'file_count': file_count})

    # A new installation may not have received its first upload yet.
    disk_path = data_root
    while not disk_path.exists() and disk_path != disk_path.parent:
        disk_path = disk_path.parent
    try:
        disk = shutil.disk_usage(disk_path)
    except OSError:
        disk = None
    return {
        'used_bytes': sum(group['used_bytes'] for group in groups),
        'file_count': sum(group['file_count'] for group in groups),
        'groups': groups,
        'disk_free_bytes': disk.free if disk is not None else None,
        'disk_total_bytes': disk.total if disk is not None else None,
    }
