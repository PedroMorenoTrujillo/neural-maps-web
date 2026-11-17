import {build} from 'esbuild';
import {mkdir,readFile,writeFile,rename,realpath,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {dirname,resolve,relative,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=fileURLToPath(new URL('../',import.meta.url));
const core=await realpath(resolve(dirname(fileURLToPath(import.meta.resolve('@neural-maps/core'))),'..'));
const out=fileURLToPath(new URL('../../sites/neural-maps-showcase/vendor/',import.meta.url));await mkdir(out,{recursive:true});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function sourceTree(root){
  const paths=[];async function walk(directory){for(const entry of await readdir(directory,{withFileTypes:true})){const path=join(directory,entry.name);if(entry.isDirectory())await walk(path);else if(entry.name.endsWith('.ts'))paths.push(path);}}
  await walk(join(root,'src'));paths.sort();const hashes=[];for(const path of paths)hashes.push({path:relative(root,path),sha256:hash(await readFile(path))});return {sha256:hash(JSON.stringify(hashes)),files:hashes.length};
}
async function repository(root){const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));if(!/^0\./.test(pkg.version))throw Error('Neural Maps versions must remain 0.x.');let commit=null,dirty=null;try{commit=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();dirty=!!execFileSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{}return {package:pkg.name,version:pkg.version,commit,dirty,source:await sourceTree(root)};}
const result=await build({absWorkingDir:here,entryPoints:[join(here,'src/index.ts')],outfile:join(out,'neural-maps.js'),bundle:true,format:'esm',target:'es2022',minify:false,legalComments:'eof',metafile:true,write:false});
const bytes=result.outputFiles.find(file=>file.path.endsWith('neural-maps.js')).contents,inputs=[];
for(const name of Object.keys(result.metafile.inputs).sort()){const path=await realpath(resolve(here,name)),root=path.startsWith(core+'/')?core:here;inputs.push({package:root===core?'@neural-maps/core':'@neural-maps/web',path:relative(root,path),sha256:hash(await readFile(path))});}
const metadata={schema:'neural-maps-local-bundle/1',bundle:{file:'neural-maps.js',sha256:hash(bytes),bytes:bytes.byteLength},repositories:[await repository(core),await repository(here)],inputs};
const suffix='.tmp-'+process.pid;
await writeFile(join(out,'neural-maps.js'+suffix),bytes);await writeFile(join(out,'neural-maps.build.json'+suffix),JSON.stringify(metadata,null,2)+'\n');
await rename(join(out,'neural-maps.js'+suffix),join(out,'neural-maps.js'));await rename(join(out,'neural-maps.build.json'+suffix),join(out,'neural-maps.build.json'));
console.log('Bundled local Neural Maps '+metadata.bundle.sha256.slice(0,12)+' with source and input fingerprints.');
