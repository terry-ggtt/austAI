"""Offline verification of the V1.1 registry selectors and per-source scheduler."""
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock

import pytest

from notice_crawler import scheduler
from notice_crawler.crawler import atomic_json, parse_detail, parse_list
from notice_crawler.import_client import to_wire
from notice_crawler.source_lock import source_lock

FIXTURES = Path(__file__).with_name('fixtures') / 'v11'
ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / 'backend-java/backend-java/src/main/resources/db/migration/V10__first_college_notice_sources.sql'
NOW = 1_793_000_000


@pytest.fixture
def sources():
    """Load the same selector JSON seeded into the Java collector registry."""
    entries = re.findall(r"\('([a-z]+)', '([^']+)',\s*'(\{[^\n]+\})'\)",
                         MIGRATION.read_text(encoding='utf8'))
    return {
        key: dict(sourceId='aust_' + key, sourceName=key, baseUrl=url.split('/')[0]+'//'+url.split('/')[2]+'/',
                  listUrl=url, selectors=json.loads(rules), enabled=True, requestInterval=1,
                  crawlInterval=3600, fullInterval=604800, maxPages=2, fullMaxPages=30,
                  lastSuccessAt=None, lastFullSuccessAt=None)
        for key, url, rules in entries
    }


@pytest.mark.parametrize('code,count,date,has_media', [
    ('jsj', 3, '2026-11-06', True),
    ('ai', 3, '2025-07-02', False),
    ('dq', 2, '2026-11-20', True),
])
def test_official_structure(sources, code, count, date, has_media):
    """Parse each actual list/detail structure using only that source's rules."""
    site = sources[code]
    cfg = dict(site['selectors'], source_code=site['sourceId'], source_name=site['sourceName'])
    html = (FIXTURES / f'{code}-list.html').read_bytes()
    rows, next_url = parse_list(html, site['listUrl'], cfg)
    assert len(rows) == count
    assert rows[0]['publish_date'] == date
    assert rows[0]['source_code'] == site['sourceId']
    assert '/info/' in rows[0]['detail_url'] if code != 'ai' else rows[0]['title'] == '专项巡察公告'
    assert bool(next_url) == (code != 'dq')
    result = parse_detail((FIXTURES / f'{code}-detail.html').read_bytes(),
                          rows[0]['detail_url'], cfg)
    assert bool(result['attachments']) == has_media
    assert bool(result['content']) != has_media
    assert to_wire({**rows[0], **result})['completeSnapshot']
    wrong = next(s for k, s in sources.items() if k != code)
    assert not parse_list(html, site['listUrl'], wrong['selectors'])[0]


def test_legacy_pdf_and_structured_table(sources):
    """Parse the older public PDF viewer and preserve cell/row boundaries in visible text."""
    cfg = sources['jsj']['selectors']
    url = sources['jsj']['listUrl']
    detail = parse_detail((FIXTURES / 'jsj-legacy-detail.html').read_bytes(), url, cfg)
    assert '/system/resource/virtual_resource_file.jsp?' in detail['attachments'][0]['url']
    html = ('<div class="article-body"><div class="v_news_content"><table>'
            '<tr><td><p>标题</p></td><td>值</td></tr>'
            '<tr><td>地点</td><td>东门</td></tr></table></div></div>')
    assert parse_detail(html, url, cfg)['content'] == '标题 | 值\n地点 | 东门'


