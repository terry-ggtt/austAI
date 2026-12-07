"""Offline importer and incremental workflow tests; real persistence is tested in Java/PostgreSQL."""
import json
from unittest.mock import Mock
import pytest,requests
from notice_crawler.import_client import load_records, submit, publication_date
from notice_crawler.pipeline import run
TOKEN='synthetic-token-12345678901234567890'

@pytest.mark.parametrize('status',[400,401,409,500,503])
def test_http_failure(status,monkeypatch):
    """status failures are bounded and returned without leaking service credentials."""
    monkeypatch.setattr('notice_crawler.import_client.time.sleep',lambda _:None)
    s=Mock();s.post.return_value=Mock(status_code=status)
    r=submit([{}],'http://127.0.0.1:8081',TOKEN,retries=1,session=s)
    assert r[0]['status']=='failed';assert s.post.call_count==(2 if status>=500 else 1)
    assert TOKEN not in json.dumps(r)

def test_unknown_commit_retry(monkeypatch):
    """A timeout after possible commit retries identical data, accepting server's unchanged result."""
    monkeypatch.setattr('notice_crawler.import_client.time.sleep',lambda _:None)
    response=Mock(status_code=200);response.json.return_value={'received':1,'inserted':0,'updated':0,'unchanged':1,'failed':0,'attachments':0}
    s=Mock();s.post.side_effect=[requests.Timeout(),response]
    r=submit([{'title':'中文'}],'http://localhost',TOKEN,session=s)
    assert r[0]['unchanged']==1 and r[0]['attempts']==2
    assert s.post.call_args_list[0].kwargs['json']==s.post.call_args_list[1].kwargs['json']

@pytest.mark.parametrize('content',['{}','[{}]','not json'])
def test_invalid_file(content,tmp_path):
    """Malformed content fails validation before network writes."""
    p=tmp_path/'bad.json';p.write_text(content,encoding='utf8')
    with pytest.raises(ValueError):load_records(p)

@pytest.fixture
def complete_notice():
    return {
        'title': '合成竞赛通知', 'source': '安徽理工大学创新创业学院',
        'detail_url': 'https://cxcy.aust.edu.cn/info/1/2000.htm', 'notice_id': '2000',
        'canonical_url': 'https://cxcy.aust.edu.cn/info/1/2000.htm',
        'fetched_at': '2026-03-30T08:00:00+00:00',
        'content': '报名方式见正文。', 'publish_date': '2026-03-30',
        'crawl_status': 'complete', 'attachments': [],
    }


def test_history_formats(tmp_path, complete_notice):
    array = tmp_path / 'notices.json'
    lines = tmp_path / 'notices.jsonl'
    array.write_text(json.dumps([complete_notice]), encoding='utf8')
    lines.write_text(json.dumps(complete_notice) + '\n', encoding='utf8')
    loaded = load_records(array)
    assert loaded == load_records(lines)
    assert len(loaded) == 1 and loaded[0]['completeSnapshot']

def test_pipeline_repeated(tmp_path, monkeypatch, complete_notice):
    """Repeated runs isolate checkpoint paths and persist separate success logs."""
    collect=Mock(return_value=([complete_notice],{'pages':1,'errors':[],'detail_failures':0,'stop_reason':'end_of_list'}));monkeypatch.setattr('notice_crawler.pipeline.collect',collect)
    monkeypatch.setattr('notice_crawler.pipeline.submit',Mock(return_value=[{'status':'success','inserted':0,'updated':0,'unchanged':1}]))
    monkeypatch.setattr('notice_crawler.pipeline.record_scan', Mock(return_value=True))
    a=run('http://localhost',None,2,tmp_path,TOKEN);b=run('http://localhost',None,2,tmp_path,TOKEN)
    assert a['run_id']!=b['run_id'] and a['unchanged_count']==1 and b['status']=='success'
    assert collect.call_args_list[0].args[-1]!=collect.call_args_list[1].args[-1]
    assert len(list(tmp_path.glob('*/run.json')))==2

