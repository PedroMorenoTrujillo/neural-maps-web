import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
const out=new URL('../../sites/neural-maps-showcase/vendor/',import.meta.url);await mkdir(out,{recursive:true});
await build({entryPoints:[new URL('../src/index.ts',import.meta.url).pathname],outfile:new URL('neural-maps.js',out).pathname,bundle:true,format:'esm',target:'es2022',minify:false,legalComments:'eof'});
console.log('Bundled the local Neural Maps Core and Web into showcase/vendor/neural-maps.js.');
