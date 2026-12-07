"""Offline tests use synthetic HTML matching the configured selectors."""
import json
from pathlib import Path
from unittest.mock import Mock
import pytest
import requests
from notice_crawler.crawler import Client, parse_list, parse_detail, collect, export
ROOT=Path(__file__).resolve().parents[2]
CONFIG=json.loads((ROOT/'notice_crawler/selectors.json').read_text(encoding='utf-8-sig'))
HTML = (
    '<div class="xinwen_list"><li id="line_1">'
    '<a href="/content.jsp?wbnewsid=2009">测试竞赛通知</a><span class="line2">2026-03-30</span></li>'
    '<li id="line_2"><a href="/content.jsp?wbnewsid=2010">测试竞赛补充通知</a></li></div>'
    '<div class="p_next"><a href="/jstz/4.htm">下一页</a></div>'
).encode()
URL='https://cxcy.aust.edu.cn/jstz/5.htm'

def test_list_template():
    rows,nxt=parse_list(HTML,URL,CONFIG)
    assert len(rows)==2
    assert rows[0]['title']=='测试竞赛通知'
    assert rows[0]['publish_date']=='2026-03-30'
    assert rows[0]['notice_id']=='2009'
    assert rows[0]['detail_url'].startswith('https://cxcy.aust.edu.cn/content.jsp?')
    assert nxt=='https://cxcy.aust.edu.cn/jstz/4.htm'

@pytest.mark.parametrize('html,count', [('',0),('<div class="xinwen_list"><li id="line_1"><a href="x">测试</a></li></div>',1),('<div class="xinwen_list"><li id="line_1"><a href="x"></a></li></div>',0)])
def test_missing(html,count):
    """Synthetic html and expected count cover empty title, missing date and empty page."""
    rows,_=parse_list(html,URL,CONFIG)
    assert len(rows)==count
    if rows: assert rows[0]['publish_date'] is None

@pytest.mark.parametrize('error',[requests.Timeout('timeout'),requests.ConnectionError(ConnectionResetError(10054,'reset')),requests.exceptions.SSLError('handshake')])
def test_network(error,monkeypatch):
    """Injected error must propagate after bounded attempts; monkeypatch avoids real waits."""
    monkeypatch.setattr('notice_crawler.crawler.time.sleep',lambda _: None)
    c=Client(retries=1);c.session.get=Mock(side_effect=error)
    with pytest.raises(type(error)):c.raw(URL)
    assert c.session.get.call_count==(1 if isinstance(error,requests.exceptions.SSLError) else 2)
    c.close()

def test_dedupe_detail_failure():
    """Repeated list pages deduplicate; inaccessible details retain original metadata."""
    c=Mock()
    c.get.side_effect=[HTML]+[requests.Timeout('detail')]*2+[HTML]
    rows,stats=collect(c,URL,CONFIG,2,True)
    assert len(rows)==2 and stats['pages']==1 and stats['details']==0
    assert all(r['body'] is None and r['detail_error'] for r in rows)

def test_synthetic_detail():
    """Synthetic detail validates configurable parsing, not the unverified site detail structure."""
    d=parse_detail('<article>2026年3月30日<a href="a.pdf">附件</a><a href="join">报名</a></article>',URL,{'body':'article','attachments':'a[href$=".pdf"]'})
    assert len(d['body_hash'])==64 and len(d['attachments'])==1 and len(d['registration_links'])==1

def test_export(tmp_path):
    """Temporary directory receives valid matching JSON and JSONL records."""
    rows,_=parse_list(HTML,URL,CONFIG);export(rows,{},tmp_path)
    assert json.loads((tmp_path/'notices.json').read_text(encoding='utf8'))==[json.loads(s) for s in (tmp_path/'notices.jsonl').read_text(encoding='utf8').splitlines()]
