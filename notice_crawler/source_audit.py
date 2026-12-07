"""Read-only official source discovery; never register unverified parsing rules or import notices."""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

from .crawler import Client, atomic_json


def notice_links(html, homepage):
    """Return same-host HTTPS notice links actually present in html at homepage; no URL guessing."""
    host = urlsplit(homepage).hostname
    result = []
    for anchor in BeautifulSoup(html, 'html.parser').select('a[href]'):
        label = anchor.get_text(' ', strip=True) or anchor.get('title', '')
        if not any(word in label for word in ('通知', '公告')) and 'tzgg' not in anchor['href'].lower():
            continue
        url = urljoin(homepage, anchor['href'])
        parts = urlsplit(url)
        if '/info/' in parts.path or 'news.NewsContentUrl' in parts.query:
            continue
        if parts.scheme == 'https' and parts.hostname == host and not parts.username and parts.port in (None, 443):
            if url not in result:
                result.append(url)
    return result


def inspect(college, output):
    """Inspect one official college and save public evidence under output; return status without credentials.

    college contains code/name/official_url. Network or robots failures become pending records,
    never successful sources. Returns a JSON-compatible audit record; does not write to Java.
    """
    url = college['official_url']
    host = urlsplit(url).hostname
    record = {**college, 'checked_at': datetime.now(timezone.utc).isoformat(),
              'status': 'PENDING', 'notice_entries': [], 'error': None}
    if not host or not host.endswith('.aust.edu.cn') or urlsplit(url).scheme != 'https':
        return {**record, 'error': 'INVALID_OFFICIAL_ORIGIN'}
    client = Client(timeout=6, retries=0, allowed_host=host)
    try:
        html = client.get(url).decode('utf-8', errors='replace')
        links = notice_links(html, client.last_response['url'])
        record['notice_entries'] = links
        record['status'] = 'ENTRY_DISCOVERED' if links else 'PENDING'
        directory = output / college['code']
        directory.mkdir(parents=True, exist_ok=True)
        (directory / 'homepage.html').write_text(html, encoding='utf8')
        # A link on the homepage is evidence of an entry, not proof its list parser works.
        if links:
            listing = client.get(links[0]).decode('utf-8', errors='replace')
            (directory / 'list.html').write_text(listing, encoding='utf8')
            record['verified_list_url'] = client.last_response['url']
            record['status'] = 'LIST_FETCHED_RULES_PENDING'
    except Exception as error:
        record['error'] = type(error).__name__
    finally:
        client.close()
    return record


def main():
    """Audit a supplied public college export using three independent hosts; write evidence and JSON only."""
    parser = argparse.ArgumentParser()
    parser.add_argument('--colleges', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads(args.colleges.read_text(encoding='utf-8-sig'))
    args.output.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as workers:
        records = list(workers.map(lambda row: inspect(row, args.output), rows))
    atomic_json(args.output / 'audit.json', records)
    print(json.dumps([{key: row.get(key) for key in ('code', 'status', 'error', 'verified_list_url')}
                      for row in records], ensure_ascii=False))


if __name__ == '__main__':
    main()
