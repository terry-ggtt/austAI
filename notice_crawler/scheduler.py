"""Run due recent/deep notices for each registered source using external scheduler ticks."""
import argparse
import hashlib
import json
import os
import re
import time
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import requests

from .crawler import atomic_json
from .import_client import validate_target
from .pipeline import run
from .source_lock import source_lock


def registry(base_url, token):
    """Read collector settings from the authenticated Java base_url with the service token."""
    validate_target(base_url, token)
    with requests.Session() as session:
        session.trust_env = False
        response = session.get(base_url.rstrip('/') + '/internal/v1/notices/sources',
                               headers={'Authorization': 'Bearer ' + token},
                               timeout=10, allow_redirects=False)
        if response.status_code != 200:
            raise ValueError('Collector registry unavailable')
        sources = response.json()
    if not isinstance(sources, list):
        raise ValueError('Invalid collector registry')
    return sources


def result_code(report):
    """Map an internal run report to a fixed public error code, or None on success."""
    status = report['status']
    if status == 'success':
        return None
    if status in ('import_failed', 'scan_report_failed'):
        return 'IMPORT_FAILED'
    if status == 'failed':
        return 'WORKER_ERROR'
    if report.get('stop_reason') == 'list_failed' or status == 'partial':
        errors = [e.get('error') for e in report['error_summary']]
        if 'PermissionError' in errors:
            return 'ROBOTS_DENIED'
        if any(e in ('ConnectionError', 'ProxyError', 'SSLError', 'ReadTimeout', 'ConnectTimeout', 'Timeout')
               for e in errors):
            return 'NETWORK'
    if report.get('stop_reason') in ('pagination_loop', 'repeated_terminal_page', 'page_budget'):
        return 'PAGINATION_INCOMPLETE' if report['stop_reason'] != 'page_budget' or report.get('require_full') else 'DETAIL_UNAVAILABLE'
    return 'LIST_UNAVAILABLE' if status == 'crawl_failed' or report.get('stop_reason') == 'list_failed' else 'DETAIL_UNAVAILABLE'


def publish(base_url, token, report):
    """Publish safe result metadata to Java; return whether it acknowledged the report."""
    error = result_code(report)
    payload = dict(sourceCode=report['source_id'], observedAt=report['started_at'],
                   attemptedAt=report['attempted_at'],
                   status='SUCCESS' if not error else 'PARTIAL' if report['status'] == 'partial' else 'FAILED',
                   full=not error and bool(report.get('full_scan')), error=error,
                   inserted=report['inserted_count'], updated=report['updated_count'])
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.post(base_url.rstrip('/') + '/internal/v1/notices/run-result',
                                    json=payload, headers={'Authorization': 'Bearer ' + token},
                                    timeout=12, allow_redirects=False)
            return response.status_code == 204
    except requests.RequestException:
        return False


def validate_source(source):
    """Check configured source identity, official HTTPS origin, selectors and numeric budgets."""
    if not re.fullmatch(r'[a-z0-9_-]{1,80}', source['sourceId']):
        raise ValueError('Invalid source ID')
    # Device paths are reserved on Windows even when followed by an extension.
    if re.fullmatch(r'(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])', source['sourceId']):
        raise ValueError('Reserved source ID')
    base, entry = map(urlsplit, (source['baseUrl'], source['listUrl']))
    if not base.hostname or not base.hostname.endswith('.aust.edu.cn') or base.hostname != entry.hostname:
        raise ValueError('Source must use an official college host')
    for parsed in (base, entry):
        if parsed.scheme != 'https' or parsed.username is not None or parsed.port not in (None, 443):
            raise ValueError('Source must use HTTPS without credentials')
    for field in ('row', 'link', 'body', 'attachments'):
        if not source['selectors'].get(field):
            raise ValueError('Missing parsing rule')
    for field in ('crawlInterval', 'fullInterval', 'maxPages', 'fullMaxPages', 'requestInterval'):
        if type(source[field]) is not int or source[field] < 1:
            raise ValueError('Invalid source interval or page limit')


def timestamp(value):
    """Convert optional registry date value to epoch seconds for scheduling."""
    return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() if value else 0


