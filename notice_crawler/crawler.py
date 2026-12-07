"""Independent collector; site selectors must be verified before production use."""
import argparse
import hashlib
import json
import logging
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qs, urlencode, urlunsplit, parse_qsl
from urllib.robotparser import RobotFileParser
import requests
from bs4 import BeautifulSoup

LOG = logging.getLogger(__name__)

class Client:
    def __init__(self, proxy=None, timeout=15, retries=2, interval=1, robots_cache=None, robots_ttl=21600, allowed_host=None):
        """Create a session and read cache. proxy is an optional proxy URL; timeout, interval,
        and robots_ttl are seconds; retries bounds transient retries; robots_cache is the cache
        path; allowed_host, when given, restricts all document requests to that HTTPS host.
        """
        if timeout <= 0 or retries < 0 or robots_ttl <= 0:
            raise ValueError('Invalid timeout, retries or robots TTL')
        self.allowed_host = allowed_host
        self.session = requests.Session()
        self.session.trust_env = False
        self.session.headers['User-Agent'] = 'AustAI-NoticeCollector/0.1'
        if proxy:
            if urlsplit(proxy).scheme not in ('http', 'https', 'socks5', 'socks5h'):
                raise ValueError('Unsupported proxy scheme')
            self.session.proxies.update(http=proxy, https=proxy)
        self.timeout, self.retries = timeout, retries
        self.interval, self.last = max(1, interval), 0
        self.robots = {}
        self.cache_path = Path(robots_cache) if robots_cache else None
        self.robots_ttl = robots_ttl
        self.last_response = None
        if self.cache_path and self.cache_path.exists():
            try:
                self.robots = json.loads(self.cache_path.read_text(encoding='utf8'))
            except (ValueError, OSError):
                LOG.warning('Invalid robots cache; refetch required')

    def close(self):
        """Close pooled connections; returns None."""
        self.session.close()

    def raw(self, url):
        """GET url with bounded transient retries; return response or preserve request exception."""
        for attempt in range(self.retries + 1):
            time.sleep(max(0, self.interval - (time.monotonic() - self.last)))
            self.last = time.monotonic()
            try:
                r = self.session.get(url, timeout=self.timeout, allow_redirects=False)
                LOG.info('GET %s HTTP %s', urlsplit(url).hostname, r.status_code)
                if r.status_code in (429, 500, 502, 503, 504) and attempt < self.retries:
                    time.sleep(2 ** attempt)
                    continue
                return r
            except requests.exceptions.SSLError:
                raise
            except (requests.exceptions.Timeout, requests.exceptions.ConnectionError):
                if attempt == self.retries:
                    raise
                time.sleep(2 ** attempt)

    def check_robots(self, url):
        """Check url against fresh cached robots rules; network failure raises, denial is PermissionError."""
        parts = urlsplit(url)
        if parts.scheme not in ('http', 'https'):
            raise ValueError('Unsupported URL scheme')
        origin = f'{parts.scheme}://{parts.netloc}'
        entry = self.robots.get(origin)
        if not entry or not 0 <= time.time() - entry['fetched_at'] < self.robots_ttl:
            r = self.raw(origin + '/robots.txt')
            if r.status_code in (404, 410):
                rules = []
            elif r.status_code in (401, 403):
                rules = ['User-agent: *', 'Disallow: /']
            elif r.status_code == 200 and '<html' not in r.text.lower():
                rules = r.text.splitlines()
            else:
                raise RuntimeError(f'robots unavailable or invalid: HTTP {r.status_code}')
            entry = dict(fetched_at=time.time(), status=r.status_code, rules=rules)
            self.robots[origin] = entry
            if self.cache_path:
                atomic_json(self.cache_path, self.robots)
        rp = RobotFileParser(); rp.parse(entry['rules'])
        allowed = rp.can_fetch('AustAI-NoticeCollector', url)
        LOG.info('robots %s status=%s fetched_at=%s allowed=%s', origin, entry['status'], entry['fetched_at'], allowed)
        if not allowed:
            raise PermissionError('robots disallows ' + url)
        rate = rp.request_rate('AustAI-NoticeCollector')
        self.interval = max(self.interval, rp.crawl_delay('AustAI-NoticeCollector') or 1,
                            rate.seconds / rate.requests if rate else 1)

    def get(self, url):
        """GET url with per-hop robots checks and at most five redirects; return HTML bytes."""
        history = []
        for hop in range(6):
            parts = urlsplit(url)
            if parts.username is not None or (
                self.allowed_host is not None
                and (parts.scheme != 'https' or parts.hostname != self.allowed_host
                     or parts.port not in (None, 443))
            ):
                raise PermissionError('URL outside configured public source')
            self.check_robots(url)
            r = self.raw(url)
            history.append(dict(url=url, status=r.status_code))
            if r.status_code in (301,302,303,307,308):
                target = urljoin(url, r.headers.get('Location', ''))
                if target == url or (urlsplit(url).scheme == 'https' and urlsplit(target).scheme != 'https'):
                    raise RuntimeError('Invalid or insecure redirect')
                url = target
                continue
            r.raise_for_status()
            self.last_response = dict(url=url, status=r.status_code, history=history)
            return r.content
        raise RuntimeError('Redirect limit exceeded')


