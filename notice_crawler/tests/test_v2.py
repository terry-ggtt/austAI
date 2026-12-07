"""Offline coverage for detail identity, transport and recoverable pagination."""
import json,time
from unittest.mock import Mock
from pathlib import Path
import pytest,requests
from notice_crawler.crawler import Client,parse_detail,collect,atomic_json
from notice_crawler.tests.test_crawler import CONFIG,URL,HTML


def detail_html(news='2007', attachment='/system/_content/download.jsp?test=1', suffix=''):
    return (
        f'''<script>_jsq_(1442, "/content.jsp", {news}, 1)</script>'''
        f'<article id="wenzhang"><div id="vsb_content{suffix}" class="v_news_content">'
        f'<p>用于测试公告身份、正文、附件和模版变化。</p><a href="{attachment}">测试附件</a></div></article>'
    )

@pytest.mark.parametrize('scheme',['http','https','socks5','socks5h'])
def test_proxy(scheme,monkeypatch):
    """scheme selects proxy transport; mock verifies Session uses TLS verification by default."""
    monkeypatch.setattr('notice_crawler.crawler.time.sleep',lambda _:None)
    c=Client(scheme+'://127.0.0.1:7897'); c.session.get=Mock(return_value=Mock(status_code=200))
    c.raw(URL)
    assert c.session.proxies['https']==scheme+'://127.0.0.1:7897'
    assert c.session.verify is True
    c.close()

def test_intermittent(monkeypatch):
    """Transient connection failure succeeds on bounded second attempt."""
    monkeypatch.setattr('notice_crawler.crawler.time.sleep',lambda _:None)
    c=Client(retries=1);c.session.get=Mock(side_effect=[requests.ConnectionError('reset'),Mock(status_code=200)])
    assert c.raw(URL).status_code==200
    assert c.session.get.call_count==2
    c.close()

def test_cache(tmp_path):
    """Fresh disk robots cache allows reuse; expired cache with network failure fails closed."""
    path=tmp_path/'robots.json';c=Client(robots_cache=path)
    c.raw=Mock(return_value=Mock(status_code=404));c.check_robots(URL)
    c2=Client(robots_cache=path);c2.raw=Mock(side_effect=requests.Timeout('offline'))
    c2.check_robots(URL);c2.raw.assert_not_called()
    c2.robots_ttl=0
    with pytest.raises(requests.Timeout):c2.check_robots(URL)
    c.close();c2.close()

def test_disallow():
    """Explicit robots denial is distinct from network errors."""
    c=Client();c.raw=Mock(return_value=Mock(status_code=200,text='User-agent: *\nDisallow: /'))
    with pytest.raises(PermissionError):c.get(URL)
    assert c.raw.call_count==1
    c.close()

@pytest.mark.parametrize('suffix', ['', '2', '4'])
def test_detail_template(suffix):
    result = parse_detail(detail_html(suffix=suffix), URL, CONFIG)
    assert result['notice_id'] == '2007'
    assert '用于测试公告身份' in result['content']
    assert len(result['content_hash']) == 64
    assert result['attachments'] == [{
        'name': '测试附件',
        'url': 'https://cxcy.aust.edu.cn/system/_content/download.jsp?test=1',
    }]

def test_resume(tmp_path):
    """A failed second page resumes there and preserves previously completed records."""
    checkpoint=tmp_path/'state.json'; c=Mock()
    c.get.side_effect=[HTML,requests.Timeout('page2')]
    data,stats=collect(c,URL,CONFIG,2,False,checkpoint)
    assert stats['pages']==1 and stats['failed_pages']==1
    c.get=Mock(return_value=HTML.replace(b'wbnewsid=2009',b'wbnewsid=3009'))
    data,stats=collect(c,URL,CONFIG,2,False,checkpoint,True)
    assert len(data)==3 and stats['pages']==2
    assert c.get.call_args.args[0].endswith('/4.htm')

