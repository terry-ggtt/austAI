import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';
import { createHash } from 'node:crypto';
const traverse = traverseModule.default ?? traverseModule;
export const UNKNOWN = 'UNKNOWN';
/** @param {string} value Input bytes as text. @returns {string} Stable evidence digest. */
export function digest(value) { return createHash('sha256').update(value).digest('hex'); }
/** @param {object} node AST key/member. @returns {string} Literal property name or UNKNOWN. */
function key(node) {
    if (!node) return UNKNOWN;
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'StringLiteral' || node.type === 'NumericLiteral') return String(node.value);
    return UNKNOWN;
}
/** @param {object} p AST path. @returns {string} Syntactic call/property name. */
function name(p) {
    if (!p?.node) return UNKNOWN;
    if (p.isIdentifier()) return p.node.name;
    if (p.isMemberExpression() || p.isOptionalMemberExpression()) {
        return p.node.computed && p.node.property.type !== 'StringLiteral' ? UNKNOWN : key(p.node.property);
    }
    return UNKNOWN;
}
/** Follows immutable local bindings only; never imports or executes source.
 * @param {object} p AST path. @param {Set} seen Cycle guard. @returns {object} Resolved AST path.
 */
function resolve(p, seen = new Set()) {
    if (!p?.node || seen.has(p.node)) return p;
    seen.add(p.node);
    if (p.isIdentifier()) {
        const b = p.scope.getBinding(p.node.name);
        if (b?.constant && b.path.isVariableDeclarator()) return resolve(b.path.get('init'), seen);
    }
    if (p.isMemberExpression() && (!p.node.computed || p.node.property.type === 'StringLiteral')) {
        const obj = resolve(p.get('object'), seen);
        if (obj?.isObjectExpression()) {
            const prop = obj.get('properties').find(x => x.isObjectProperty() && key(x.node.key) === name(p));
            if (prop) return resolve(prop.get('value'), seen);
        }
    }
    return p;
}
/** @param {object} p Expression path. @returns {string} Proven constant string or UNKNOWN. */
function literal(p) {
    p = resolve(p);
    if (p?.isStringLiteral()) return p.node.value;
    if (p?.isTemplateLiteral() && p.node.expressions.length === 0) return p.node.quasis[0].value.cooked;
    if (p?.isBinaryExpression({ operator: '+' })) {
        const a = literal(p.get('left')), b = literal(p.get('right'));
        if (a !== UNKNOWN && b !== UNKNOWN) return a + b;
    }
    return UNKNOWN;
}
/** @param {object} p Expression path. @param {boolean} conditional Branch membership.
 * @returns {object} Field names only; values and credentials are never emitted.
 */
