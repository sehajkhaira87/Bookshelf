"""Private, bounded JSON Lines diagnostics shared by workers on one host."""

from bisect import bisect_left
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import errno
import json
import logging
import os
from pathlib import Path
import re
import sys
from threading import Lock
from time import monotonic, perf_counter, sleep
import traceback
from uuid import uuid4

from flask import g, has_request_context, request
from flask.logging import default_handler

from audit_service import CODE, EVENT, actor_id_from_session
from storage_paths import data_directory

if os.name == 'nt':
    import msvcrt
else:
    import fcntl


EVENT_LOGGER = logging.getLogger('bookshelf.events')
SEGMENT_NAME = re.compile(r'\d{4}-\d{2}-\d{2}-\d{12}\.jsonl')
SEGMENT_BYTES = 4 * 1024 * 1024
SEGMENT_COUNT = 15
RETENTION_DAYS = 30
MAX_LINE_BYTES = 4096
PAGE_SIZE = 50
SCAN_BYTES = 2 * 1024 * 1024
ROLLUP_INTERVAL = 300
LATENCY_BUCKETS = (25, 50, 100, 250, 500, 1000, 1500, 3000, 5000)
TRAFFIC_ENDPOINTS = {
    'student_activity': 'heartbeat_requests',
    'student_notifications': 'inbox_requests',
    'admin_active_students': 'presence_requests',
    'resource_preview_pdf': 'pdf_requests',
    'pyq_preview_pdf': 'pdf_requests',
    'open_resource_pdf': 'pdf_requests',
    'admin_open_resource_pdf': 'pdf_requests',
    'admin_open_pyq_pdf': 'pdf_requests',
}
POLL_ENDPOINTS = frozenset({'student_activity', 'student_notifications', 'admin_active_students'})
SAFE_FIELDS = frozenset({'reason', 'provider', 'outcome', 'target_type', 'category'})
ROLLUP_FIELDS = frozenset({'request_count', 'http_2xx', 'http_3xx', 'http_4xx', 'http_5xx',
                           'max_duration_ms', 'p95_ms', 'window_seconds', 'worker', *TRAFFIC_ENDPOINTS.values()})
NUMBER_FIELDS = ROLLUP_FIELDS | {'status', 'duration_ms', 'target_id', 'actor_id', 'file_size'}


class LogUnavailable(RuntimeError):
    """Operational logs could not be read from disk."""


def log_event(event, *, level=logging.INFO, **fields):
    if isinstance(event, str) and len(event) <= 80 and EVENT.fullmatch(event):
        EVENT_LOGGER.log(level, event, extra={'event_fields': fields, 'event_name': event})


def _record_json(record, timestamp, dropped):
    event_name = getattr(record, 'event_name', f'{record.name}.diagnostic')
    entry = {
        'timestamp': timestamp.isoformat(timespec='microseconds'),
        'level': record.levelname,
        'event': event_name,
    }
    if not hasattr(record, 'event_name') and isinstance(record.msg, str):
        # The source template identifies the operation. Arguments and exception
        # text may hold credentials, filenames, or other user-controlled data.
        entry['message'] = record.msg[:240]
    if dropped:
        entry['dropped_before'] = dropped
    if has_request_context() and event_name != 'http.traffic':
        if g.get('bookshelf_request_id'):
            entry['request_id'] = g.bookshelf_request_id
        if request.url_rule:
            entry['route'] = request.url_rule.rule
        entry['method'] = request.method if request.method in {'GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'} else 'OTHER'
        if actor_id_from_session():
            entry['actor_id'] = actor_id_from_session()
    for key, value in getattr(record, 'event_fields', {}).items():
        if key in SAFE_FIELDS and isinstance(value, str) and CODE.fullmatch(value):
            entry[key] = value
        if key in NUMBER_FIELDS and type(value) is int and 0 <= value <= 9223372036854775807:
            entry[key] = value
    if record.exc_info and record.exc_info[0] and record.exc_info[2]:
        entry['exception'] = record.exc_info[0].__name__
        entry['stack'] = [f'{Path(frame.filename).name}:{frame.lineno} {frame.name}'
                          for frame in traceback.extract_tb(record.exc_info[2], limit=-6)]
    return json.dumps(entry, ensure_ascii=True, separators=(',', ':')).encode('ascii') + b'\n'