def atomic_json(path, value):
    """Atomically persist JSON value at path; creates parent directory and replaces old checkpoint."""
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + '.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf8')
    temp.replace(path)


def canonical_url(url):
    """Normalize URL syntax without inferring equivalence between unrelated numeric IDs."""
    p = urlsplit(url)
    return urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path, urlencode(sorted(parse_qsl(p.query, keep_blank_values=True))), ''))


def html_document(html, config):
    """Parse HTML bytes using the source's verified encoding when provided by config."""
    if isinstance(html, bytes) and config.get('encoding'):
        html = html.decode(config['encoding'])
    return BeautifulSoup(html, 'html.parser')


def parse_list(html, url, config):
    """Parse HTML bytes using supplied verified CSS config; return notices and next URL."""
    soup = html_document(html, config)
    notices = []
    for row in soup.select(config['row']):
        a = row if config['link'] == ':self' else row.select_one(config['link'])
        title_node = row.select_one(config['title']) if config.get('title') else a
        if not a or not a.get('href') or not title_node:
            continue
        title = title_node.get(config['title_attribute'], '').strip() if config.get('title_attribute') else ''
        title = title or title_node.get_text(' ', strip=True)
        if not title:
            continue
        detail = urljoin(url, a['href'])
        parts = urlsplit(detail)
        if parts.scheme not in ('http', 'https'):
            continue
        if config.get('same_host_only') and (parts.scheme != 'https'
                or parts.hostname != urlsplit(url).hostname
                or parts.username is not None or parts.port not in (None, 443)):
            continue
        date = row.select_one(config['date']) if config.get('date') else None
        date_text = date.get_text(' ', strip=True) if date else ''
        match = re.search(config.get('date_pattern', r'(?P<year>\d{4})[-/](?P<month>\d{1,2})[-/](?P<day>\d{1,2})'), date_text)
        published = '-'.join(match.group(k).zfill(2) for k in ('year', 'month', 'day')) if match else None
        query = parse_qs(parts.query)
        notices.append(dict(title=title, publish_date=published,
            source=config.get('source_name', '安徽理工大学创新创业学院'), detail_url=detail,
            notice_id=query.get('wbnewsid', [None])[0], category=config.get('category', '竞赛通知'),
            fetched_at=datetime.now(timezone.utc).isoformat(), body=None, detail_error=None,
            canonical_url=canonical_url(detail), content=None, attachments=[], deadline=None,
            content_hash=None, crawl_status='listed'))
        if config.get('source_code'):
            notices[-1]['source_code'] = config['source_code']
    nxt = soup.select_one(config['next']) if config.get('next') else None
    next_url = urljoin(url, nxt['href']) if nxt and nxt.get('href') else None
    if next_url and urlsplit(next_url).netloc != urlsplit(url).netloc:
        raise ValueError('Cross-origin pagination rejected')
    return notices, next_url


