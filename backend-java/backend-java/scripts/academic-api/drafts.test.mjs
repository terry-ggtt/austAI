import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draft } from './drafts.mjs';
import { digest } from './extractor.mjs';
test('no response evidence yields a checklist only',()=>{
    assert.deepEqual(Object.keys(draft({path:'unknown',status:'DISCOVERED'})),['REVIEW.md']);
});
test('verified student read contract generates review-only drafts from exact sample',()=>{
    const sample='{"current":"synthetic"}';
    const entry={path:'test',status:'VERIFIED',role:'STUDENT',writeOperation:false,parametersComplete:true,
        requestFields:['token','project'],responseEvidence:{kind:'AUTHORIZED_SANITIZED_SAMPLE',sha256:digest(sample)}};
    assert.ok(draft(entry,sample)['ResponseDraft.java'].includes('JsonNode current'));
    assert.equal(Object.keys(draft({...entry,writeOperation:true},sample)).length,1);
    assert.equal(Object.keys(draft(entry,sample+' ')).length,1);
    const secret='{"token":"private"}';
    assert.throws(()=>draft({...entry,responseEvidence:{...entry.responseEvidence,sha256:digest(secret)}},secret),/minimization/);
});
