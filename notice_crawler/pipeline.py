"""Collect and synchronize public notices with a resumable per-run checkpoint."""
import argparse
import json
import os
import uuid
from contextlib import nullcontext
from urllib.parse import urlsplit
from datetime import datetime, timezone
from pathlib import Path

from .crawler import Client, atomic_json, collect, export, retry_failed
from .import_client import record_scan, submit, to_wire, validate_target
from .source_lock import source_lock

SOURCE_CODE = 'aust_cxcy'
SOURCE_HOST = 'cxcy.aust.edu.cn'
LIST_URL = f'https://{SOURCE_HOST}/jstz.htm'


def run(base_url, proxy, max_pages, output, token, robots_cache=None, *,
        resume=None, source=None, locked=False, require_full=False, run_id=None):
    """Collect through max_pages and import to the Java base_url using the service token.

    proxy and robots_cache configure network access. output is the shared worker root. resume
    identifies a prior checkpoint. source is the registry entry, defaulting to the legacy V1
    source. locked is set by a scheduler already holding the same source lock. require_full
    treats a budget stop as partial. run_id can reserve the job identity before work starts.
    Returns a run report; raises FileExistsError for contention and ValueError for invalid inputs.
    """
    validate_target(base_url, token)
    if max_pages < 1:
        raise ValueError('max_pages must be positive')
    run_id = str(uuid.UUID(resume or run_id)) if resume or run_id else str(uuid.uuid4())
    source_id = source['sourceId'] if source else SOURCE_CODE
    root = Path(output)
    state_root = root / source_id if source else root
    folder = state_root / run_id
    report_path = folder / 'run.json'
    checkpoint = folder / 'checkpoint.json'
    if source_id == SOURCE_CODE and (root / 'pipeline.lock').exists():
        raise FileExistsError('Legacy V1 process lock present')
    with nullcontext() if locked else source_lock(root, source_id):
        attempted_at = datetime.now(timezone.utc).isoformat()
        started_at = attempted_at
        if resume:
            previous = json.loads(report_path.read_text(encoding='utf8'))
            started_at = previous['started_at']
        report = dict(run_id=run_id, source_id=source_id, started_at=started_at,
                      attempted_at=attempted_at, status='running', max_pages=max_pages, require_full=require_full,
                      scanned_pages=0, scanned_notices=0, inserted_count=0, updated_count=0,
                      unchanged_count=0, failed_count=0, error_summary=[])
        atomic_json(report_path, report)
        client = None
        try:
            list_url = source['listUrl'] if source else LIST_URL
            if source:
                config = dict(source['selectors'], source_code=source_id,
                              source_name=source['sourceName'], same_host_only=True)
            else:
                config = json.loads(Path(__file__).with_name('selectors.json').read_text(encoding='utf8'))
            client = Client(proxy, timeout=8, retries=1, allowed_host=urlsplit(list_url).hostname,
                            interval=source['requestInterval'] if source else 1,
                            robots_cache=robots_cache or state_root / 'robots.json')
            data, stats = collect(client, list_url, config, max_pages, True, checkpoint,
                                  resume=bool(resume))
            if resume and any(n['crawl_status'] == 'detail_failed' for n in data):
                repair = retry_failed(client, data, config)
                stats['detail_failures'] = repair['detail_failures']
                stats['details'] += repair['recovered']
                stats['errors'].extend(repair['errors'])
                state = json.loads(checkpoint.read_text(encoding='utf8'))
                state.update(data=data, stats=stats)
                atomic_json(checkpoint, state)
            export(data, stats, folder, stats_filename='crawl.json')
            stop = stats.get('stop_reason')
            resolved = (stop == 'end_of_list' or stop == 'page_budget' and not require_full) and not stats['detail_failures']
            report.update(scanned_pages=stats['pages'], scanned_notices=len(data),
                          stop_reason=stop, failed_count=stats['detail_failures'] + int(
                              stop != 'end_of_list' and (stop != 'page_budget' or require_full)),
                          error_summary=stats['errors'],
                          status='crawl_failed' if not data else 'success' if resolved else 'partial')
            if data:
                records = [to_wire(notice, index) for index, notice in enumerate(data)]
                batches = submit(records, base_url, token)
                report['imports'] = batches
                for batch in batches:
                    if batch['status'] != 'success':
                        report['status'] = 'import_failed'
                        report['failed_count'] += batch.get('records', 0)
                        report['error_summary'].append(dict(stage=batch.get('stage', 'import_transport'),
                                                            http_status=batch.get('http_status'),
                                                            code=batch.get('code')))
                    else:
                        for field in ('inserted', 'updated', 'unchanged'):
                            report[field + '_count'] += batch[field]
                if report['status'] == 'success':
                    report['full_scan'] = stop == 'end_of_list'
                    if not source and not record_scan(base_url, token, source_id, started_at, report['full_scan']):
                        report['status'] = 'scan_report_failed'
                        report['failed_count'] += 1
                        report['error_summary'].append({'stage': 'scan_completion'})
        except Exception as exc:
            report['status'] = 'failed'
            report['failed_count'] += 1
            report['error_summary'].append(dict(stage='pipeline', error=type(exc).__name__))
        finally:
            if client:
                client.close()
            report['finished_at'] = datetime.now(timezone.utc).isoformat()
            atomic_json(report_path, report)
        return report


def main():
    """Run from CLI with a shallow two-page budget by default; return a nonzero status on failure."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='http://127.0.0.1:8081')
    parser.add_argument('--proxy', default=os.environ.get('AUST_NOTICE_PROXY'))
    parser.add_argument('--robots-cache')
    parser.add_argument('--max-pages', type=int, default=2)
    parser.add_argument('--output', default='crawler_output/incremental')
    parser.add_argument('--resume', help='Resume a previous run UUID under --output')
    args = parser.parse_args()
    try:
        report = run(args.base_url, args.proxy, args.max_pages, args.output,
                     os.environ.get('AUST_NOTICE_IMPORT_TOKEN'), args.robots_cache, resume=args.resume)
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f'{type(exc).__name__}: check configuration, run ID or active pipeline lock\n')
    print(json.dumps(report, ensure_ascii=True))
    return int(report['status'] != 'success')


if __name__ == '__main__':
    raise SystemExit(main())