def parse_detail(html, url, config):
    """Extract body, explicit attachment links and time mentions from configured HTML container."""
    soup = html_document(html, config)
    body = soup.select_one(config['body'])
    if body is None:
        raise ValueError('Verified body selector did not match')
    links = [{'name': a.get_text(' ', strip=True), 'url': urljoin(url, a['href'])}
             for a in body.select('a[href]')
             if urlsplit(urljoin(url, a['href'])).scheme in ('http', 'https')]
    attachments = [{'name': a.get_text(' ', strip=True), 'url': urljoin(url, a['href'])}
                   for a in soup.select(config['attachments']) if a.get('href')
                   and urlsplit(urljoin(url, a['href'])).scheme in ('http', 'https')]
    attachments.extend(body_media(body, url, config))
    if config.get('table_cells'):
        for row in body.select('tr'):
            cells = row.find_all(['td', 'th'], recursive=False)
            if cells and row.parent is not None:
                row.replace_with('\n' + ' | '.join(cell.get_text(' ', strip=True) for cell in cells) + '\n')
    for block in body.find_all(['p', 'div', 'li', 'tr', 'br']):
        block.insert_after('\n')
    text = '\n'.join(line.strip() for line in body.get_text('', strip=False).splitlines() if line.strip())
    if not text and not attachments:
        raise ValueError('Empty body')
    identity = re.search(r'_jsq_\(\s*(\d+)\s*,\s*[\'"]/content\.jsp[\'"]\s*,\s*(\d+)\s*,\s*(\d+)\s*\)', str(soup))
    metadata = {}
    if config.get('detail_date'):
        # Some official lists omit the year. Only the detail's explicitly configured date supplies it.
        date_node = soup.select_one(config['detail_date'])
        match = re.search(r'(?P<year>\d{4})[-/年](?P<month>\d{1,2})[-/月](?P<day>\d{1,2})',
                          date_node.get_text(' ', strip=True) if date_node else '')
        if not match:
            raise ValueError('Verified publication date not found')
        published = datetime(*(int(match.group(k)) for k in ('year', 'month', 'day'))).date()
        metadata['publish_date'] = published.isoformat()
    if identity:
        tree, news, owner = identity.groups()
        metadata.update(notice_id=news, verified_identity=f'{urlsplit(url).netloc}:{owner}:{news}')
    for match in re.finditer(r'https?://[^\s<>]+', text):
        candidate = match.group().rstrip('。，；')
        if 'pan.baidu.com/' in candidate:
            attachments.append(dict(name='正文附件下载链接', url=candidate))
    return dict(**metadata, body=text, body_hash=hashlib.sha256(text.encode()).hexdigest(), content=text, content_hash=hashlib.sha256(text.encode()).hexdigest(), canonical_url=canonical_url(url), crawl_status="complete", attachments=attachments,
        registration_links=[x for x in links if '报名' in x['name']], links=links,
        time_mentions=re.findall(r'\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{1,2}-\d{1,2}', text))


