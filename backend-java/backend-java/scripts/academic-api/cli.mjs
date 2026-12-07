import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, dirname, extname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extract, catalog, markdown, digest } from './extractor.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** @param {string} dir Local directory. @returns {Promise<Array>} Sorted JS files; does not follow links. */
async function files(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const result = [];
    for (const e of entries.sort((a,b) => a.name.localeCompare(b.name))) {
        if (e.isSymbolicLink() || ['node_modules','.git'].includes(e.name)) continue;
        const path = resolve(dir,e.name);
        if (e.isDirectory()) result.push(...await files(path));
        else if (e.isFile() && ['.js','.mjs','.cjs'].includes(extname(e.name))) result.push(path);
    }
    return result;
}
const input = resolve(process.argv[2] ?? resolve(root,'local/academic-js'));
const output = resolve(process.argv[3] ?? resolve(root,'docs'));
const analyses = [];
for (const file of await files(input)) {
    const source = await readFile(file,'utf8');
    if (source.length > 20 * 1024 * 1024) throw new Error('Source exceeds 20 MiB; split the bundle before analysis');
    analyses.push(extract(source, relative(root,file).replaceAll('\\','/')));
}
// Human-reviewed repository contracts are isolated from AST discoveries and hash checked.
const registry = JSON.parse(await readFile(resolve(root,'scripts/academic-api/reviewed.json'),'utf8'));
const reported = JSON.parse(await readFile(resolve(root,'scripts/academic-api/reported.json'),'utf8'));
for (const row of [...registry,...reported]) {
    for (const source of row.sources) {
        const path = resolve(root,source.file), rel = relative(root,path);
        if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Evidence must be repository-local');
        if (digest(await readFile(path,'utf8')) !== source.sha256) {
            throw new Error(`Stale reviewed evidence: ${source.file}; review before regenerating catalog`);
        }
    }
}
const result = catalog(analyses,registry,reported);
result.inputFileCount = analyses.length;
await mkdir(output,{recursive:true});
await writeFile(resolve(output,'academic-api-catalog.json'),JSON.stringify(result,null,2)+'\n');
await writeFile(resolve(output,'academic-api-catalog.md'),markdown(result));
console.log(JSON.stringify({files:analyses.length, discovered:result.discoveredCount, reviewed:result.reviewedCount, reported:result.reportedCount, diagnostics:result.diagnostics.length}));
if (result.diagnostics.length) process.exitCode = 1;
