"""Validate local crawler snapshots and submit retry-safe batches to the Java service."""
import argparse
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit
from datetime import datetime
import requests


def load_records(path):
    """Read JSON array or JSONL at path; return validated wire DTOs, raising ValueError before any import."""
    path=Path(path)
    if path.suffix.lower()=='.jsonl':
        records=[json.loads(line) for line in path.read_text(encoding='utf-8-sig').splitlines() if line.strip()]
    else:
        records=json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(records,list): raise ValueError('Input must be a JSON array or JSONL records')
    return [to_wire(record,index) for index,record in enumerate(records)]


def publication_date(value):
    """Return a normalized ISO date for the crawler's date text, or None if missing or invalid."""
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r'(\d{4})[-/](\d{1,2})[-/](\d{1,2})', value.strip())
    if not match:
        return None
    try:
        return datetime(*map(int, match.groups())).date().isoformat()
    except ValueError:
        return None


def to_wire(record,index=0):
    """Map crawler record and diagnostic index to Java DTO; validate essentials without duplicating persistence rules."""
    if not isinstance(record,dict): raise ValueError(f'Record {index}: expected object')
    for field in ('title','detail_url','canonical_url','fetched_at','crawl_status'):
        if not isinstance(record.get(field),str) or not record[field].strip():raise ValueError(f'Record {index}: missing {field}')
    if len(record['title'])>1000: raise ValueError(f'Record {index}: title too long')
    dt=datetime.fromisoformat(record['fetched_at'].replace('Z','+00:00'))
    if dt.tzinfo is None:raise ValueError(f'Record {index}: fetched_at requires timezone')
    links=record.get('attachments',[])
    if not isinstance(links,list):raise ValueError(f'Record {index}: attachments must be a list')
    for url in [record['detail_url'],record['canonical_url']]+[a.get('url','') for a in links if isinstance(a,dict)]:
        parsed=urlsplit(url)
        if parsed.scheme not in ('http','https') or not parsed.hostname or parsed.username or len(url)>2000:raise ValueError(f'Record {index}: invalid URL')
    if any(not isinstance(a,dict) or not isinstance(a.get('url'),str) for a in links):raise ValueError(f'Record {index}: invalid attachment')
    content=record.get('content')
    if content is not None and not isinstance(content,str):raise ValueError(f'Record {index}: content must be text')
    return dict(sourceCode=record.get('source_code','aust_cxcy'),verifiedIdentity=record.get('verified_identity'),title=record['title'],category=record.get('category'),sourceName=record.get('source'),publishDate=publication_date(record.get('publish_date')),detailUrl=record['detail_url'],canonicalUrl=record['canonical_url'],content=content,crawlStatus=record['crawl_status'],fetchedAt=record['fetched_at'],completeSnapshot=record['crawl_status']=='complete' and (bool(content and content.strip()) or bool(links) and content == '') and 'attachments' in record,attachments=[dict(name=a.get('name',''),url=a['url']) for a in links])


def validate_target(base_url, token):
    """Validate the Java base_url and injected token without exposing either value."""
    parsed=urlsplit(base_url)
    if parsed.scheme not in ('https','http') or parsed.username or parsed.password or not parsed.hostname:raise ValueError('Invalid Java URL')
    if parsed.scheme=='http' and parsed.hostname not in ('localhost','127.0.0.1','::1'):raise ValueError('Remote import requires HTTPS')
    if not token or len(token)<32:raise ValueError('Set AUST_NOTICE_IMPORT_TOKEN (at least 32 characters)')


def record_scan(base_url, token, source_code, observed_at, full):
    """Report the scan start observed_at and full coverage for source_code via the Java base_url.

    The service token stays in the header. Returns True on acknowledgement, False on failure;
    a lost response can be retried with the same scan metadata.
    """
    validate_target(base_url, token)
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.post(
                base_url.rstrip('/') + '/internal/v1/notices/scan-completion',
                json={'sourceCode': source_code, 'observedAt': observed_at, 'full': full},
                headers={'Authorization': 'Bearer ' + token},
                timeout=20,
                allow_redirects=False,
            )
            return response.status_code == 204
    except requests.RequestException:
        return False


def submit(records,base_url,token,batch_size=50,timeout=20,retries=2,session=None):
    """Submit records to authenticated base_url in bounded batches; return reports, safely retrying ambiguous commits.

    token is never logged; batch_size<=100; timeout is seconds; retries bounds transient retries;
    optional session supports offline tests. Terminal failure stops later batches.
    """
    if not 1<=batch_size<=100 or retries<0 or timeout<=0:raise ValueError('Invalid batch/retry/timeout')
    validate_target(base_url, token)
    own=session is None;session=session or requests.Session();session.trust_env=False
    reports=[]
    try:
        for offset in range(0,len(records),batch_size):
            batch=records[offset:offset+batch_size]
            for attempt in range(retries+1):
                try:
                    response=session.post(base_url.rstrip('/')+'/internal/v1/notices/import',json={'notices':batch},headers={'Authorization':'Bearer '+token},timeout=timeout,allow_redirects=False)
                    if response.status_code in (429,500,502,503,504) and attempt<retries:
                        time.sleep(2**attempt);continue
                    if response.status_code!=200:
                        try:
                            error_body=response.json()
                            code=error_body.get('code') if isinstance(error_body,dict) else None
                        except ValueError:
                            code=None
                        safe_code=code if code in ('STORAGE_UNAVAILABLE','INVALID_REQUEST','INVALID_IMPORT_TOKEN','PAYLOAD_TOO_LARGE','HTTPS_REQUIRED') else None
                        reports.append(dict(offset=offset,status='failed',http_status=response.status_code,records=len(batch),code=safe_code,stage='database' if safe_code=='STORAGE_UNAVAILABLE' else 'import_api'));return reports
                    try:
                        result=response.json()
                    except ValueError:
                        result=None
                    if not isinstance(result,dict) or result.get('received')!=len(batch):
                        reports.append(dict(offset=offset,status='unknown',stage='import_api',error='Invalid response; commit may have succeeded',records=len(batch)));return reports
                    reports.append(dict(offset=offset,status='success',attempts=attempt+1,**result));break
                except requests.exceptions.SSLError:
                    reports.append(dict(offset=offset,status='failed',error='TLS verification/handshake failed',records=len(batch)));return reports
                except (requests.Timeout,requests.ConnectionError):
                    if attempt==retries:
                        reports.append(dict(offset=offset,status='unknown',error='Network failure; commit may have succeeded',records=len(batch)));return reports
                    time.sleep(2**attempt)
    finally:
        if own:session.close()
    return reports


def main():
    """CLI loads complete input before writes, optionally dry-runs, and writes safe batch reports; returns exit status."""
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',required=True);p.add_argument('--base-url',default='http://127.0.0.1:8081')
    p.add_argument('--batch-size',type=int,default=50);p.add_argument('--timeout',type=float,default=20)
    p.add_argument('--dry-run',action='store_true');p.add_argument('--report',default='crawler_output/import-report.json')
    a=p.parse_args()
    try:
        records=load_records(a.input)
        result=dict(records=len(records),dry_run=a.dry_run,batches=[] if a.dry_run else submit(records,a.base_url,os.environ.get('AUST_NOTICE_IMPORT_TOKEN'),a.batch_size,a.timeout))
        out=Path(a.report);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
        print(json.dumps(result,ensure_ascii=True));return int(any(r['status']!='success' for r in result['batches']))
    except (ValueError,OSError) as exc:
        print(type(exc).__name__+': invalid input/configuration or inaccessible file');return 1

if __name__=='__main__':raise SystemExit(main())