def test_alias_identity():
    """Two list URLs sharing verified identity merge after detail resolution."""
    html='<div class="xinwen_list"><li id="line_a"><a href="/content.jsp?wbnewsid=2007">A</a></li><li id="line_b"><a href="/info/1442/2007.htm">A</a></li></div>'
    detail=detail_html()
    c=Mock();c.get.side_effect=[html,detail,detail]
    data,stats=collect(c,URL,CONFIG,1,True)
    assert len(data)==1 and data[0]['notice_id']=='2007'

def test_redirect_policy():
    """Redirect destination must pass its own robots check before fetching."""
    c=Client();c.check_robots=Mock(side_effect=[None,PermissionError('denied')])
    c.raw=Mock(return_value=Mock(status_code=302,headers={'Location':'/blocked'}))
    with pytest.raises(PermissionError):c.get(URL)
    assert c.raw.call_count==1
    c.close()

def test_interrupt_resume(tmp_path):
    """KeyboardInterrupt on page two leaves committed first page recoverable."""
    checkpoint=tmp_path/'state.json';c=Mock();c.get.side_effect=[HTML,KeyboardInterrupt()]
    with pytest.raises(KeyboardInterrupt): collect(c,URL,CONFIG,2,False,checkpoint)
    assert json.loads(checkpoint.read_text(encoding='utf8'))['stats']['pages']==1
    c.get=Mock(return_value=HTML.replace(b'wbnewsid=2009',b'wbnewsid=3009'))
    data,stats=collect(c,URL,CONFIG,2,False,checkpoint,True)
    assert len(data)==3 and stats['pages']==2

def test_no_numeric_guess():
    """A path number alone is not inferred as a verified news identity."""
    from notice_crawler.crawler import parse_list
    rows,_=parse_list('<div class="xinwen_list"><li id="line_a"><a href="/info/1/2007.htm">A</a></li></div>',URL,CONFIG)
    assert rows[0]['notice_id'] is None
    assert 'verified_identity' not in rows[0]

def test_retry_failed():
    """Only failed details are retried and original list fields survive successful repair."""
    from notice_crawler.crawler import retry_failed
    data=[dict(crawl_status='detail_failed',title='preserved',detail_url=URL,detail_error='old'),dict(crawl_status='complete')]
    c=Mock();c.get.return_value=detail_html();c.last_response={'url':URL}
    stats=retry_failed(c,data,CONFIG)
    assert stats['recovered']==1 and stats['detail_failures']==0
    assert data[0]['title']=='preserved' and data[0]['detail_error'] is None
    assert c.get.call_count==1


def test_duplicate_list_can_lead_to_new_notices():
    """Follow forward links across duplicate and pinned rows rather than guessing ordering."""
    first = (
        '<div class="xinwen_list"><li id="line_a"><a href="/pinned">置顶</a></li></div>'
        '<div class="p_next"><a href="/page2">下一页</a></div>'
    )
    second = first.replace('/page2', '/page3')
    third = first.replace(
        '</li></div>',
        '</li><li id="line_b"><a href="/older">旧公告已更新</a></li></div>',
    ).split('<div class="p_next">')[0]
    client = Mock()
    client.get.side_effect = [first, second, third]
    records, stats = collect(client, URL, CONFIG, 3)
    assert [row['title'] for row in records] == ['置顶', '旧公告已更新']
    assert stats['pages'] == 3 and stats['stop_reason'] == 'end_of_list'


def test_official_host_restriction():
    """Configured source policy blocks an external redirect before requesting its robots."""
    client = Client(allowed_host='cxcy.aust.edu.cn')
    client.check_robots = Mock()
    client.raw = Mock(return_value=Mock(status_code=302, headers={'Location': 'https://example.org/'}))
    try:
        with pytest.raises(PermissionError):
            client.get(URL)
        assert client.raw.call_count == client.check_robots.call_count == 1
    finally:
        client.close()