@contextmanager
def _writer_lock(directory):
    # OS-backed locking is released automatically when a worker exits. Keep
    # contention waits short so optional logs never queue up behind requests.
    with (directory / '.writer.lock').open('a+b') as handle:
        deadline = monotonic() + 0.008
        while True:
            try:
                if os.name == 'nt':
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError as exc:
                if exc.errno not in {errno.EACCES, errno.EAGAIN, errno.EDEADLK} or monotonic() >= deadline:
                    raise
                sleep(0.001)
        try:
            yield
        finally:
            if os.name == 'nt':
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def _segments(directory):
    return sorted((path for path in directory.iterdir() if SEGMENT_NAME.fullmatch(path.name)), reverse=True)


def _p95_upper_bound(histogram, count, maximum):
    threshold = (count * 95 + 99) // 100
    for index, bucket in enumerate(histogram):
        threshold -= bucket
        if threshold <= 0:
            return min(LATENCY_BUCKETS[index], maximum) if index < len(LATENCY_BUCKETS) else maximum
    return maximum


class JsonLogHandler(logging.Handler):
    def __init__(self, directory, *, console=False):
        super().__init__()
        self.directory = Path(directory)
        self.console = console
        self._last_failure = None
        self._dropped = 0

    def emit(self, record):
        line = None
        try:
            timestamp = datetime.now(timezone.utc)
            line = _record_json(record, timestamp, self._dropped)
            if len(line) > MAX_LINE_BYTES:
                self._dropped += 1
                return
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            with _writer_lock(self.directory):
                self._append(line, timestamp)
        except (OSError, ValueError):
            self._dropped += 1
            now = monotonic()
            if self._last_failure is None or now - self._last_failure > 60:
                self._last_failure = now
                try:
                    sys.stderr.write('Bookshelf operational log storage was temporarily unavailable.\n')
                except (OSError, ValueError):
                    pass
        else:
            self._dropped = 0
        if self.console and line:
            try:
                sys.stderr.write(line.decode('ascii'))
            except (OSError, ValueError):
                pass

    def _append(self, line, timestamp):
        day = timestamp.date().isoformat()
        segments = _segments(self.directory)
        latest = next((segment for segment in segments if segment.name.startswith(day)), None)
        if latest and latest.stat().st_size + len(line) <= SEGMENT_BYTES:
            target = latest
        else:
            sequence = int(timestamp.strftime('%H%M%S%f'))
            if latest:
                sequence = max(sequence, int(latest.stem[11:]) + 1)
            target = self.directory / f'{day}-{sequence:012d}.jsonl'
            cutoff = (timestamp.date() - timedelta(days=RETENTION_DAYS - 1)).isoformat()
            for index, segment in enumerate(segments):
                if index >= SEGMENT_COUNT - 1 or segment.name[:10] < cutoff:
                    try:
                        segment.unlink(missing_ok=True)
                    except PermissionError:
                        # A Windows reader may briefly keep the old file open.
                        continue
        with target.open('ab') as output:
            output.write(line)


def _reverse_lines(file, end):
    carry = b''
    overlong = False
    position = end
    while position:
        start = max(0, position - 8192)
        file.seek(start)
        chunk = file.read(position - start) + carry
        pieces = chunk.split(b'\n')
        offset = start + len(chunk)
        for index, line in enumerate(reversed(pieces[1:])):
            offset -= len(line)
            if line and len(line) < MAX_LINE_BYTES and not (index == 0 and overlong):
                yield offset, line
            offset -= 1
        if len(pieces) > 1:
            overlong = False
        carry = pieces[0]
        if len(carry) >= MAX_LINE_BYTES:
            carry = b''
            overlong = True
        position = start
    if carry and not overlong:
        yield 0, carry


def list_events(directory, start, end, *, before=None, level='', prefixes=(), actor_id=None):
    cursor_name, offset = '', None
    if before:
        cursor_name, separator, raw_offset = before.partition('~')
        if not separator or not SEGMENT_NAME.fullmatch(cursor_name) or not raw_offset.isascii() or not raw_offset.isdecimal() or len(raw_offset) > 9:
            raise ValueError('Invalid operational log cursor.')
        offset = int(raw_offset)
    day_from, day_until = start.date().isoformat(), end.date().isoformat()
    rows = []
    cursor = None
    remaining = SCAN_BYTES
    try:
        segments = _segments(Path(directory))
    except FileNotFoundError:
        return rows, None
    except OSError as exc:
        raise LogUnavailable from exc

    for path in segments[:SEGMENT_COUNT]:
        if not day_from <= path.name[:10] < day_until or (cursor_name and path.name > cursor_name):
            continue
        try:
            with path.open('rb') as file:
                size = file.seek(0, os.SEEK_END)
                previous_position = min(offset, size) if path.name == cursor_name else size
                for position, line in _reverse_lines(file, previous_position):
                    if remaining <= 0 or len(rows) == PAGE_SIZE:
                        return rows, cursor
                    remaining -= previous_position - position
                    previous_position = position
                    cursor = f'{path.name}~{position}'
                    try:
                        entry = json.loads(line)
                    except (UnicodeError, ValueError):
                        continue
                    if not isinstance(entry, dict) or not isinstance(entry.get('timestamp'), str):
                        continue
                    if level and entry.get('level') != level:
                        continue
                    if prefixes and not str(entry.get('event')).startswith(tuple(prefixes)):
                        continue
                    if actor_id and entry.get('actor_id') != actor_id:
                        continue
                    rows.append(entry)
                remaining -= previous_position
                if remaining <= 0:
                    return rows, f'{path.name}~0'
        except FileNotFoundError:
            continue
        except OSError as exc:
            raise LogUnavailable from exc
    return rows, None


