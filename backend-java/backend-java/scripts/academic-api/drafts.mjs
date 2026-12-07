import { digest } from './extractor.mjs';
/** Creates review-only files, never edits production Java or expands its operation allowlist.
 * @param {object} entry Human-reviewed catalog entry. @param {string|null} sample Evidence JSON text.
 * @returns {object} Filename-to-content map; no DTOs without verified response evidence.
 */
export function draft(entry, sample = null) {
    const files = { 'REVIEW.md': `# Integration review\n\nPath: ${entry.path}\nStatus: ${entry.status}\nRole: ${entry.role}\n\nConfirm school authorization, student access, read-only semantics, request fields, response evidence, failure codes, limits and Java operation registration.\n` };
    const evidence = entry.responseEvidence;
    if (!['VERIFIED','INTEGRATED'].includes(entry.status) || entry.writeOperation !== false
            || entry.role !== 'STUDENT' || !entry.parametersComplete || !sample
            || !['AUTHORIZED_SANITIZED_SAMPLE','OFFICIAL_RESPONSE_EXAMPLE'].includes(evidence?.kind)
            || evidence.sha256 !== digest(sample)) {
        files['REVIEW.md'] += '\nUNKNOWN: verified minimal response evidence or student read-only permissions are missing. No Java DTO or sample generated.\n';
        return files;
    }
    const data = JSON.parse(sample);
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Draft generator supports object roots only; manual adapter required');
    const sensitive = /^(token|secret|passwd|password|authorization|studentId|student_id|user_code|user_name)$/i;
    /** @param {unknown} value Recursive sample node. Rejects credential/personal fields. */
    function inspect(value) {
        if (value && typeof value === 'object') for (const [key,item] of Object.entries(value)) {
            if (sensitive.test(key)) throw new Error('Sample contains fields requiring manual minimization');
            inspect(item);
        }
    }
    inspect(data);
    const reserved = new Set(['class','interface','record','public','private','default','switch','return','new','this','null','true','false','int','void','enum','package','import','var','yield','static','final','long','boolean']);
    const fields = Object.keys(data), request = entry.requestFields.filter(x => x !== 'token');
    if ([...fields,...request].some(x => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(x) || reserved.has(x))) throw new Error('Non-Java field names require manual mapping');
    const header = 'package review.academic;\n\n';
    files['RequestDraft.java'] = header + `public record RequestDraft(\n    ${request.map(x => 'String '+x).join(',\n    ')}\n) {}\n`;
    // JsonNode intentionally preserves observed values without claiming type/nullability guarantees from one sample.
    files['ResponseDraft.java'] = header + 'import tools.jackson.databind.JsonNode;\n\n' +
        `public record ResponseDraft(\n    ${fields.map(x => 'JsonNode '+x).join(',\n    ')}\n) {}\n`;
    files['AdapterDraft.java'] = header + 'import tools.jackson.databind.JsonNode;\n\npublic class AdapterDraft {\n' +
        `    public ResponseDraft adapt(JsonNode data) {\n        return new ResponseDraft(\n            ${fields.map(x => 'data.get("'+x+'")').join(',\n            ')}\n        );\n    }\n}\n`;
    files['ClientDraft.java'] = header + `import dev.austai.backend.academic.client.*;\nimport dev.austai.backend.academic.model.AcademicSession;\nimport tools.jackson.databind.JsonNode;\nimport java.util.Map;\n\npublic class ClientDraft {\n    // Reviewer must explicitly register and select a permitted AcademicOperation.\n    public JsonNode call(AcademicHttpClient http, AcademicOperation operation, AcademicSession session, RequestDraft request) {\n        return http.data(http.postSession(operation, session, Map.ofEntries(\n            ${request.map(x => 'Map.entry("'+x+'", request.'+x+'())').join(',\n            ')}\n        )));\n    }\n}\n`;
    files['response.sanitized.json'] = sample;
    files['AdapterDraftTest.java'] = header + `import org.junit.jupiter.api.Test;\nimport static org.junit.jupiter.api.Assertions.*;\nimport tools.jackson.databind.json.JsonMapper;\n\nclass AdapterDraftTest {\n    @Test\n    void mapsEvidenceFields() throws Exception {\n        var data = JsonMapper.builder().build().readTree(java.nio.file.Files.readString(java.nio.file.Path.of("response.sanitized.json")));\n        var result = new AdapterDraft().adapt(data);\n${fields.map(x => '        assertEquals(data.get("'+x+'"), result.'+x+'());').join('\n')}\n    }\n}\n`;
    files['REVIEW.md'] += '\nDrafts are NOT on the Maven source path. JsonNode does not imply a verified field type or requiredness. Add negative/permission/Mock HTTP tests before integration.\n';
    return files;
}
