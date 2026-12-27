// Optional Chromium acceptance of public label planning and the accessible explorer.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {browserCoverage} from './browser-coverage.mjs';
import {build} from 'esbuild';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const directory=await mkdtemp(join(tmpdir(),'neural-label-accessibility-'));
const html=`<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:12px}#host{width:min(790px,100%)}</style>
<button id="before">Before map</button><div id="host"></div><button id="after">After map</button>
<script type="module">
import {createMap,createMapAccessibility,getMapLabels,prepareMap,preparePointLayer,hitTestMap,sourceCoordinateToPixel} from './sdk.js';
const ok=result=>{if(result.status==='invalid')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;};
const ring=(left,right,bottom,top)=>[[left,bottom],[right,bottom],[right,top],[left,top],[left,bottom]];
const feature=(id,name,coordinates)=>({type:'Feature',id,properties:{name,district:'North <literal>'},geometry:{type:'Polygon',coordinates}});
const data=ok(prepareMap({type:'FeatureCollection',features:[
  feature('donut','Original <land>',[ring(-20,20,-18,18),ring(-7,7,-8,8).reverse()]),
  feature('island','Original inset',[ring(42,56,-6,8)]),
  {type:'Feature',id:'no-polygon',properties:{name:'No geometry'},geometry:null},
]},{source:{title:'Synthetic label bounds',url:'local:',version:'1',license:'Authored test',attribution:'Synthetic geometry only'}}));
const points=ok(preparePointLayer([
  {id:'zero',name:'Zero point',coordinate:[-10,4],value:0},
  {id:'null',name:'Null point',coordinate:[10,4],value:null},
  {id:'absent',name:'Absent point',coordinate:[11,-7]},
  {id:'words',name:'Text marker',coordinate:[0,11],radius:0},
],{id:'cities',radius:6}));
const clustered=ok(preparePointLayer([
  {id:'cluster-a',coordinate:[-13,11],value:2},
  {id:'cluster-b',coordinate:[-13,11],value:5},
],{id:'aggregated',cluster:{enabled:true}}));
const activated=[];
const config={
  width:790,height:400,title:'Source <map>',description:'Source overview',
  projection:'equirectangular',pointLayers:[points,clustered],pointRenderer:'svg',showControls:true,showLegend:true,
  insets:[{id:'details',featureIds:['island'],shape:'ellipse',viewport:{x:64,y:51,width:32,height:43}}],
  data:[{featureId:'donut',value:0},{featureId:'island',value:null}],
  onPointSelect:point=>activated.push(point.id),
  appearance:{regionStyles:{donut:{fill:'#111111'},island:{fill:'#eeeeee'}}},
  patterns:{definitions:[{id:'marks',kind:'stripes',foreground:'#eeeeee',background:'#111111'}],assignments:[{patternId:'marks',kind:'region',id:'donut'}]},
  labels:{format:'{name} · {value}',contrast:'auto',resolve:()=>undefined,kinds:{region:true,point:{format:'{name}',showWithoutGlyph:true},cluster:{format:'{name}',rotation:12}},allowOverlap:true},
};
const map=ok(createMap(document.getElementById('host'),data,config));
const owner=ok(createMapAccessibility(map,{
  keyboard:{order:['points','regions']},pageSize:2,
  itemFormat:'{name}: {value} · {viewId}',
  announcements:{navigation:true,debounceMs:50,minIntervalMs:250},
  highContrast:true,table:{pageSize:2},
}));
window.testApi={ok,map,owner,data,getMapLabels,hitTestMap,sourceCoordinateToPixel,config,activated};
</script>`;
const results=[],errors=[];
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
let browser,server;
try{
  const output=join(directory,'sdk.js');
  await build({absWorkingDir:root,external:coverage?.external,bundle:true,format:'esm',target:'es2022',outfile:output,stdin:{resolveDir:root,contents:`
    export {createMap} from '@neural-maps/web/map';
    export {getMapLabels} from '@neural-maps/web/ssr';
    export {createMapAccessibility} from '@neural-maps/web/accessibility';
    export {prepareMap,preparePointLayer,hitTestMap,sourceCoordinateToPixel} from '@neural-maps/core';
  `}});
  const bundle=await readFile(output);
  server=createServer((request,response)=>{
    if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(coverage?.document(html)??html);}
    else if(request.url==='/sdk.js'){response.setHeader('Content-Type','text/javascript');response.end(bundle);}
    else response.writeHead(404).end();
  });
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH??undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1000,height:950},hasTouch:true});
  const external=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(!request.url().startsWith(origin+'/'))external.push(request.url());});
  await coverage?.start(page,origin);
  await page.goto(origin);
  await page.waitForFunction(()=>Boolean(window.testApi));

  const labels=await page.evaluate(()=>{
    const {map,ok,hitTestMap,sourceCoordinateToPixel,getMapLabels}=testApi,frame=map.getFrame();
    const main=ok(getMapLabels(frame)).labels;
    const inset=ok(getMapLabels(frame.insets[0].frame,undefined,'details')).labels;
    const region=main.find(label=>label.context.id==='donut');
    const hole=sourceCoordinateToPixel(frame,[0,0],'main');
    const live=[...document.querySelectorAll('text[data-map-label]')].map(node=>node.textContent);
    const exported=new DOMParser().parseFromString(map.exportSvg(),'image/svg+xml');
    return {
      anchorHit:hitTestMap(frame,region.rootAnchor.x,region.rootAnchor.y)?.id,
      holeHit:hitTestMap(frame,hole.x,hole.y)?.id,
      font:region.color,halo:region.haloColor,text:region.text,
      cluster:main.some(label=>label.context.kind==='cluster'&&label.rotation===12),
      inset:inset.map(label=>[label.context.id,label.sourceViewId,label.color]),
      insetClip:!!document.querySelector('[data-map-inset="details"] text[data-map-label]')?.closest('[data-inset-clip]'),
      live,exported:[...exported.querySelectorAll('text[data-map-label]')].map(node=>node.textContent),
      pattern:!!document.querySelector('svg pattern'),
      textMarker:main.some(label=>label.context.id==='words')&&!document.querySelector('[data-point="words"]'),
    };
  });
  assert.equal(labels.anchorHit,'donut');
  assert.equal(labels.holeHit,undefined);
  assert.deepEqual([labels.font,labels.halo],['#ffffff','#000000']);
  assert.equal(labels.text,'Original <land> · 0');
  assert(labels.cluster);
  assert.deepEqual(labels.inset,[['island','details','#000000']]);
  assert(labels.insetClip);
  assert.deepEqual([...labels.live].sort(),[...labels.exported].sort());
  assert(labels.pattern);
  assert(labels.textMarker);
  assert.equal(await page.locator('.nm-map-surface').getAttribute('role'),'group');
  assert.equal(await page.locator('svg[data-neural-map]').getAttribute('role'),'group');
  assert.equal(await page.locator('[data-map-inset="details"] > svg').first().getAttribute('role'),'group');
  assert.equal(await page.evaluate(()=>new DOMParser().parseFromString(testApi.map.exportSvg(),'image/svg+xml').documentElement.getAttribute('role')),'img');
  results.push({interiorSourceLabel:true,sameLabelScene:true,insetClip:true,clusterRotation:true,pattern:true,textMarker:true});

  const layers=page.getByRole('group',{name:'Capas del mapa',exact:true});
  const layerToggle=layers.getByRole('checkbox',{name:'cities',exact:true});
  assert(await layerToggle.isChecked());
  await layerToggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await layerToggle.isChecked(),false);
  await page.keyboard.press('Space');
  assert(await layerToggle.isChecked());
  const navigation=page.locator('.nm-map-controls');
  assert.equal(await navigation.getByRole('button').count(),3);
  for(const label of await navigation.getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label'))))assert(label);
  const explorer=page.locator('.nm-map-accessibility');
  assert.equal(await explorer.locator('h2').textContent(),'Source <map> · exploración y datos');
  const titleId=await explorer.locator('h2').getAttribute('id');
  assert.equal(await explorer.getAttribute('aria-labelledby'),titleId);
  assert((await explorer.locator('[id$="-summary"]').textContent()).startsWith('Source overview'));
  await page.evaluate(()=>testApi.ok(testApi.owner.focusItem({kind:'point',id:'zero',layerId:'cities'})));
  const currentText=()=>page.locator(':focus').textContent();
  assert.equal(await currentText(),'Zero point: 0 · main');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(()=>testApi.activated),['zero']);
  await page.keyboard.press('ArrowRight');
  assert.equal(await currentText(),'Null point: nulo · main');
  await page.keyboard.press('ArrowRight');
  assert.equal(await currentText(),'Absent point: sin medición · main');
  assert.equal(await explorer.locator('[data-map-a11y-item]').count(),2);
  await page.evaluate(()=>testApi.ok(testApi.map.setCamera({zoom:1.1,panX:0,panY:0})));
  assert.equal(await currentText(),'Absent point: sin medición · main');
  await page.waitForFunction(()=>document.querySelector('[data-map-a11y-status]').textContent.includes('Vista del mapa actualizada'));
  await page.evaluate(()=>testApi.ok(testApi.owner.focusItem({kind:'region',id:'island',viewId:'details'})));
  assert.equal(await currentText(),'Original inset: nulo · details');
  await page.evaluate(()=>testApi.ok(testApi.map.setInsetCamera('details',{zoom:1.05,panX:0,panY:0})));
  assert.equal(await currentText(),'Original inset: nulo · details');
  const sameAfterCamera=await page.evaluate(()=>{
    const {map}=testApi;
    const live=[...document.querySelectorAll('[data-map-inset="details"] text[data-map-label]')].map(node=>node.textContent);
    const exported=new DOMParser().parseFromString(map.exportSvg(),'image/svg+xml');
    const saved=[...exported.querySelectorAll('[data-map-inset="details"] text[data-map-label]')].map(node=>node.textContent);
    return live.length>0&&JSON.stringify(live)===JSON.stringify(saved);
  });
  assert(sameAfterCamera);
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('[data-map-a11y-item]:focus').count(),0);
  assert.equal(await explorer.locator('tbody tr').count(),2);
  await explorer.locator('[data-map-a11y-table-next]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await explorer.locator('tbody tr').count(),1);
  assert.equal(await explorer.locator('tbody tr td').first().textContent(),'no-polygon');
  assert.equal(await explorer.locator('tbody tr td').nth(3).textContent(),'absent');
  assert.equal(await currentText(),'Página anterior');
  const tableStatus=explorer.locator('[data-map-a11y-table-status][role="status"]');
  await page.waitForFunction(()=>document.querySelector('[data-map-a11y-table-status]')?.textContent.includes('Página 2'));
  assert.equal(await tableStatus.textContent(),'Tabla original. Página 2 de 2; 3 filas.');
  assert.equal(await tableStatus.getAttribute('aria-live'),'polite');
  assert.equal(await tableStatus.getAttribute('aria-atomic'),'true');
  await page.locator('#after').focus();
  await page.evaluate(()=>testApi.ok(testApi.map.setCamera({zoom:1.08,panX:0,panY:0})));
  assert.equal(await currentText(),'After map');
  results.push({keyboardOrder:true,pagedFocus:true,viewFocusRestoration:true,externalFocusPreserved:true,navigationAnnouncement:true,originalTable:true,nativeLegendKeyboard:true,tabLeavesItems:true,exportAgreesAfterCamera:true,nativePointActivation:true,namedMapControls:true});

  await page.setViewportSize({width:390,height:900});
  await page.addStyleTag({content:'html{font-size:32px}'});
  await page.emulateMedia({forcedColors:'active'});
  await page.evaluate(()=>testApi.ok(testApi.owner.focusItem({kind:'point',id:'zero',layerId:'cities'})));
  const zoom=await explorer.evaluate(node=>{
    const button=node.querySelector('[data-map-a11y-item][tabindex="0"]'),rect=button.getBoundingClientRect();
    return {
      font:getComputedStyle(node).fontSize,outline:getComputedStyle(button).outlineWidth,
      width:rect.width,height:rect.height,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth,
      forced:matchMedia('(forced-colors:active)').matches,
    };
  });
  assert.equal(zoom.font,'28px');
  assert(parseFloat(zoom.outline)>=3);
  assert(zoom.width>=44&&zoom.height>=44,JSON.stringify(zoom));
  assert.equal(zoom.viewport,zoom.scrollWidth);
  assert(zoom.forced);
  const target=explorer.locator('[data-map-a11y-item][tabindex="0"]');
  await target.scrollIntoViewIfNeeded();
  const bounds=await target.boundingBox();
  await page.touchscreen.tap(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  assert.deepEqual(await page.evaluate(()=>testApi.activated),['zero','zero']);
  await page.evaluate(()=>testApi.owner.destroy());
  assert.equal(await page.locator('.nm-map-surface:focus').count(),1);
  assert.equal(await explorer.count(),0);
  await page.evaluate(()=>testApi.map.destroy());
  results.push({enlargedText:true,forcedColors:true,minimumTargets:true,emulatedTap:true,focusReturnedOnDestroy:true,zoom});
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  await coverage?.stop(page);await coverage?.write();
  const report={schema:'neural-maps-label-accessibility-browser/1',browser:browser.version(),results,errors,external,limits:'Author-created geometry in headless Chromium. Enlarged root text, forced colors and touch are emulated. Physical touch, assistive technology and WCAG require separate testing.'};
  if(process.env.NEURAL_MAPS_LABEL_A11Y_REPORT)await writeFile(process.env.NEURAL_MAPS_LABEL_A11Y_REPORT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser?.close();
  if(server)await new Promise(resolve=>server.close(resolve));
  await rm(directory,{recursive:true,force:true});
}