def run_source(source, base_url, token, proxy, root, mode, now):
    """Run one source if due or explicitly forced and return a safe operational summary.

    source is a registry entry, base_url and token are the Java connection settings, proxy
    configures website transport, root stores locks/checkpoints, mode is due/recent/full,
    and now supplies epoch seconds for due decisions.
    """
    validate_source(source)
    source_id = source['sourceId']
    if not source['enabled']:
        return {'source_id': source_id, 'status': 'disabled'}
    with source_lock(root, source_id):
        directory = root / source_id
        state_path = directory / 'schedule.json'
        signature = hashlib.sha256(json.dumps(
            {key: source[key] for key in ('listUrl', 'sourceName', 'selectors', 'maxPages', 'fullMaxPages')},
            sort_keys=True).encode()).hexdigest()
        state = json.loads(state_path.read_text(encoding='utf8')) if state_path.exists() else {}
        if state.get('signature') != signature:
            state = {'signature': signature}

        recent = state.setdefault('recent', {'next_at': timestamp(source.get('lastSuccessAt')) + source['crawlInterval']})
        deep = state.setdefault('full', {'next_at': timestamp(source.get('lastFullSuccessAt')) + source['fullInterval']})
        if mode == 'due':
            mode = 'full' if now >= deep['next_at'] else 'recent' if now >= recent['next_at'] else None
        if mode is None:
            return {'source_id': source_id, 'status': 'not_due'}

        slot = state[mode]
        pending = slot.get('pending')
        if not pending or now - slot.get('pending_since', 0) > 86400:
            pending = str(uuid.uuid4())
            slot.update(pending=pending, pending_since=now)
        job_path = directory / pending / 'run.json'
        slot['next_at'] = now
        atomic_json(state_path, state)
        previous = json.loads(job_path.read_text(encoding='utf8')) if job_path.exists() else {}
        if previous.get('status') == 'success':
            # Re-send an unacknowledged result with its original attempt timestamp and counts.
            report = previous
        else:
            report = run(base_url, proxy, source['fullMaxPages' if mode == 'full' else 'maxPages'],
                         root, token, source=source, locked=True, require_full=mode == 'full',
                         run_id=pending, resume=pending if previous else None)
        acknowledged = publish(base_url, token, report)
        finished = max(now, timestamp(report['finished_at']))
        ok = acknowledged and report['status'] == 'success'
        if ok:
            slot.clear()
            slot['next_at'] = finished + source['fullInterval' if mode == 'full' else 'crawlInterval']
            if mode == 'full' and 'pending' not in recent:
                recent['next_at'] = finished + source['crawlInterval']
            if mode == 'recent' and report.get('full_scan') and 'pending' not in deep:
                deep['next_at'] = finished + source['fullInterval']
        else:
            failures = slot.get('failures', 0) + 1
            slot.update(failures=failures, next_at=finished + min(3600, 300 * 2 ** min(failures - 1, 4)))
            if (report['status'] == 'failed' or
                    mode == 'full' and report.get('stop_reason') == 'page_budget' and acknowledged):
                slot.pop('pending', None)
        atomic_json(state_path, state)
        return {**report, 'mode': mode, 'reported': acknowledged, 'next_at': slot['next_at'],
                'status': report['status'] if acknowledged else 'unreported'}


def sync(sources, base_url, token, proxy, root, mode='due', *, now=None):
    """Process registry sources independently and return one safe summary per source.

    Other arguments match run_source. Optional epoch now is useful for deterministic tests.
    """
    results = []
    for source in sources:
        source_id = source.get('sourceId') if isinstance(source, dict) else None
        try:
            results.append(run_source(source, base_url, token, proxy, Path(root), mode,
                                      time.time() if now is None else now))
        except FileExistsError:
            results.append({'source_id': source_id, 'status': 'busy'})
        except (ValueError, OSError, KeyError, TypeError, requests.RequestException) as exc:
            results.append({'source_id': source_id, 'status': 'failed', 'error': type(exc).__name__})
    return results


def main():
    """Run one external scheduler tick, or force the requested recent/full mode."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://127.0.0.1:8081')
    parser.add_argument('--source', action='append')
    parser.add_argument('--output', default='crawler_output/incremental')
    parser.add_argument('--proxy', default=os.environ.get('AUST_NOTICE_PROXY'))
    parser.add_argument('--mode', choices=('due', 'recent', 'full'), default='due')
    args = parser.parse_args()
    token = os.environ.get('AUST_NOTICE_IMPORT_TOKEN')
    try:
        sources = registry(args.base_url, token)
        if args.source:
            sources = [s for s in sources if s['sourceId'] in args.source]
            if {s['sourceId'] for s in sources} != set(args.source):
                raise ValueError('Unknown source')
        reports = sync(sources, args.base_url, token, args.proxy, args.output, args.mode)
    except (ValueError, OSError, KeyError, requests.RequestException) as exc:
        parser.exit(1, f'{type(exc).__name__}: collector registry unavailable or invalid arguments\n')
    print(json.dumps(reports, ensure_ascii=True))
    return int(any(r['status'] not in ('success', 'not_due', 'disabled', 'busy') for r in reports))


if __name__ == '__main__':
    raise SystemExit(main())
