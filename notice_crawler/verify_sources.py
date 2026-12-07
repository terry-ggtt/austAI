"""Verify discovered list rules against public HTML and an actual detail before generating source proposals."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

from .crawler import Client, atomic_json, parse_list, parse_detail


def verify(row, root):
    """Verify row's downloaded official list under root; return a rule proposal or explicit pending status.

    Downloads one public detail with robots enforcement. Never imports or writes production data.
    """
    if row['status'] != 'LIST_FETCHED_RULES_PENDING':
        return row
    code = row['code']
    rules = {'row': 'li[id^=line_]', 'link': 'a[href]', 'date': '.line2',
             'date_pattern': r'(?P<year>\d{4})[-/年](?P<month>\d{1,2})[-/月](?P<day>\d{1,2})',
             'body': '.v_news_content', 'next': '.p_next a',
             'attachments': 'a[href*="/system/_content/download.jsp"]',
             'body_media': True, 'table_cells': True, 'same_host_only': True,
             'encoding': 'utf-8', 'category': '通知公告', 'source_name': row['name'], 'source_code': 'aust_' + code}
    if code in {'scbe', 'lxy', 'sfl', 'yxy', 'chxy', 'jgxy'}:
        rules['row'] = 'li:has(> .line2)'
    if code == 'jxx':
        rules.update(row='li:has(> time)', date='time')
    if code == 'qichexy':
        rules['date'] = 'span'
    if code == 'tzhxy':
        rules.update(row='.article_list > li', date='span', title='p', detail_date='.title_time')
    url = row['verified_list_url']
    listed, _ = parse_list((root / code / 'list.html').read_bytes(), url, rules)
    if not listed or not rules.get('detail_date') and any(not n['publish_date'] for n in listed):
        return {**row, 'error': 'CUSTOM_LIST_RULES_REQUIRED'}
    client = Client(timeout=8, retries=1, allowed_host=urlsplit(url).hostname)
    try:
        parsed = None
        for index, candidate in enumerate(listed[:3]):
            detail = client.get(candidate['detail_url'])
            (root / code / f'detail-attempt-{index}.html').write_bytes(detail)
            try:
                parsed = parse_detail(detail, client.last_response['url'], rules)
                break
            except ValueError:
                # A denied/deleted article remains failed; try a different public record, never bypass it.
                continue
        if parsed is None:
            raise ValueError('No accessible sample detail')
        (root / code / 'detail.html').write_bytes(detail)
        return {**row, 'status': 'VERIFIED_SAMPLE', 'rules': rules, 'sample_count': len(listed),
                'detail_url': client.last_response['url'], 'detail_chars': len(parsed['content'])}
    except Exception as error:
        return {**row, 'error': type(error).__name__}
    finally:
        client.close()


def main():
    """Verify the established audit artifact; write reviewable proposals, never apply database changes."""
    root = Path('crawler_evidence/agent-upgrade')
    rows = json.loads((root / 'audit.json').read_text(encoding='utf8'))
    with ThreadPoolExecutor(max_workers=3) as workers:
        verified = list(workers.map(lambda row: verify(row, root), rows))
    atomic_json(root / 'verified_sources.json', verified)
    print(json.dumps([{k: r.get(k) for k in ('code', 'status', 'error', 'sample_count')}
                      for r in verified], ensure_ascii=False))


if __name__ == '__main__':
    main()