def test_overlap(tmp_path):
    """Existing lock rejects overlapping work without removing another task's lock."""
    (tmp_path/'pipeline.lock').write_text('another pid')
    with pytest.raises(FileExistsError):run('http://localhost',None,2,tmp_path,TOKEN)
    assert (tmp_path/'pipeline.lock').exists()

def test_crawl_failure(tmp_path,monkeypatch):
    """Crawler failure is reported independently and never submits an empty import."""
    monkeypatch.setattr('notice_crawler.pipeline.collect',Mock(return_value=([],{'pages':0,'errors':[{'error':'TLS'}],'detail_failures':0,'stop_reason':'list_failed'})))
    submit_mock=Mock();monkeypatch.setattr('notice_crawler.pipeline.submit',submit_mock)
    result=run('http://localhost',None,2,tmp_path,TOKEN)
    assert result['status']=='crawl_failed';submit_mock.assert_not_called()

def test_database_failure(monkeypatch):
    """A Java storage error is explicitly identified as database failure, not crawler failure."""
    monkeypatch.setattr('notice_crawler.import_client.time.sleep',lambda _:None)
    response=Mock(status_code=503);response.json.return_value={'code':'STORAGE_UNAVAILABLE'}
    s=Mock();s.post.return_value=response
    result=submit([{}],'http://localhost',TOKEN,retries=0,session=s)
    assert result[0]['stage']=='database' and result[0]['http_status']==503

def test_unknown_response():
    """Malformed success response preserves unknown-commit semantics for safe rerun."""
    response=Mock(status_code=200);response.json.side_effect=ValueError('bad JSON')
    s=Mock();s.post.return_value=response
    assert submit([{}],'http://localhost',TOKEN,session=s)[0]['status']=='unknown'


@pytest.mark.parametrize('value,expected', [
    (None, None), ('unknown', None), ('2026-02-30', None),
    ('2026/2/3', '2026-02-03'), ('2024-02-29', '2024-02-29'),
])
def test_publication_date(value, expected):
    """Crawler date input becomes the expected calendar date or null."""
    assert publication_date(value) == expected


def test_resume_pipeline(tmp_path, monkeypatch):
    """A failed list page and detail recover from the existing run under tmp_path."""
    detail = '<div id="wenzhang"><div class="v_news_content">公告正文</div></div>'
    first = (
        '<div class="xinwen_list"><li id="line_a"><a href="/one">第一条</a></li></div>'
        '<div class="p_next"><a href="/two">下一页</a></div>'
    )
    second = '<div class="xinwen_list"><li id="line_b"><a href="/other">第二条</a></li></div>'
    first_client, resume_client = Mock(), Mock()
    first_client.get.side_effect = [first, requests.Timeout('private-value'), requests.Timeout()]
    resume_client.get.side_effect = [second, detail, detail]
    def fetch(url):
        """Return the fixture for url and simulate its effective response URL."""
        resume_client.last_response = {'url': url}
        return second if url.endswith('/two') else detail

    resume_client.get.side_effect = fetch
    monkeypatch.setattr('notice_crawler.pipeline.Client', Mock(side_effect=[first_client, resume_client]))
    write = Mock(side_effect=lambda records, *_: [{
        'status': 'success', 'inserted': len(records), 'updated': 0, 'unchanged': 0,
    }])
    report_scan = Mock(return_value=True)
    monkeypatch.setattr('notice_crawler.pipeline.submit', write)
    monkeypatch.setattr('notice_crawler.pipeline.record_scan', report_scan)
    a = run('http://localhost', None, 2, tmp_path, TOKEN)
    assert a['status'] == 'partial' and a['scanned_pages'] == 1
    assert 'private-value' not in json.dumps(a)
    report_scan.assert_not_called()

    b = run('http://localhost', None, 2, tmp_path, TOKEN, resume=a['run_id'])
    assert b['run_id'] == a['run_id'] and b['status'] == 'success' and b['full_scan']
    assert b['scanned_pages'] == 2 and b['failed_count'] == 0
    assert resume_client.get.call_args_list[0].args[0].endswith('/two')
    assert all(item['completeSnapshot'] for item in write.call_args.args[0])
    report_scan.assert_called_once_with('http://localhost', TOKEN, 'aust_cxcy', a['started_at'], True)