function fields(p, conditional = false) {
    const binding = p?.isIdentifier() ? p.scope.getBinding(p.node.name) : null;
    // Property mutation or escape defeats simple constant object analysis: do not claim completeness.
    const mutated = binding?.referencePaths.some(ref =>
        ref.parentPath.isMemberExpression() ||
        (ref.parentPath.isCallExpression() && ref.node !== p.node));
    if (mutated) {
        const resolved = resolve(p);
        const initial = resolved?.node !== p.node ? fields(resolved, conditional) : {names:[],conditional:[],complete:false};
        initial.complete = false;
        for (const ref of binding.referencePaths) {
            const member = ref.parentPath;
            if (member.isMemberExpression() && member.parentPath.isAssignmentExpression()
                    && member.parentPath.get('left').node === member.node) {
                const n = name(member);
                if (n !== UNKNOWN) {
                    initial.names.push(n);
                    initial.conditional.push(n);
                }
            }
        }
        initial.names = [...new Set(initial.names)].sort();
        initial.conditional = [...new Set(initial.conditional)].sort();
        return initial;
    }
    p = resolve(p);
    if (!p?.node) return { names: [], conditional: [], complete: false };
    if (p.isConditionalExpression() || p.isLogicalExpression()) {
        const branches = p.isConditionalExpression() ? ['consequent', 'alternate'] : ['left', 'right'];
        const results = branches.map(b => fields(p.get(b), true));
        return { names: [...new Set(results.flatMap(x => x.names))].sort(),
            conditional: [...new Set(results.flatMap(x => x.names))].sort(), complete: results.every(x => x.complete) };
    }
    if (!p.isObjectExpression()) return { names: [], conditional: [], complete: false };
    const result = { names: [], conditional: [], complete: true };
    for (const prop of p.get('properties')) {
        if (prop.isSpreadElement()) {
            const part = fields(prop.get('argument'), conditional);
            result.names.push(...part.names);
            result.conditional.push(...part.conditional);
            result.complete &&= part.complete;
        } else if (prop.isObjectProperty() && (!prop.node.computed || prop.node.key.type === 'StringLiteral')) {
            const k = key(prop.node.key);
            result.names.push(k);
            if (conditional) result.conditional.push(k);
        } else result.complete = false;
    }
    result.names = [...new Set(result.names)].sort();
    result.conditional = [...new Set(result.conditional)].sort();
    return result;
}
/** @param {object} p AST path. @returns {string} Original surrounding method name if present. */
function methodName(p) {
    const fn = p.findParent(x => x.isFunction());
    if (!fn) return UNKNOWN;
    if (fn.node.id) return fn.node.id.name;
    if (fn.node.key) return key(fn.node.key);
    if (fn.parentPath.isVariableDeclarator()) return key(fn.parentPath.node.id);
    if (fn.parentPath.isObjectProperty()) return key(fn.parentPath.node.key);
    if (fn.parentPath.isAssignmentExpression()) return name(fn.parentPath.get('left'));
    return UNKNOWN;
}
/** @param {string} path Observed URL. @returns {string} Heuristic module label, never permission evidence. */
function moduleFor(path) {
    if (/semester|biz-type/.test(path)) return 'academic-context';
    if (/campus|building/.test(path)) return 'campus';
    if (/classroom|empty-room|room/.test(path)) return 'classroom';
    if (/exam/.test(path)) return 'exam';
    if (/schedule|course-table/.test(path)) return 'schedule';
    if (/login|verify-code/.test(path)) return 'authentication';
    return UNKNOWN;
}
/** Extracts evidence without executing the input. Unsupported syntax fails visibly.
 * @param {string} source Local JavaScript text. @param {string} file Relative source name.
 * @returns {object} Endpoints, signing candidates and parse diagnostics.
 */