def test_same_source_lock_after_restart(tmp_path):
    """Two worker processes cannot overlap on one source; an exited owner releases it."""
    program = (
        "import sys,time\nfrom notice_crawler.source_lock import source_lock\n"
        "with source_lock(sys.argv[1], 'aust_jsj'):\n print('locked',flush=True);time.sleep(20)\n"
    )
    child = subprocess.Popen([sys.executable, '-c', program, str(tmp_path)], cwd=ROOT,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert child.stdout.readline().strip() == 'locked'
        with pytest.raises(FileExistsError):
            with source_lock(tmp_path, 'aust_jsj'):
                pytest.fail('overlapping source')
        with source_lock(tmp_path, 'aust_ai'):
            assert child.poll() is None
    finally:
        child.terminate()
        child.communicate(timeout=5)
    with source_lock(tmp_path, 'aust_jsj'):
        assert child.returncode is not None


def fake_report(root, source, run_id, ok):
    """Persist a deterministic test run under the same folder used by the real pipeline."""
    at = datetime.fromtimestamp(NOW, timezone.utc).isoformat()
    code = source['sourceId']
    report = dict(source_id=code, run_id=run_id, status='success' if ok else 'crawl_failed',
                  started_at=at, attempted_at=at, finished_at=at, inserted_count=int(ok),
                  updated_count=0, full_scan=ok, stop_reason='end_of_list' if ok else 'list_failed',
                  error_summary=[] if ok else [{'error': 'SSLError'}])
    atomic_json(root / code / run_id / 'run.json', report)
    return report


def test_failure_isolation_backoff_and_resume(tmp_path, monkeypatch, sources):
    """One site's TLS failure persists its own retry while the next site succeeds."""
    calls = []

    def work(base_url, proxy, budget, root, token, *, source, run_id, resume, **options):
        """Capture source-specific retry, then write a mock pipeline result for scheduler state."""
        calls.append((source['sourceId'], run_id, resume, budget))
        return fake_report(root, source, run_id, source['sourceId'] != 'aust_jsj' or budget == 2 or bool(resume))

    monkeypatch.setattr(scheduler, 'run', work)
    report = Mock(return_value=True)
    monkeypatch.setattr(scheduler, 'publish', report)
    selected = [sources['jsj'], sources['ai']]
    first = scheduler.sync(selected, 'http://localhost', 'safe', None, tmp_path, now=NOW)
    assert [r['status'] for r in first] == ['crawl_failed', 'success']
    assert scheduler.result_code(first[0]) == 'NETWORK'
    assert first[0]['next_at'] == NOW + 300 and first[1]['full_scan']
    assert all(c[-1] == 30 for c in calls)
    waiting = scheduler.sync(selected, 'http://localhost', 'safe', None, tmp_path, now=NOW+299)
    assert [r['status'] for r in waiting] == ['success', 'not_due']
    assert waiting[0]['mode'] == 'recent'
    retry = scheduler.sync(selected, 'http://localhost', 'safe', None, tmp_path, now=NOW+301)
    assert [r['status'] for r in retry] == ['success', 'not_due']
    assert calls[-1][2] == calls[0][1]


def test_lost_result_ack_only_republishes(tmp_path, monkeypatch, sources):
    """A committed scan is republished without re-fetching or losing its update counters."""
    site = sources['ai']
    worker = Mock(side_effect=lambda *args, **kw: fake_report(tmp_path, site, kw['run_id'], True))
    publish = Mock(side_effect=[False, True])
    monkeypatch.setattr(scheduler, 'run', worker)
    monkeypatch.setattr(scheduler, 'publish', publish)
    settings = ([site], 'http://localhost', 'safe', None, tmp_path)
    assert scheduler.sync(*settings, now=NOW)[0]['status'] == 'unreported'
    assert scheduler.sync(*settings, now=NOW+301)[0]['status'] == 'success'
    worker.assert_called_once()
    assert publish.call_args_list[0].args[2] == publish.call_args_list[1].args[2]

def test_pipeline_collects_two_hosts_with_their_own_rules(tmp_path, monkeypatch, sources):
    """Run the actual collection pipeline against independent recorded sites and verify wire attribution."""
    from notice_crawler import pipeline

    sites = [sources['dq'], sources['ai']]
    for site in sites:
        site['selectors']['next'] = ''
    by_host = {s['baseUrl'].split('/')[2]: s for s in sites}

    class FixtureClient:
        def __init__(self, proxy, *, allowed_host, **settings):
            """Select the recorded source by allowed_host; no request leaves this test."""
            self.site = by_host[allowed_host]
            self.last_response = None

        def get(self, url):
            """Return recorded list or body bytes for url and simulate the final URL."""
            code = self.site['sourceId'].removeprefix('aust_')
            page = 'list' if url == self.site['listUrl'] else 'detail'
            self.last_response = {'url': url}
            return (FIXTURES / f'{code}-{page}.html').read_bytes()

        def close(self):
            """Release this fixture client, which owns no network resources."""

    writes = []

    def save(records, base_url, token):
        """Capture source-owned records and return the corresponding import counts."""
        writes.append(records)
        return [dict(status='success', inserted=len(records), updated=0, unchanged=0)]

    monkeypatch.setattr(pipeline, 'Client', FixtureClient)
    monkeypatch.setattr(pipeline, 'submit', save)
    monkeypatch.setattr(scheduler, 'publish', Mock(return_value=True))
    results = scheduler.sync(sites, 'http://localhost', 'synthetic-token-123456789012345678',
                             None, tmp_path, mode='recent')
    assert [r['status'] for r in results] == ['success', 'success']
    assert [{record['sourceCode'] for record in batch} for batch in writes] == [
        {'aust_dq'}, {'aust_ai'},
    ]
    assert [{record['sourceName'] for record in batch} for batch in writes] == [{'dq'}, {'ai'}]
    assert all(record['completeSnapshot'] for batch in writes for record in batch)
    assert all((tmp_path / r['source_id'] / r['run_id'] / 'checkpoint.json').exists() for r in results)
