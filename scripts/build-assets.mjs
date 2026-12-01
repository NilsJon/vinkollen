import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,writeFile,rm,copyFile} from 'node:fs/promises';
const source=new URL('../public/',import.meta.url);
const target=new URL('../data/deploy-public/',import.meta.url);
const filename=(name,body)=>name.replace(/(\.[^.]+)$/,'.'+createHash('sha256').update(body).digest('hex').slice(0,12)+'$1');
// Only the generated output is cleared; source files and runtime data are untouched.
await rm(target,{recursive:true,force:true});await mkdir(target,{recursive:true});
const list=await readFile(new URL('wine-list.js',source),'utf8');const listName=filename('wine-list.js',list);
const app=(await readFile(new URL('app.js',source),'utf8')).replace("'./wine-list.js'",`'./${listName}'`);const appName=filename('app.js',app);
const css=await readFile(new URL('style.css',source),'utf8');const cssName=filename('style.css',css);
const html=(await readFile(new URL('index.html',source),'utf8')).replace('/app.js','/'+appName).replace('/style.css','/'+cssName);
for(const [name,body] of [[listName,list],[appName,app],[cssName,css],['index.html',html]])await writeFile(new URL(name,target),body);
for(const entry of await readdir(source,{withFileTypes:true}))if(entry.isFile()&&!['app.js','wine-list.js','style.css','index.html'].includes(entry.name))await copyFile(new URL(entry.name,source),new URL(entry.name,target));
console.log(`Versionsbundna statiska filer: ${appName}, ${cssName}`);
