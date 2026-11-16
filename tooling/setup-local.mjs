import {existsSync,mkdirSync,symlinkSync,lstatSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const dev=join(root,'development'),modules=join(root,'node_modules'),target=join(dev,'node_modules');
mkdirSync(join(root,'artifacts'),{recursive:true});
const result=spawnSync(process.platform==='win32'?'npm.cmd':'npm',['ci','--include=dev','--ignore-scripts','--no-audit','--no-fund','--cache',join(root,'artifacts','.npm-cache')],{cwd:dev,stdio:'inherit'});
if(result.status!==0)process.exit(result.status??1);
if(existsSync(modules)||(()=>{try{lstatSync(modules);return true;}catch{return false;}})()){
 if(!lstatSync(modules).isSymbolicLink()||realpathSync(modules)!==realpathSync(target))throw Error('Existing node_modules differs from local development dependencies; keep it intact and inspect before replacing.');
}else symlinkSync(process.platform==='win32'?resolve(target):'development/node_modules',modules,process.platform==='win32'?'junction':'dir');
console.log('Local development dependencies ready. No build, commit or remote operation was performed.');