def body_media(body, url, config):
    """Return official same-origin media explicitly embedded in body for url, without fetching it."""
    if not config.get('body_media'):
        return []
    candidates = [(node.get('alt') or '公告图片', node['src']) for node in body.select('img[src]')]
    for script in body.select('script'):
        candidates.extend(('公告 PDF', path) for path in re.findall(
            r'showVsbpdfIframe\(\s*"(/(?:virtual_attach_file\.vsb|system/resource/virtual_resource_file\.jsp)\?[^"<>]+)"', script.string or '')
            if parse_qs(urlsplit(path).query).get('e') == ['.pdf'])
        video = script.get('vurl', '')
        video_url = urlsplit(video)
        if script.get('name') == '_videourl' and video_url.path == '/system/resource/virtual_resource_file.jsp' \
                and parse_qs(video_url.query).get('e') == ['.mp4']:
            candidates.append(('公告视频', video))
    media = []
    for name, path in candidates:
        link = urljoin(url, path)
        parts = urlsplit(link)
        if (parts.scheme == 'https' and parts.hostname == urlsplit(url).hostname
                and parts.username is None and parts.port in (None, 443)):
            media.append(dict(name=name, url=link))
    return media


def collect(client, url, config, max_pages=2, details=False, checkpoint=None, resume=False):
    """Collect up to max_pages total; checkpoint saves each completed page, resume retries failed page."""
    signature = dict(start=url, config=config, details=details)
    state = dict(signature=signature, next=url, visited=[], fingerprints=[], data=[], stats=dict(pages=0, details=0, failed_pages=0, errors=[]))
    if resume and checkpoint and Path(checkpoint).exists():
        state = json.loads(Path(checkpoint).read_text(encoding='utf8'))
        if state['signature'] != signature:
            raise ValueError('Checkpoint configuration differs')
    data, stats = state['data'], state['stats']
    stats['errors'] = [
        entry if entry.get('stage') in ('list', 'detail') else {'error': 'PriorCrawlFailure'}
        for entry in stats['errors']
    ]
    for record in data:
        if record.get('detail_error') and not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', record['detail_error']):
            record['detail_error'] = 'PriorDetailFailure'
    seen = {n.get('verified_identity', n['canonical_url']) for n in data}
    seen_urls = {canonical_url(n['detail_url']) for n in data}
    stop_reason = state.get('stop_reason', 'page_budget' if state['next'] else 'unknown')
    url = state['next']
    while url and url not in state['visited'] and stats['pages'] < max_pages:
        try:
            rows, nxt = parse_list(client.get(url), url, config)
        except Exception as exc:
            stats['failed_pages'] += 1
            stats['errors'].append(dict(stage='list', error=type(exc).__name__))
            stop_reason = 'list_failed'
            if checkpoint: atomic_json(checkpoint, state)
            break
        fingerprint = hashlib.sha256(json.dumps([n['canonical_url'] for n in rows]).encode()).hexdigest()
        if not rows:
            stop_reason = 'empty_page'
            break
        loop = nxt and (nxt == url or nxt in state['visited'])
        if fingerprint in state['fingerprints'] and (loop or not nxt):
            stop_reason = 'pagination_loop' if loop else 'repeated_terminal_page'
            break
        for notice in rows:
            key = notice['canonical_url']
            if key in seen_urls:
                continue
            seen_urls.add(key)
            if details:
                try:
                    html = client.get(notice['detail_url'])
                    response = getattr(client, 'last_response', None)
                    final = response['url'] if isinstance(response, dict) else notice['detail_url']
                    notice.update(parse_detail(html, final, config))
                    if notice.get('verified_identity', notice['canonical_url']) in seen: continue
                    notice['fetched_at'] = datetime.now(timezone.utc).isoformat()
                    stats['details'] += 1
                except Exception as exc:
                    notice['detail_error'] = type(exc).__name__
                    notice['crawl_status'] = 'detail_failed'
                    stats['errors'].append(dict(stage='detail', error=type(exc).__name__))
            seen.add(notice.get('verified_identity', notice['canonical_url'])); data.append(notice)
        stats['pages'] += 1
        stats['notices'] = len(data)
        state['visited'].append(url); state['fingerprints'].append(fingerprint)
        if loop:
            stop_reason = 'pagination_loop'
            state['next'] = nxt
            break
        url = nxt
        stop_reason = 'page_budget' if url else 'end_of_list'
        state['stop_reason'] = stop_reason
        state['next'] = url
        if checkpoint: atomic_json(checkpoint, state)
    stats['notices'] = len(data)
    state['stop_reason'] = stats['stop_reason'] = stop_reason
    stats['remaining_url'] = state['next']
    stats['detail_failures'] = sum(n['crawl_status'] == 'detail_failed' for n in data)
    if checkpoint: atomic_json(checkpoint, state)
    return data, stats


