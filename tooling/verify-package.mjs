import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
const root=new URL('../',import.meta.url),pkg=JSON.parse(readFileSync(new URL('package.json',root))),name=pkg.name.split('/').at(-1);
assert(/^0\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pkg.version),'Neural Maps must remain in the authorized 0.x version series.');
assert.equal(pkg.private,undefined,'The library manifest must remain publishable; publication requires user permission.');
if(name==='core'){
 assert.equal(pkg.dependencies,undefined,'Core must have no runtime dependencies.');
 for(const file of readdirSync(new URL('dist/',root)).filter(f=>f.endsWith('.js'))){const code=readFileSync(new URL('dist/'+file,root),'utf8');assert(!/\b(?:document|window|HTMLElement|requestAnimationFrame)\b/.test(code),'DOM global in Core: '+file);assert(!/(?:from|import\()\s*['"](?:d3|topojson-client|maplibre)/.test(code),'Third-party map engine in Core.');}
}
for(const group of ['dependencies','peerDependencies'])for(const version of Object.values(pkg[group]??{}))assert(!/^(?:file:|link:|workspace:)/.test(version),'Local development paths must not enter the library manifest.');
const tar=gunzipSync(readFileSync(new URL('artifacts/neural-maps-'+name+'-'+pkg.version+'.tgz',root))),files=new Map();
for(let offset=0;offset+512<=tar.length;){const header=tar.subarray(offset,offset+512),path=header.toString('utf8',0,100).replace(/\0.*$/s,''),size=parseInt(header.toString('utf8',124,136).replace(/\0.*$/s,'').trim(),8)||0;if(!path)break;files.set(path,tar.subarray(offset+512,offset+512+size));offset+=512+Math.ceil(size/512)*512;}
for(const file of ['package/package.json','package/dist/index.js','package/dist/index.d.ts','package/LICENSE','package/README.md'])assert(files.has(file),'Missing '+file);
assert(![...files.keys()].some(f=>f.includes('node_modules')||f.includes('/tests/')||f.includes('/development/')||f.includes('.git')),'Archive contains development files.');
if(name==='angular')assert(files.get('package/dist/index.js').toString().includes('ɵɵngDeclareComponent'),'Expected Angular partial AOT.');
assert.deepEqual(JSON.parse(files.get('package/package.json')),pkg);
console.log('Verified independent '+pkg.name+' archive, runtime dependency contract and '+(name==='core'?'DOM-free Core.':name==='angular'?'Angular partial AOT.':'Web package exports.'));
