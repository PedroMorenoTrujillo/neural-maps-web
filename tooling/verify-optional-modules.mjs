// Real package consumers: no source aliases, sibling implementation imports or mocked module loader.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {build,version as esbuildVersion} from 'esbuild';
import ts from 'typescript';

const root=fileURLToPath(new URL('../',import.meta.url));
const entries={
 map:['createMap'],
 data:['parseCsv','readMapCsv','normalizeMapRows','readMapTable','transformMapTable','preparePointLayerFromTable','prepareLineLayerFromTable','prepareFlowLayerFromTable','readHtmlTable','readMapHtmlTable','loadMapData','updateMapLayers','createDataLoader','createMapLayerDataLoader','createPublicSheetSource','createPublicSheetLoader','createMapCatalogLoader','loadMapSource','loadMapSourceDocument','buildMapDataTable','renderMapDataHtml','renderMapSpreadsheetXml','renderMapDataJson','exportMapData'],
 sonification:['prepareSonificationTimeline','prepareSonificationComposition','exportSonificationMidi','exportSonificationWav','createSonification','createSonificationComposition','createSonificationSpeech'],
 motion:['createMapMotion','createMapClusterMotion','createMapDataMotion'],
 responsive:['createMapResponsive'],
 composition:['prepareMapAnchor','resolveMapAnchor','createMapComposition','createNeuralChartsComposition'],
 heatmap:['prepareGeoHeatmapLayer','preparePlanarHeatmapLayer','prepareHeatmapGrid','prepareHeatmapLayerGrid','exportHeatmapGridBuffers','createHeatmapSampler','sampleHeatmapGrid','createHeatmapColorSampler','renderHeatmapImage','sampleHeatmapPixel','encodeHeatmapImage','serializeHeatmapImage','createHeatmapOverlay','createContourFieldSampler','createContourFieldColorSampler','renderContourFieldImage','sampleContourFieldPixel','encodeContourFieldImage','serializeContourFieldImage','createContourFieldOverlay'],
 accessibility:['createMapAccessibility'],
 ssr:['planWebMap','renderMapSvg','pointSymbolPath','getMapLabels','getColorLegends','colorLegendViewport','renderColorLegendsSvg','getMapAnnotations','getMapGlobe','getBubbleLegends','bubbleLegendViewport','renderBubbleLegendsSvg','getPatternDefinitions','getFrameMapPatterns','getFramePatternFill','getFrameMapAppearance','resolveRegionStyle','mapCreditItems','getMapItemClassNames','getMapItemNormalStyle','isPointImageResources','getPointImageDefinitions','getPointImageGlyph'],
 adapter:['bindMapCallbacks','equivalentMapOptions','mapFallback','revealMapHost'],
};
const optionalOwners=['sonification.js','sonification-speech.js','motion.js','cluster-motion.js','data-motion.js','responsive.js','composition.js','charts-composition.js','data.js','public-sheet.js','data-export.js','map-source.js','heatmap-overlay.js','heatmap-interpolation.js','contour-field-image.js','projected-scalar-raster.js','accessibility.js'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const run=(command,args,cwd,env={})=>{const result=spawnSync(command,args,{cwd,encoding:'utf8',env:{...process.env,...env},maxBuffer:8_000_000});assert.equal(result.status,0,result.stdout+'\n'+result.stderr);if(command===process.execPath)assert(result.stdout.trim(),'Empty consumer output: '+command+' '+args.join(' ')+'\n'+result.stderr);return result.stdout;};
async function extract(archive,destination){
 const tar=gunzipSync(archive);await mkdir(destination,{recursive:true});
 for(let offset=0;offset+512<=tar.length;){
  const header=tar.subarray(offset,offset+512),name=header.toString('utf8',0,100).replace(/\0.*$/s,''),size=parseInt(header.toString('utf8',124,136).replace(/\0.*$/s,'').trim(),8)||0,type=header[156];if(!name)break;
  assert(name.startsWith('package/')&&!name.split('/').includes('..'),'Unexpected archive path: '+name);
  const path=join(destination,name.slice(8));if(type===0||type===48){await mkdir(dirname(path),{recursive:true});await writeFile(path,tar.subarray(offset+512,offset+512+size));}else assert(type===53,'Unexpected nonregular archive entry: '+name);
  offset+=512+Math.ceil(size/512)*512;
 }
}
// Node resolves macOS /var symlinks before the loader observes module URLs.
const directory=await realpath(await mkdtemp(join(tmpdir(),'neural-maps-packaged-modules-')));
try{
 const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8')),webBytes=await readFile(join(root,'artifacts','neural-maps-web-'+pkg.version+'.tgz'));
 const coreRoot=resolve(dirname(fileURLToPath(import.meta.resolve('@neural-maps/core'))),'..'),corePkg=JSON.parse(await readFile(join(coreRoot,'package.json'),'utf8'));
 // Pack the currently resolved dependency, never infer a sibling repository's src/dist or use the network.
 run('npm',['pack','--ignore-scripts','--pack-destination',directory,'--cache',join(directory,'npm-cache')],coreRoot,{npm_config_offline:'true',npm_config_update_notifier:'false'});
 const coreBytes=await readFile(join(directory,'neural-maps-core-'+corePkg.version+'.tgz'));
 const scope=join(directory,'node_modules','@neural-maps'),web=join(scope,'web'),core=join(scope,'core');await extract(webBytes,web);await extract(coreBytes,core);
 await writeFile(join(directory,'package.json'),JSON.stringify({private:true,type:'module'}));
 const installed=JSON.parse(await readFile(join(web,'package.json'),'utf8'));assert.deepEqual(installed.exports,pkg.exports);
 for(const [name,values] of Object.entries(entries)){
  const entry=installed.exports['./'+name];assert(entry?.types&&entry?.import,name);assert(entry.import.startsWith('./dist/'));assert(entry.types.startsWith('./dist/'));
  await readFile(join(web,entry.import));await readFile(join(web,entry.types));assert(values.length>0);
 }
 const loader=join(directory,'trace-loader.mjs');await writeFile(loader,`import {appendFileSync} from 'node:fs';
export async function load(url,context,next){if(url.includes('/node_modules/@neural-maps/')||process.env.NEURAL_MODULE_SPLIT_PREFIX&&url.startsWith(process.env.NEURAL_MODULE_SPLIT_PREFIX))appendFileSync(process.env.NEURAL_MODULE_TRACE,JSON.stringify(url)+'\\n');return next(url,context);}
`);
 const consumer=join(directory,'consumer.mjs');await writeFile(consumer,`import assert from 'node:assert/strict';
const name=process.argv[2];let reads=0,fetchCalls=0;globalThis.fetch=()=>{fetchCalls++;throw new Error('Unexpected acquisition');};
for(const key of ['document','window','HTMLElement','Image','AudioContext','speechSynthesis','requestAnimationFrame'])Object.defineProperty(globalThis,key,{configurable:true,get(){reads++;throw new Error('Unexpected browser global: '+key);}});
const module=await import('@neural-maps/web/'+name);assert.equal(reads,0);
const expected=JSON.parse(process.env.NEURAL_EXPECTED_EXPORTS);assert.deepEqual(Object.keys(module).sort(),expected.sort());for(const value of Object.values(module))assert.equal(typeof value,'function');
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
if(name==='data'){const parsed=ok(module.parseCsv('id,value\\na,0\\nb,'));assert.deepEqual(parsed.rows,[['a','0'],['b','']]);const transformed=ok(module.transformMapTable({columns:['metric','a','b','c'],rows:[['value',0,null,undefined]]},{transpose:true}));assert.deepEqual(transformed.table.rows,[['a',0],['b',null],['c',undefined]]);assert.equal(transformed.original.rows[0][3],undefined);}
if(name==='sonification'){const score=ok(module.prepareSonificationTimeline([{id:'a',value:0},{id:'b',value:5}]));assert.equal(Buffer.from(ok(module.exportSonificationMidi(score))).toString('ascii',0,4),'MThd');assert.equal(Buffer.from(ok(module.exportSonificationWav(score))).toString('ascii',0,4),'RIFF');const together=ok(module.prepareSonificationComposition([{id:'regions',timeline:score},{id:'cities',timeline:score}],{order:'simultaneous'}));assert.equal(together.events.length,4);assert.equal(Buffer.from(ok(module.exportSonificationMidi(together))).readUInt16BE(8),1);assert.equal(Buffer.from(ok(module.exportSonificationWav(together))).toString('ascii',0,4),'RIFF');}
if(name==='ssr'){const {prepareMap}=await import('@neural-maps/core');const prepared=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'source-a',properties:{name:'Literal <source>'},geometry:{type:'Polygon',coordinates:[[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]]]}}]},{source:{title:'Authored SSR fixture',url:'local:',license:'Fixture',version:'1',attribution:'No administrative geography'}}));const frame=ok(module.planWebMap(prepared,{data:[{featureId:'source-a',value:0}]}));assert.equal(frame.baseFeatures[0].value,0);assert(ok(module.renderMapSvg(prepared,{title:'Literal <title>',data:[{featureId:'source-a',value:0}]})).includes('Literal &lt;title&gt;'));const globe=module.getMapGlobe(ok(module.planWebMap(prepared,{projection:'orthographic',width:320,height:240})),{});assert(globe&&Number.isFinite(globe.cx)&&Number.isFinite(globe.cy)&&globe.radius>0);assert.equal(module.getMapGlobe(frame,{}),undefined);}
assert.equal(reads,0);assert.equal(fetchCalls,0);console.log(JSON.stringify({entry:name,exports:Object.keys(module).sort(),browserGlobalReads:reads,fetchCalls}));
`);
 const native=[];
 for(const [name,values] of Object.entries(entries)){
  const trace=join(directory,name+'-trace.jsonl'),result=JSON.parse(run(process.execPath,['--no-warnings','--experimental-loader',pathToFileURL(loader).href,consumer,name],directory,{NEURAL_MODULE_TRACE:trace,NEURAL_EXPECTED_EXPORTS:JSON.stringify(values)}));
  const urls=[...new Set((await readFile(trace,'utf8')).trim().split('\n').map(line=>JSON.parse(line)))];const webModules=urls.filter(url=>url.startsWith(pathToFileURL(web+'/').href)).map(url=>relative(web,fileURLToPath(url))).sort(),coreModules=urls.filter(url=>url.startsWith(pathToFileURL(core+'/').href)).map(url=>relative(core,fileURLToPath(url))).sort();
  assert(!webModules.includes('dist/index.js'),name+' imported the broad Web barrel');if(name!=='map')assert(!webModules.includes('dist/webgl.js'),name+' unexpectedly imported WebGL');
  if(name==='map')for(const owner of optionalOwners)assert(!webModules.includes('dist/'+owner),'Base map imported optional owner '+owner);
  if(name==='data')for(const owner of ['motion.js','composition.js','sonification.js','heatmap-overlay.js','accessibility.js'])assert(!webModules.includes('dist/'+owner),'Data imported optional owner '+owner);
  native.push({...result,webModules,coreModules,coreModuleBytes:(await Promise.all(coreModules.map(async path=>(await readFile(join(core,path))).length))).reduce((sum,n)=>sum+n,0),webModuleBytes:(await Promise.all(webModules.map(async path=>(await readFile(join(web,path))).length))).reduce((sum,n)=>sum+n,0)});
 }
 // Existing root imports keep identical function objects; the adapter-specific SSR globe helper has always been scoped to /ssr. Separate from isolated traces above.
 const compatibility=join(directory,'compatibility.mjs');await writeFile(compatibility,`import assert from 'node:assert/strict';const root=await import('@neural-maps/web');for(const name of ${JSON.stringify(Object.keys(entries))}){const entry=await import('@neural-maps/web/'+name);for(const [key,value] of Object.entries(entry)){if(name==='adapter'||name==='ssr'&&key==='getMapGlobe'){assert(!Object.hasOwn(root,key));continue;}assert.equal(root[key],value,name+':'+key);}}await assert.rejects(import('@neural-maps/web/dist/data.js'),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});console.log('Root compatibility and package boundary verified.');`);run(process.execPath,[compatibility],directory);
 const lazy=join(directory,'lazy.mjs');await writeFile(lazy,`import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';const trace=()=>readFileSync(process.env.NEURAL_MODULE_TRACE,'utf8');const map=await import('@neural-maps/web/map');assert.equal(typeof map.createMap,'function');const before=trace();for(const name of ${JSON.stringify(optionalOwners)})assert(!before.includes('/web/dist/'+name),name);const data=await import('@neural-maps/web/data');assert.equal(typeof data.transformMapTable,'function');const after=trace();assert(after.includes('/web/dist/data.js'));assert(!after.includes('/web/dist/sonification.js'));assert(!after.includes('/web/dist/index.js'));console.log(JSON.stringify({baseMapWithoutOptionalOwners:true,dataLoadedAfterDynamicImport:true,sonificationStillAbsent:true}));`);
 const lazyResult=JSON.parse(run(process.execPath,['--no-warnings','--experimental-loader',pathToFileURL(loader).href,lazy],directory,{NEURAL_MODULE_TRACE:join(directory,'lazy-trace.jsonl')}));
 const source=Object.entries(entries).map(([name,values],index)=>`import {${values.map(value=>value+' as module'+index+'_'+value).join(',')}} from '@neural-maps/web/${name}';`).join('\n')+`
import type {MapController,MapItemReference,MapOptions} from '@neural-maps/web/map';
import type {MapTableTransformOptions,MapTableTransform,DataLoaderOptions,MapLayerChange,MapDataBundleOptions,MapCatalogLoader} from '@neural-maps/web/data';
import type {MapSonificationOptions,SonificationTimeline} from '@neural-maps/web/sonification';
import type {MapMotionOptions,MapClusterMotionOptions,MapDataMotionOptions} from '@neural-maps/web/motion';
import type {MapResponsiveOptions} from '@neural-maps/web/responsive';
import type {MapCompositionOptions} from '@neural-maps/web/composition';
import type {HeatmapImageOptions,HeatmapOverlayOptions,PreparedHeatmapGrid} from '@neural-maps/web/heatmap';
import type {MapAccessibilityOptions} from '@neural-maps/web/accessibility';
import type {PreparedMap,MapFrame,MapResult} from '@neural-maps/web/ssr';
declare const map:MapController;declare const source:PreparedMap;declare const grid:PreparedHeatmapGrid;declare const plannedFrame:MapFrame;
const options:MapOptions={
  data:[{featureId:'a',value:0}],tooltip:{hideDelay:100},
  onEvent:event=>{if(event.type==='pointer'){const lon:EventCoordinate=event.coordinate;void lon;}},
  onPointSelect:point=>{const identity:string=point.id;void identity;},
};
type EventCoordinate=readonly [number,number]|undefined;
const reference:MapItemReference={kind:'bubble',id:'a',layerId:'readings',viewId:'detail'};
map.activateItem(reference);
const layerChanges:readonly MapLayerChange[]=[{action:'patchPoints',id:'readings',changes:[{id:'a',value:0}]}];
module1_updateMapLayers(map,layerChanges);
declare const catalogs:MapCatalogLoader;
const bundleOptions:MapDataBundleOptions={table:{idKey:'countryCode',valueKey:'current',mapKey:'code'}};
module1_loadMapData(catalogs,'example',[{countryCode:'001',current:0}],bundleOptions);

const tableOptions:MapTableTransformOptions={startRow:0,endColumn:2,transpose:true};
const table:MapResult<MapTableTransform>=module1_transformMapTable({columns:['metric','a'],rows:[['value',0]]},tableOptions);
const loader:DataLoaderOptions={load:async()=>[{featureId:'a',value:0}]};module1_createDataLoader(map,loader);
const audio:MapSonificationOptions={volume:0.2};module2_createSonification(map,audio);
const motion:MapMotionOptions={duration:200,reducedMotion:'respect'};const clusters:MapClusterMotionOptions={duration:200};const updates:MapDataMotionOptions={layers:['readings'],duration:200};module3_createMapMotion(map,motion);module3_createMapClusterMotion(map,clusters);module3_createMapDataMotion(map,updates);
const responsive:MapResponsiveOptions={rules:[]};module4_createMapResponsive(map,responsive);
const composition:MapCompositionOptions={mount:()=>({update(){},destroy(){}})};module5_createMapComposition(map,[],composition);
const image:HeatmapImageOptions={method:'nearest'};module6_renderHeatmapImage(plannedFrame,grid,image);const overlay:HeatmapOverlayOptions={layerId:'measurements'};module6_createHeatmapOverlay(map,grid,overlay);
const accessibility:MapAccessibilityOptions={table:{pageSize:6}};module7_createMapAccessibility(map,accessibility);
const frame:MapResult<MapFrame>=module8_planWebMap(source,options);module8_renderMapSvg(source,options);
export const imports=[${Object.entries(entries).flatMap(([name,values],index)=>values.map(value=>'module'+index+'_'+value)).join(',')}];
`;
 await writeFile(join(directory,'consumer.ts'),source);const compilerOptions={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.NodeNext,moduleResolution:ts.ModuleResolutionKind.NodeNext,strict:true,exactOptionalPropertyTypes:true,skipLibCheck:false,noEmit:true,types:[],lib:['lib.es2022.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']},program=ts.createProgram([join(directory,'consumer.ts')],compilerOptions),diagnostics=ts.getPreEmitDiagnostics(program);assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:p=>p,getCurrentDirectory:()=>directory,getNewLine:()=> '\n'}));
 const bundleInput=join(directory,'bundle-entry.mjs');await writeFile(bundleInput,`export const loadData=()=>import('@neural-maps/web/data');export const loadMotion=()=>import('@neural-maps/web/motion');export const loadSound=()=>import('@neural-maps/web/sonification');export {createMap} from '@neural-maps/web/map';`);
 const bundled=await build({absWorkingDir:directory,entryPoints:[bundleInput],outdir:join(directory,'split'),bundle:true,splitting:true,format:'esm',platform:'browser',target:'es2022',minify:true,metafile:true,write:false});
 const outputs=Object.entries(bundled.metafile.outputs).map(([name,output])=>({name,bytes:output.bytes,entryPoint:output.entryPoint,imports:output.imports,inputs:Object.keys(output.inputs)})),entry=outputs.find(output=>output.entryPoint===bundleInput||output.entryPoint==='bundle-entry.mjs');assert(entry,'Missing base entry chunk');assert(entry.imports.some(value=>value.kind==='dynamic-import'));assert(outputs.filter(output=>output.entryPoint?.includes('/dist/entries/')).length>=3,'Expected distinct dynamic module entry chunks');
 const byName=new Map(outputs.map(output=>[output.name,output])),initial=new Set();function visit(name){if(initial.has(name))return;initial.add(name);for(const item of byName.get(name)?.imports??[])if(!item.external&&item.kind!=='dynamic-import')visit(item.path);}visit(entry.name);
 const initialInputs=new Set([...initial].flatMap(name=>byName.get(name)?.inputs??[]));for(const owner of optionalOwners)assert(![...initialInputs].some(path=>path.endsWith('/web/dist/'+owner)),'Initial chunk closure includes optional owner '+owner);
 for(const output of bundled.outputFiles){await mkdir(dirname(output.path),{recursive:true});await writeFile(output.path,output.contents);}
 const splitConsumer=join(directory,'split-consumer.mjs'),baseOutput=resolve(directory,entry.name),dataOutput=outputs.find(output=>output.entryPoint?.endsWith('/dist/entries/data.js')),soundOutput=outputs.find(output=>output.entryPoint?.endsWith('/dist/entries/sonification.js'));assert(dataOutput&&soundOutput);
 await writeFile(splitConsumer,`import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';const trace=()=>readFileSync(process.env.NEURAL_MODULE_TRACE,'utf8');const base=await import(${JSON.stringify(pathToFileURL(baseOutput).href)});const before=trace();assert(!before.includes(${JSON.stringify(dataOutput.name.split('/').at(-1))}));assert(!before.includes(${JSON.stringify(soundOutput.name.split('/').at(-1))}));assert.equal(typeof base.createMap,'function');const data=await base.loadData();assert.equal(typeof data.parseCsv,'function');const after=trace();assert(after.includes(${JSON.stringify(dataOutput.name.split('/').at(-1))}));assert(!after.includes(${JSON.stringify(soundOutput.name.split('/').at(-1))}));console.log(JSON.stringify({initialChunksLoadedWithoutDataOrSound:true,dataChunkLoadedOnDemand:true,soundChunkStillAbsent:true}));`);
 const splitRuntime=JSON.parse(run(process.execPath,['--no-warnings','--experimental-loader',pathToFileURL(loader).href,splitConsumer],directory,{NEURAL_MODULE_TRACE:join(directory,'split-trace.jsonl'),NEURAL_MODULE_SPLIT_PREFIX:pathToFileURL(join(directory,'split')+'/').href}));
 const report={schema:'neural-maps-packaged-modules/1',versions:{node:process.version,typescript:ts.version,esbuild:esbuildVersion,web:pkg.version,core:corePkg.version},archives:{web:{bytes:webBytes.length,sha256:digest(webBytes)},core:{bytes:coreBytes.length,sha256:digest(coreBytes)}},native,lazy:lazyResult,typescript:{strict:true,exactOptionalPropertyTypes:true,skipLibCheck:false,diagnostics:0},split:{outputs,initialOutputs:[...initial],initialBytes:outputs.filter(output=>initial.has(output.name)).reduce((sum,output)=>sum+output.bytes,0),runtime:splitRuntime},limitations:'Native imports use extracted Web/Core tarballs. Entries using Core share its current broad ESM graph. The legacy Web root remains a broad static barrel; use /map to defer optional owners. Base /map retains its existing SVG/Canvas/WebGL rendering dependencies. Bundle byte counts are one minified esbuild ES2022 build, excluding source data, transport compression, browser overhead, and hardware performance. Split files are executed in Node to verify module loading, not browser network timing. SSR-safe import does not make DOM/audio owners callable without their required host.'};
 await mkdir(join(root,'artifacts'),{recursive:true});await writeFile(join(root,'artifacts/optional-modules-verification.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({entries:native.map(item=>({entry:item.entry,exports:item.exports.length,webModules:item.webModules.length,webModuleBytes:item.webModuleBytes,browserGlobalReads:item.browserGlobalReads})),lazy:lazyResult,typescriptDiagnostics:0,splitOutputs:outputs.length,initialMinifiedBytes:report.split.initialBytes,report:'artifacts/optional-modules-verification.json'},null,2));
}finally{if(process.env.NEURAL_KEEP_MODULE_CONSUMER)console.log('Consumer directory: '+directory);else await rm(directory,{recursive:true,force:true});}
