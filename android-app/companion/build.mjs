import { readFile, writeFile } from 'node:fs/promises';

const sources={moe:'moe', cartoon:'cartoon', luxury:'luxury', robot:'robot', senior_boy:'male', senior_girl:'female'};
const script=await readFile(new URL('./portrait.js',import.meta.url),'utf8');
const vertex=await readFile(new URL('./portrait.vert',import.meta.url),'utf8');
// Metro's release image URIs may be native resource names, inaccessible from an offline WebView.
// Embed the exact PNG bytes so debug and release use the same textures without network access.
const textures={};
for(const [id, filename] of Object.entries(sources)) {
  const png=await readFile(new URL('../assets/personas/'+filename+'.png',import.meta.url));
  textures[id]=png.toString('base64');
}
await writeFile(new URL('../src/companionViewer.json',import.meta.url),JSON.stringify({script,vertex,textures}));