export function extract(source, file = 'input.js') {
    let ast;
    const hash = digest(source), endpoints = [], signing = [], diagnostics = [];
    try { ast = parse(source, { sourceType: 'unambiguous', plugins: ['jsx'], errorRecovery: false }); }
    catch (e) { return { endpoints, signing, diagnostics: [{ file, code: 'PARSE_ERROR', line: e.loc?.line ?? UNKNOWN }] }; }
    const location = p => ({ file, line: p.node.loc.start.line, column: p.node.loc.start.column + 1, sha256: hash });
    const declarations = new Map(), used = new Set(), tables = new Map(), mutatedTables = new Set();
    /** @param {object} p Table reference. @returns {string|null} Lexically scoped table identity. */
    function tableIdentity(p) {
        if (!p?.node) return null;
        if (p.isIdentifier()) {
            const binding = p.scope.getBinding(p.node.name);
            return binding ? `binding:${binding.identifier.start}` : null;
        }
        if (p.isThisExpression()) {
            const owner = p.findParent(x => x.isClass());
            return owner ? `class:${owner.node.start}` : null;
        }
        if (p.isMemberExpression() && name(p) !== UNKNOWN) {
            const parent = tableIdentity(p.get('object'));
            return parent ? `${parent}.${name(p)}` : null;
        }
        return null;
    }
    /** @param {object} p Object holding a named apiUrlKey table. Registers literal definitions. */
    function table(p, target = null) {
        const identity = tableIdentity(target);
        const rows = [];
        p = resolve(p);
        if (!p?.isObjectExpression()) {
            if (identity) tables.set(identity, null);
            return;
        }
        for (const prop of p.get('properties')) {
            if (!prop.isObjectProperty()) continue;
            const path = literal(prop.get('value'));
            const row = make(prop.node.computed ? literal(prop.get('key')) : key(prop.node.key), path, prop);
            declarations.set(prop.node.value, row);
            endpoints.push(row);
            rows.push(row);
        }
        if (identity) tables.set(identity, tables.has(identity) ? null : rows);
    }
    /** @param {string} n API key. @param {string} path Literal path. @param {object} p Evidence path.
     * @returns {object} Conservative discovery row.
     */
    function make(n, path, p) {
        const module = moduleFor(path);
        return { name: n, path, httpMethod: UNKNOWN, requestFields: [], conditionalFields: [],
            parametersComplete: false, role: UNKNOWN, writeOperation: UNKNOWN,
            module, moduleBasis: 'PATH_HEURISTIC', priority: ['campus','classroom','exam','academic-context'].includes(module) ? 'HIGH' : 'REVIEW',
            status: 'DISCOVERED', dynamicPath: path === UNKNOWN, originalMethods: [], sources: [location(p)],
            provenance: 'LOCAL_JAVASCRIPT', unknowns: ['HTTP_METHOD','REQUEST_FIELDS','ROLE','WRITE_SEMANTICS'] };
    }
    traverse(ast, {
        VariableDeclarator(p) { if (key(p.node.id) === 'apiUrlKey') table(p.get('init'), p.get('id')); },
        ObjectProperty(p) { if (key(p.node.key) === 'apiUrlKey') table(p.get('value')); },
        AssignmentExpression(p) {
            const left = p.get('left');
            if (name(left) === 'apiUrlKey') table(p.get('right'), left);
            else if (left.isMemberExpression() && name(left.get('object')) === 'apiUrlKey') {
                mutatedTables.add(tableIdentity(left.get('object')));
            }
        },
    });
    traverse(ast, {
        Function(p) {
            const n = p.node.id?.name ?? key(p.node.key) ?? UNKNOWN;
            if (/^(getMd5Sign|signRequest|computeSign)$/.test(n)) {
                signing.push({ candidate:n, originalMethod:n, source:location(p), verification:'STATIC_DEFINITION_ONLY' });
            }
        },
        CallExpression(p) {
            const callee = name(p.get('callee'));
            if (/^(getMd5Sign|signRequest|computeSign|md5|MD5)$/.test(callee)) {
                signing.push({ candidate: callee, originalMethod: methodName(p), source: location(p),
                    verification: 'STATIC_CANDIDATE_ONLY' });
            }
            if (callee !== 'getWholeUrl') return;
            const arg = resolve(p.get('arguments.0'));
            let url = literal(arg);
            const rawArg = p.get('arguments.0');
            const scoped = rawArg?.isMemberExpression() ? tables.get(tableIdentity(rawArg.get('object'))) : null;
            const dynamicTable = rawArg?.isMemberExpression() && mutatedTables.has(tableIdentity(rawArg.get('object')));
            if (dynamicTable) url = UNKNOWN;
            const definition = dynamicTable ? null : declarations.get(arg?.node) ?? scoped?.find(row => row.name === name(rawArg));
            if (definition) used.add(definition);
            const row = definition ? structuredClone(definition) : make(name(p.get('arguments.0')), url, p);
            endpoints.push(row);
            row.sources.push(location(p));
            row.originalMethods.push(methodName(p));
            // Find an enclosing explicit transport call. No assumptions about custom wrappers.
            const call = p.findParent(x => x.isCallExpression());
            let method = UNKNOWN, payload;
            if (call) {
                const verb = name(call.get('callee')).toUpperCase();
                if (['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(verb)) {
                    method = verb;
                    payload = call.get('arguments.1');
                    if (['GET','HEAD','DELETE','OPTIONS'].includes(method)) {
                        const config = resolve(payload);
                        payload = config?.isObjectExpression() ? config.get('properties').find(x => key(x.node.key) === 'params')?.get('value') : undefined;
                    }
                } else if (['fetch','request','axios'].includes(name(call.get('callee')))) {
                    const config = resolve(call.get(call.node.arguments.length === 1 ? 'arguments.0' : 'arguments.1'));
                    if (config?.isObjectExpression()) {
                        const props = config.get('properties');
                        method = literal(props.find(x => key(x.node.key) === 'method')?.get('value')).toUpperCase();
                        payload = props.find(x => ['data','params','body'].includes(key(x.node.key)))?.get('value');
                    }
                }
            }
            const params = fields(payload);
            row.httpMethod = method;
            row.requestFields = params.names;
            row.conditionalFields = params.conditional;
            row.parametersComplete = params.complete;
            // POST does not establish write semantics; school read APIs also use POST.
            row.unknowns = [method === UNKNOWN ? 'HTTP_METHOD' : null, !params.complete ? 'REQUEST_FIELDS' : null,
                'ROLE','WRITE_SEMANTICS',row.dynamicPath ? 'DYNAMIC_PATH' : null].filter(Boolean);
            if (method !== UNKNOWN && params.complete && !row.dynamicPath) row.status = 'MAPPED';
        }
    });
    return { endpoints: merge(endpoints.filter(row => !used.has(row))), signing, diagnostics };
}
/** Deduplicates only matching literal path+HTTP method; UNKNOWN paths retain source identity.
 * @param {Array} rows Discovery rows. @returns {Array} Deterministically ordered catalog rows.
 */
export function merge(rows) {
    const result = new Map();
    for (const row of rows) {
        const id = row.path === UNKNOWN ? JSON.stringify([row.name,row.sources[0]]) : `${row.httpMethod} ${row.path}`;
        const previous = result.get(id);
        if (!previous) { result.set(id, structuredClone(row)); continue; }
        const varying = [...new Set([...previous.requestFields,...row.requestFields])]
            .filter(field => !previous.requestFields.includes(field) || !row.requestFields.includes(field));
        previous.conditionalFields.push(...varying);
        for (const field of ['requestFields','conditionalFields','originalMethods','unknowns']) {
            previous[field] = [...new Set([...previous[field],...row[field]])].sort();
        }
        previous.sources.push(...row.sources);
        previous.parametersComplete &&= row.parametersComplete;
        if (!previous.parametersComplete) previous.status = 'DISCOVERED';
    }
    return [...result.values()].map(row => ({ ...row,
        originalMethods: [...new Set(row.originalMethods)].sort(),
        sources: [...new Map(row.sources.map(s => [JSON.stringify(s),s])).values()],
        fingerprint: digest(JSON.stringify([row.path,row.httpMethod,row.requestFields,row.sources]))
    })).sort((a,b) => `${a.path}:${a.httpMethod}:${a.name}`.localeCompare(`${b.path}:${b.httpMethod}:${b.name}`));
}
/** Builds a new catalog; never carries forward an old status on changed source evidence.
 * @param {Array} analyses Extraction results. @param {Array} reviewed Explicit separately audited repository entries.
 * @returns {object} Versioned, deterministic output with distinct provenance counts.
 */
export function catalog(analyses, reviewed = [], reported = []) {
    const discovered = merge(analyses.flatMap(x => x.endpoints));
    const counts = rows => Object.fromEntries([...new Set(rows.map(x => x.module))].sort()
        .map(module => [module,rows.filter(x => x.module === module).length]));
    return { schemaVersion: 2, reportedCount:reported.length, reportedEndpoints:reported, reportedByModule:counts(reported), discoveredCount: discovered.length, reviewedCount: reviewed.length,
        discoveredByModule:counts(discovered), reviewedByModule:counts(reviewed),
        diagnostics: analyses.flatMap(x => x.diagnostics), signingCandidates: analyses.flatMap(x => x.signing),
        endpoints: discovered, reviewedIntegrations: reviewed };
}
/** @param {object} data Catalog. @returns {string} Human-readable evidence table. */
export function markdown(data) {
    const esc = v => String(v).replaceAll('|','\\|').replaceAll('\n',' ');
    let text = `# Academic API Catalog\n\n本次本地 JS 发现：${data.discoveredCount}；独立登记的已审核契约：${data.reviewedCount}。\n\n`;
    text += '无源码时发现数为 0；测试夹具不计入学校接口。POST 不等于写操作；模块和优先级仅为候选分类。\n\n';
    for (const [title, rows] of [['本次 AST 发现',data.endpoints],['已审核契约与集成记录（非本次发现）',data.reviewedIntegrations],['用户报告的待核实请求证据',data.reportedEndpoints ?? []]]) {
        text += `## ${title}\n\n|名称|路径|HTTP|请求字段|模块|角色|写操作|优先级|状态|来源|\n|---|---|---|---|---|---|---|---|---|---|\n`;
        for (const r of rows) text += '|'+[r.name,r.path,r.httpMethod,
            r.requestFields.join(', ') + (r.parametersComplete ? '' : ' + UNKNOWN'),r.module,r.role,
            r.writeOperation,r.priority,r.status,r.sources.map(s => `${s.file}:${s.line ?? 'UNKNOWN'}`).join(', ')].map(esc).join('|')+'|\n';
        text += '\n';
    }
    text += '完整条件字段、动态路径、源码哈希、签名候选与解析诊断见同名 JSON。四个只读接口已有用户手动抓包契约说明，Java Mock 状态与真实联调状态见 JSON；其余教室/占用请求仍待核实。不能将 Mock 测试视为 Java 真实学校联调。\n';
    return text;
}