def configure_logging(app):
    default_directory = data_directory() / 'logs'
    directory = Path(os.environ.get('BOOKSHELF_LOG_DIR') or default_directory).resolve()
    if app.static_folder and directory.is_relative_to(Path(app.static_folder).resolve()):
        directory = default_directory
    app.config['BOOKSHELF_LOG_DIR'] = Path(directory)
    handler = JsonLogHandler(directory, console=os.getenv('BOOKSHELF_LOG_CONSOLE') == '1')
    EVENT_LOGGER.setLevel(logging.INFO)
    EVENT_LOGGER.propagate = False
    for logger in (app.logger, EVENT_LOGGER, *(logging.getLogger(name) for name in ('mysql_db', 'database', 'db_agent', 'storage_agent'))):
        logger.propagate = False
        logger.removeHandler(default_handler)
        for previous in logger.handlers[:]:
            if isinstance(previous, JsonLogHandler):
                logger.removeHandler(previous)
                previous.close()
        logger.addHandler(handler)

    traffic_lock = Lock()
    traffic_started = monotonic()
    traffic = {'request_count': 0, 'duration_ms': 0, 'max_duration_ms': 0}
    histogram = [0] * (len(LATENCY_BUCKETS) + 1)

    def record_traffic(status, duration, endpoint):
        nonlocal traffic_started, traffic, histogram
        current = monotonic()
        summary = None
        with traffic_lock:
            if current - traffic_started >= ROLLUP_INTERVAL:
                if traffic['request_count']:
                    summary = dict(traffic, window_seconds=round(current - traffic_started), worker=os.getpid())
                    summary['p95_ms'] = _p95_upper_bound(histogram, traffic['request_count'], traffic['max_duration_ms'])
                traffic_started = current
                traffic = {'request_count': 0, 'duration_ms': 0, 'max_duration_ms': 0}
                histogram = [0] * (len(LATENCY_BUCKETS) + 1)
            traffic['request_count'] += 1
            traffic['duration_ms'] += duration
            traffic['max_duration_ms'] = max(traffic['max_duration_ms'], duration)
            histogram[bisect_left(LATENCY_BUCKETS, duration)] += 1
            bucket = f'http_{status // 100}xx'
            traffic[bucket] = traffic.get(bucket, 0) + 1
            key = TRAFFIC_ENDPOINTS.get(endpoint)
            if key:
                traffic[key] = traffic.get(key, 0) + 1
        if summary:
            summary['duration_ms'] = round(summary['duration_ms'] / summary['request_count'])
            log_event('http.traffic', **summary)

    @app.before_request
    def start_log_request():
        g.bookshelf_request_id = uuid4().hex
        g.bookshelf_request_started = perf_counter()

    @app.after_request
    def finish_log_request(response):
        request_id = g.get('bookshelf_request_id')
        if request_id:
            response.headers['X-Request-ID'] = request_id
        started = g.get('bookshelf_request_started')
        if started is None:
            return response
        duration = round((perf_counter() - started) * 1000)
        status = response.status_code
        record_traffic(status, duration, request.endpoint)
        if status >= 500 or duration >= 1500:
            outcome = 'failed' if status >= 500 else 'slow'
            log_event('http.request', level=logging.ERROR if status >= 500 else logging.WARNING,
                      duration_ms=duration, status=status, outcome=outcome)
        elif status in {401, 403}:
            log_event('security.access_denied', level=logging.WARNING, status=status, outcome='denied')
        elif status < 400 and request.endpoint not in POLL_ENDPOINTS | {'static', 'admin_logs'} and request_id and request_id[-1] == '0':
            log_event('http.request', duration_ms=duration, status=status)
        return response
