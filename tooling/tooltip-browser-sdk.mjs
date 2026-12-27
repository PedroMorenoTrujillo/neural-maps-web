import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';import {fileURLToPath} from 'node:url';import {build} from 'esbuild';
/** Optional acceptance can exercise the root API or the independently packaged base map. */
export async function tooltipBrowserSdk(directory,coverage){
 const root=fileURLToPath(new URL('../',import.meta.url)),entryMode=process.env.NEURAL_MAPS_BROWSER_MODULE??'root';assert(['root','map'].includes(entryMode),'Expected root or map browser module.');
 const entry=entryMode==='map'?{stdin:{contents:"export {createMap} from '@neural-maps/web/map'; export {prepareMap,preparePointLayer,sourceCoordinateToPixel} from '@neural-maps/core';",resolveDir:root,sourcefile:'standalone-map-acceptance.mjs'}}
  :coverage?{stdin:{contents:"export * from '@neural-maps/web';",resolveDir:root}}:{entryPoints:[join(root,'src/index.ts')]};
 const output=join(directory,'sdk.js'),result=await build({absWorkingDir:root,...entry,external:coverage?.external,outfile:output,bundle:true,format:'esm',target:'es2022',metafile:true});
 if(entryMode==='map'){const inputs=Object.keys(result.metafile.inputs).map(path=>resolve(root,path));assert(!inputs.includes(join(root,'dist/index.js'))&&!inputs.includes(join(root,'src/index.ts')),'Standalone browser fixture imported the broad Web root.');}
 return {bundle:await readFile(output),entryMode};
}