def retry_failed(client, data, config):
    """Retry each failed notice in data once using client/config; mutate records and return attempt counts."""
    stats = dict(attempted=0, recovered=0, errors=[])
    for notice in data:
        if notice['crawl_status'] != 'detail_failed': continue
        stats['attempted'] += 1
        try:
            html = client.get(notice['detail_url'])
            notice.update(parse_detail(html, client.last_response['url'], config))
            notice['fetched_at'] = datetime.now(timezone.utc).isoformat()
            notice['detail_error'] = None
            stats['recovered'] += 1
        except Exception as exc:
            notice['detail_error'] = type(exc).__name__
            stats['errors'].append(dict(stage='detail', error=type(exc).__name__))
    stats['detail_failures'] = sum(n['crawl_status'] == 'detail_failed' for n in data)
    stats['notices'] = len(data)
    return stats


def export(data, stats, output, *, stats_filename='run.json'):
    """Export data and stats under output; stats_filename names the crawl summary."""
    output = Path(output); output.mkdir(parents=True, exist_ok=True)
    (output/'notices.json').write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf8')
    (output/'notices.jsonl').write_text(''.join(json.dumps(n, ensure_ascii=False)+'\n' for n in data), encoding='utf8')
    atomic_json(output / stats_filename, stats)


def main():
    """Parse CLI options, collect/export and return nonzero when collection is incomplete."""
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--url', default='https://cxcy.aust.edu.cn/jstz.htm', help='List URL')
    p.add_argument('--selectors', default=str(Path(__file__).with_name('selectors.json')), help='JSON file with verified row/link/date/next/body/attachments selectors')
    p.add_argument('--max-pages', type=int, default=2)
    p.add_argument('--details', action='store_true')
    p.add_argument('--proxy', help='Explicit proxy URL or host:port with --proxy-mode')
    p.add_argument('--proxy-mode', choices=['direct','http','https','socks5','socks5h'])
    p.add_argument('--robots-cache', default='crawler_output/robots_cache.json')
    p.add_argument('--checkpoint', default='crawler_output/checkpoint.json')
    p.add_argument('--resume', action='store_true')
    p.add_argument('--retry-failed', help='Existing notices.json: retry only failed details, without pagination')
    p.add_argument('--timeout', type=float, default=15)
    p.add_argument('--output', default='crawler_output')
    a = p.parse_args()
    if a.max_pages < 1 or a.timeout <= 0: p.error('max-pages and timeout must be positive')
    logging.basicConfig(level=logging.INFO)
    config = json.loads(Path(a.selectors).read_text(encoding='utf-8-sig'))
    proxy = a.proxy
    if a.proxy_mode == 'direct':
        if proxy: p.error('direct mode cannot have proxy')
    elif a.proxy_mode:
        proxy = proxy or '127.0.0.1:7897'
        proxy = a.proxy_mode + '://' + proxy.split('://')[-1]
    client = Client(proxy, a.timeout, robots_cache=a.robots_cache)
    try:
        if a.retry_failed:
            data = json.loads(Path(a.retry_failed).read_text(encoding='utf8'))
            stats = retry_failed(client, data, config)
        else:
            data, stats = collect(client, a.url, config, a.max_pages, a.details, a.checkpoint, a.resume)
        export(data, stats, a.output)
        print(json.dumps(stats, ensure_ascii=False))
        return int(not data or stats['detail_failures'] or stats.get('stop_reason') not in ('end_of_list', 'page_budget'))
    finally:
        client.close()

if __name__ == '__main__':
    raise SystemExit(main())
