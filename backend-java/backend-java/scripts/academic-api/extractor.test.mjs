import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extract, catalog, UNKNOWN, markdown } from './extractor.mjs';
const table = 'const apiUrlKey = {semester:"common/get-semester", rooms:"room/query"};';
test('literal paths and request parameters through immutable aliases', () => {
    const result = extract(table+'function query(token){const body={token,biz_type_id:"1"};return http.post(getWholeUrl(apiUrlKey.semester),body)}');
    const row = result.endpoints.find(x => x.httpMethod === 'POST');
    assert.equal(row.path,'common/get-semester');
    assert.deepEqual(row.requestFields,['biz_type_id','token']);
    assert.equal(row.status,'MAPPED');
    assert.equal(row.writeOperation,UNKNOWN);
    assert.deepEqual(row.originalMethods,['query']);
});
test('dynamic paths and unresolved parameters remain UNKNOWN', () => {
    const r = extract('const apiUrlKey={dynamic:`room/${id}`}; http.post(getWholeUrl(apiUrlKey.dynamic),payload)').endpoints[0];
    assert.equal(r.path,UNKNOWN); assert.equal(r.parametersComplete,false); assert.equal(r.status,'DISCOVERED');
});
test('conditional fields and unknown spreads do not become complete contracts', () => {
    const r = extract('const apiUrlKey={q:"room/query"};http.post(getWholeUrl(apiUrlKey.q),{token,...(ok?{date:d}:{}),...extra})').endpoints[0];
    assert.deepEqual(r.requestFields,['date','token']); assert.deepEqual(r.conditionalFields,['date']);
    assert.equal(r.parametersComplete,false);
});
test('same endpoint deduplicates with all evidence locations', () => {
    const r = extract('const apiUrlKey={a:"room/query",b:"room/query"};http.post(getWholeUrl(apiUrlKey.a),{});http.post(getWholeUrl(apiUrlKey.b),{})');
    assert.equal(r.endpoints.length,1); assert.equal(r.endpoints[0].sources.length,4);
});
test('catalog update never preserves stale verification or duplicates', () => {
    const a = extract('const apiUrlKey={q:"old"}'); const b = extract('const apiUrlKey={q:"new"}');
    assert.notEqual(catalog([a]).endpoints[0].fingerprint,catalog([b]).endpoints[0].fingerprint);
    assert.equal(catalog([b]).endpoints[0].status,'DISCOVERED');
    assert.equal(catalog([]).discoveredCount,0); assert.match(markdown(catalog([])),/发现：0/);
});
test('signature candidates record locations, not secret values or claimed algorithms', () => {
    const r=extract('function sign(p){return getMd5Sign("PRIVATE-SECRET",p)}','fixture.js');
    assert.equal(r.signing[0].candidate,'getMd5Sign'); assert.equal(r.signing[0].source.line,1);
    assert.ok(!JSON.stringify(r).includes('PRIVATE-SECRET'));
});
test('scope shadowing, unknown methods and syntax failures are conservative', () => {
    const r=extract('const apiUrlKey={q:"one"};function f(apiUrlKey){return wrapper(getWholeUrl(apiUrlKey.q),{})}');
    assert.ok(r.endpoints.some(x=>x.path===UNKNOWN));
    assert.ok(r.endpoints.every(x=>x.httpMethod===UNKNOWN));
    assert.equal(extract('const = ;').diagnostics[0].code,'PARSE_ERROR');
});
test('distinct HTTP methods on one definition remain distinct', () => {
    const r=extract('const apiUrlKey={q:"one"}; http.get(getWholeUrl(apiUrlKey.q),{params:{id:1}});http.post(getWholeUrl(apiUrlKey.q),{name:2})');
    assert.equal(r.endpoints.length,2);
    assert.deepEqual(r.endpoints.map(x=>x.httpMethod).sort(),['GET','POST']);
});

test('mutated and escaped parameter objects are never treated as complete', () => {
    const r=extract('const apiUrlKey={q:"one"};const p={token:t};if(flag)p.date=d;http.post(getWholeUrl(apiUrlKey.q),p)').endpoints[0];
    assert.deepEqual(r.requestFields,['date','token']); assert.equal(r.parametersComplete,false);
});

test('class and namespace apiUrlKey assignments preserve scoped mapping',()=>{
    const a=extract('class Api {constructor(){this.apiUrlKey={q:"one"}} query(){return http.post(getWholeUrl(this.apiUrlKey.q),{})}}');
    assert.equal(a.endpoints.length,1); assert.equal(a.endpoints[0].path,'one'); assert.equal(a.endpoints[0].status,'MAPPED');
    const b=extract('const api={};api.apiUrlKey={q:"two"};http.post(getWholeUrl(api.apiUrlKey.q),{})');
    assert.equal(b.endpoints[0].path,'two'); assert.equal(b.endpoints[0].httpMethod,'POST');
});

test('runtime table member reassignment cannot become a proven path',()=>{
    const r=extract('const apiUrlKey={q:"one"};apiUrlKey.q=input;http.post(getWholeUrl(apiUrlKey.q),{})');
    assert.ok(r.endpoints.some(x=>x.path==='UNKNOWN'&&x.httpMethod==='POST'));
});

test('reported classroom evidence never becomes a verified discovery or integration',()=>{
    const reported = [{name:'classroom',module:'classroom',status:'DISCOVERED'}];
    const result = catalog([],[],reported);
    assert.equal(result.discoveredCount,0);
    assert.equal(result.reviewedCount,0);
    assert.equal(result.reportedCount,1);
    assert.equal(result.reportedEndpoints[0].status,'DISCOVERED');
});
