"""Disposable PostgreSQL + real Java HTTP + Agent memory and captured official notice acceptance.

Run with ai-service/.venv/Scripts/python.exe -X utf8 deployment/verify_agent_upgrade.py.
Never connects to the working database or school APIs. The model transport is explicitly mocked.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time
import uuid

import httpx
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'ai-service'))
sys.path.insert(0, str(ROOT))
from app.config import Settings
from app.main import create_app
from notice_crawler.crawler import parse_list, parse_detail
from notice_crawler.import_client import to_wire


def command(args, *, env=None, data=None):
    """Run args with optional private env/stdin data; return stdout or raise without printing credentials."""
    result = subprocess.run(args, env=env, input=data, text=True, encoding='utf8', capture_output=True,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        raise RuntimeError('Acceptance subprocess failed: ' + args[0])
    return result.stdout.strip()


def model(request):
    """Supply explicit test-only structured memory intents; no external model or campus request is made here."""
    body = json.loads(request.content)
    assert 'AUST_INTENT_V1' in body['messages'][0]['content']
    question = json.loads(body['messages'][-1]['content'])['question']
    intent = {'intent': 'memory_query', 'confidence': 1}
    if '以后' in question:
        intent = {'intent': 'memory_update', 'confidence': 1, 'extracted_slots': {
            'memory_type': 'activity_preference', 'memory_key': 'preferred_categories', 'memory_value': ['计算机竞赛']}}
    elif '删除' in question:
        intent = {'intent': 'memory_delete', 'confidence': 1, 'extracted_slots': {'memory_type': 'activity_preference'}}
    return httpx.Response(200, json={'choices': [{'message': {'content': json.dumps(intent)}}]})


def main():
    """Start disposable infrastructure, verify real persistence/isolation/import replay, then clean up only owned processes."""
    name = 'aust-agent-acceptance-' + uuid.uuid4().hex[:10]
    env = {k: v for k, v in os.environ.items() if not k.startswith(('AUST_', 'SPRING_', 'DEEPSEEK_'))}
    env.update(POSTGRES_PASSWORD=secrets.token_urlsafe(32), AUST_DB_PASSWORD=secrets.token_urlsafe(32))
    env['AUST_DB_PASSWORD'] = env['POSTGRES_PASSWORD']
    env.update(AUST_DB_USER='verify', AUST_ACADEMIC_ENABLED='false', AUST_SECOND_CLASSROOM_ENABLED='false',
               AUST_NOTICE_IMPORT_TOKEN=secrets.token_urlsafe(32))
    output = ROOT / 'notice_delivery' / 'agent-upgrade'
    output.mkdir(exist_ok=True)
    app = None
    snapshot = output / (name + '.jar')
    log = (output / 'isolated-java.log').open('w', encoding='utf8')
    try:
        command(['docker', 'run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_PASSWORD',
            '-e', 'POSTGRES_USER=verify', '-e', 'POSTGRES_DB=verify', '-p', '127.0.0.1::5432', 'postgres:17-alpine'], env=env)
        port = command(['docker', 'port', name, '5432/tcp']).rsplit(':', 1)[1]
        for _ in range(30):
            try:
                command(['docker', 'exec', name, 'pg_isready', '-U', 'verify', '-d', 'verify']); break
            except RuntimeError:
                time.sleep(1)
        env['AUST_DB_URL'] = f'jdbc:postgresql://127.0.0.1:{port}/verify'
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0)); app_port = listener.getsockname()[1]
        base = f'http://127.0.0.1:{app_port}'
        shutil.copyfile(ROOT / 'backend-java/backend-java/target/backend-java-0.0.1-SNAPSHOT.jar', snapshot)
        app = subprocess.Popen(['java', '-jar', str(snapshot),
            f'--server.port={app_port}', '--server.address=127.0.0.1'], env=env, stdout=log, stderr=log,
            creationflags=subprocess.CREATE_NO_WINDOW)
        with httpx.Client(base_url=base, trust_env=False, timeout=15) as client:
            for _ in range(90):
                if app.poll() is not None: raise RuntimeError('Isolated Java exited')
                try:
                    if client.get('/actuator/health').status_code == 200: break
                except httpx.HTTPError: pass
                time.sleep(1)
            else: raise RuntimeError('Isolated Java startup timed out')
            tokens = {owner: secrets.token_urlsafe(32) for owner in ('alice', 'bob')}
            sql = []
            for owner, token in tokens.items():
                sql.append(f"INSERT INTO users(id,auth_provider,student_id,display_name,account_status) VALUES ('{owner}','test','{owner}','Synthetic','ACTIVE');")
                sql.append(f"INSERT INTO auth_sessions(id,user_id,token_hash,device_label,created_at,expires_at) VALUES ('{uuid.uuid4()}','{owner}','{hashlib.sha256(token.encode()).hexdigest()}','test',now(),now()+interval '1 hour');")
            command(['docker', 'exec', '-i', name, 'psql', '-U', 'verify', '-d', 'verify', '-v', 'ON_ERROR_STOP=1'], data='\n'.join(sql))
            headers = {owner: {'Authorization': 'Bearer ' + token} for owner, token in tokens.items()}
            config = Settings(_env_file=None, java_base_url=base, llm_provider='deepseek', llm_api_key='synthetic-only',
                              deepseek_key=None, redis_url=os.environ.get('AUST_TEST_REDIS_URL'))
            with TestClient(create_app(config, model_transport=httpx.MockTransport(model))) as agent:
                path = '/api/v1/agent/chat'
                saved = agent.post(path, headers=headers['alice'], json={'question': '以后优先给我推荐计算机竞赛相关的活动', 'session_id': 'one'})
                assert saved.status_code == 200 and saved.json()['outcome'] == 'ACTION'
                read = agent.post(path, headers=headers['alice'], json={'question': '我之前喜欢什么活动？', 'session_id': 'two'})
                assert '计算机竞赛' in read.json()['answer']
                assert client.get('/api/v1/memories', headers=headers['bob']).json() == []
                owned = client.get('/api/v1/memories', headers=headers['alice']).json()[0]
                assert client.request('DELETE', '/api/v1/memories/' + owned['memoryId'], headers=headers['bob'], json={'confirmed': True}).json() == {'deleted': False}
                client.post('/api/v1/memories', headers=headers['alice'], json={'memoryType': 'reply_preference', 'memoryKey': 'style', 'memoryValue': ['简洁'], 'confirmed': True}).raise_for_status()
                deleted = agent.post(path, headers=headers['alice'], json={'question': '删除我之前保存的活动偏好', 'session_id': 'three'})
                assert '已删除 1 条' in deleted.json()['answer']
                remaining = client.get('/api/v1/memories', headers=headers['alice']).json()
                assert len(remaining) == 1 and remaining[0]['memoryType'] == 'reply_preference'
            evidence = ROOT / 'crawler_evidence/agent-upgrade'
            records = []
            for source in json.loads((evidence / 'verified_sources.json').read_text(encoding='utf8')):
                if source['status'] != 'VERIFIED_SAMPLE': continue
                rows, _ = parse_list((evidence/source['code']/'list.html').read_bytes(), source['verified_list_url'], source['rules'])
                selected = next(row for row in rows if row['detail_url'] == source['detail_url'])
                selected.update(parse_detail((evidence/source['code']/'detail.html').read_bytes(), source['detail_url'], source['rules']))
                records.append(to_wire(selected, len(records)))
            service = {'Authorization': 'Bearer ' + env['AUST_NOTICE_IMPORT_TOKEN']}
            first = client.post('/internal/v1/notices/import', headers=service, json={'notices': records})
            first.raise_for_status()
            replay = client.post('/internal/v1/notices/import', headers=service, json={'notices': records})
            replay.raise_for_status()
            assert first.json()['inserted'] == len(records) and replay.json()['unchanged'] == len(records)
            result = {'memory_cross_session': True, 'memory_owner_isolation': True, 'memory_precise_delete': True,
                'official_sample_imports': len(records), 'replay_unchanged': replay.json()['unchanged'],
                'sources': len(client.get('/api/v1/notices/sources').json()), 'school_writes': 0, 'model': 'MOCK'}
            (output/'acceptance.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
            print(json.dumps(result, ensure_ascii=False))
    finally:
        if app and app.poll() is None:
            app.terminate(); app.wait(timeout=20)
        log.close()
        snapshot.unlink(missing_ok=True)
        command(['docker', 'stop', name])


if __name__ == '__main__':
    main()
