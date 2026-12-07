"""Discovery is evidence of links, not permission to enable a collector."""
from notice_crawler.source_audit import notice_links
from notice_crawler.crawler import parse_list, parse_detail
import json
from pathlib import Path
import pytest


def test_official_links_only():
    """Return real same-origin HTTPS notice links while excluding external and executable URLs."""
    html = '''<a href="/tzgg.htm">通知公告</a><a href="/tzgg.htm">公告</a>
        <a href="https://attacker.example/tzgg">通知</a><a href="javascript:alert(1)">公告</a>
        <a href="http://jsj.aust.edu.cn/tzgg">公告</a><a href="/about.htm">学院介绍</a>'''
    assert notice_links(html, 'https://jsj.aust.edu.cn/') == ['https://jsj.aust.edu.cn/tzgg.htm']


def test_verified_college_samples():
    """Each enabled new rule must parse its actual captured list and detail, including publication dates."""
    root = Path(__file__).resolve().parents[2] / 'crawler_evidence' / 'agent-upgrade'
    manifest = root / 'verified_sources.json'
    if not manifest.is_file():
        pytest.skip('Original public-source evidence is optional in a clean checkout')
    rows = json.loads(manifest.read_text(encoding='utf8'))
    for row in rows:
        if row['status'] != 'VERIFIED_SAMPLE':
            continue
        rules = row['rules']
        listed, _ = parse_list((root / row['code'] / 'list.html').read_bytes(), row['verified_list_url'], rules)
        assert len(listed) == row['sample_count']
        assert rules.get('detail_date') or all(n['publish_date'] for n in listed)
        detail = parse_detail((root / row['code'] / 'detail.html').read_bytes(), row['detail_url'], rules)
        assert (detail['content'] or detail['attachments']) and detail['content_hash']
        if rules.get('detail_date'):
            assert detail['publish_date']
