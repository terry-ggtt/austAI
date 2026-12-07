import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draft } from './drafts.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const data=JSON.parse(await readFile(resolve(root,'docs/academic-api-catalog.json'),'utf8'));
const entry=[...data.endpoints,...data.reviewedIntegrations,...(data.reportedEndpoints ?? [])].find(x=>x.name===process.argv[2]);
if(!entry) throw new Error('Choose an existing catalog name');
let sample=null;
if(entry.responseEvidence?.file){
    const path=resolve(root,entry.responseEvidence.file), rel=relative(root,path);
    if(rel.startsWith('..')||isAbsolute(rel)) throw new Error('Evidence must be repository-local');
    sample=await readFile(path,'utf8');
}
const name=String(entry.name).replace(/[^a-zA-Z0-9_-]/g,'_');
const output=resolve(root,'local/academic-drafts',name);
await mkdir(output,{recursive:true});
for(const [file,content] of Object.entries(draft(entry,sample))) await writeFile(resolve(output,file),content,{flag:'wx'});
console.log('Review files written under local/academic-drafts; production sources unchanged');
