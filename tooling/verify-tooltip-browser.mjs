// Optional Chromium acceptance of tooltip placement and shared source contexts.
// All shapes/observations below are authored synthetic fixtures, not real boundaries.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createServer} from 'node:http';import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';import {tooltipBrowserSdk} from './tooltip-browser-sdk.mjs';
import {browserCoverage} from './browser-coverage.mjs';
const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const directory=await mkdtemp(join(tmpdir(),'neural-tooltip-browser-')),results=[],errors=[],external=[];
const reportPath=process.env.NEURAL_MAPS_TOOLTIP_BROWSER_REPORT??fileURLToPath(new URL('../artifacts/tooltip-browser-verification.json',import.meta.url));
let browser,server;
const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;min-height:1800px"><div style="height:460px" aria-hidden="true"></div><div id="host" style="margin-left:40px;width:min(600px,calc(100vw - 80px))"></div>
<script type="module">
import * as sdk from './sdk.js';window.sdk=sdk;window.ok=r=>{if(r.status!=='ok')throw Error(r.diagnostic.code+': '+r.diagnostic.message);return r.value;};
const ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],raw={type:'FeatureCollection',features:[
 {type:'Feature',id:'fixture-main',properties:{name:'Synthetic main'},geometry:{type:'Polygon',coordinates:[ring(-20,-12,40,24)]}},
 {type:'Feature',id:'fixture-island',properties:{name:'Synthetic inset'},geometry:{type:'Polygon',coordinates:[ring(43,-7,12,14)]}}
]};
const rows=['zero','null','absent'].map(kind=>['main','inset'].map(view=>({id:view+'-'+kind,name:'Synthetic '+view+' '+kind,coordinate:view==='main'?[0,0]:[48,0],...(kind==='zero'?{value:0}:kind==='null'?{value:null}:{})})));
const data=ok(sdk.prepareMap(raw,{source:{title:'Synthetic tooltip acceptance fixture',url:'local:',license:'Authored test',version:'1',attribution:'Synthetic shapes only'}}));
const layers=rows.map((points,index)=>ok(sdk.preparePointLayer(points,{id:['zero','null','absent'][index],radius:36,color:['#123456','#654321','#345678'][index],opacity:1})));
const originals=JSON.stringify({raw,rows,layers}),before=JSON.stringify(data);window.map=ok(sdk.createMap(document.getElementById('host'),data,{height:420,projection:'equirectangular',pointLayers:layers,pointRenderer:'svg',showControls:false,showLegend:false,colorLegend:false,bubbleLegend:false,showLabels:false,onHover:context=>{window.lastHover=context;},insets:[{id:'fixture-inset',featureIds:['fixture-island'],viewport:{x:65,y:55,width:30,height:38},padding:8}],tooltip:{position:'point',formatter:()=>({title:'Stable tooltip',lines:['Bounded placement']})}}));
window.originalsIntact=()=>map.getData()===data&&JSON.stringify(data)===before&&JSON.stringify({raw,rows,layers})===originals;
window.locationFor=(view='main',dx=0)=>{const frame=map.getFrame(),pixel=sdk.sourceCoordinateToPixel(frame,view==='main'?[0,0]:[48,0],view==='main'?'main':'fixture-inset'),surface=document.querySelector('.nm-map-surface').getBoundingClientRect();return {x:surface.left+pixel.x*surface.width/frame.width+dx,y:surface.top+pixel.y*surface.height/frame.height};};
window.sharedState=()=>window.lastShared&&({viewId:lastShared.viewId,truncated:lastShared.truncated,limit:lastShared.limit,items:lastShared.items.map(item=>({layerId:item.layerId,id:item.id,viewId:item.viewId,value:item.sourceValue,availability:item.availability}))});
window.enableShared=(maxItems=3)=>ok(map.updateOptions({tooltip:{shared:{kinds:['point'],maxItems},sharedFormatter:context=>{window.lastShared=context;return {title:'Shared synthetic observations',lines:context.items.map(item=>item.layerId+': '+(item.availability==='value'?String(item.sourceValue):item.availability))};}}}));
window.singleState=key=>{const c=window[key];return c&&{kind:c.kind,id:c.id,viewId:c.viewId,layerId:c.layerId,value:c.value,sourceValue:c.sourceValue,availability:c.availability,aggregate:c.aggregate,ownSourceValue:Object.hasOwn(c,'sourceValue'),ownAvailability:Object.hasOwn(c,'availability'),ownAggregate:Object.hasOwn(c,'aggregate')};};
window.enableSingle=(kind,defaults=false)=>{window.lastSingle=undefined;window.lastHover=undefined;return ok(map.updateOptions({hiddenLayers:['zero','null','absent'].filter(id=>id!==kind),tooltip:defaults?{}:{formatter:context=>{window.lastSingle=context;return context.name;}}}));};
window.ready=true;
</script></body></html>`;
const close=(actual,expected,message)=>assert(Math.abs(actual-expected)<=1,message??`${actual} != ${expected}`);
async function point(page,view='main',dx=0){return page.evaluate(({view,dx})=>locationFor(view,dx),{view,dx});}
async function tooltipBox(page){const locator=page.locator('[role="tooltip"]');await locator.waitFor({state:'visible'});return locator.boundingBox();}
async function pointer(page,view='main',dx=0){const at=await point(page,view,dx);await page.mouse.move(at.x,at.y);return tooltipBox(page);}
async function inBounds(page){const state=await page.evaluate(()=>{const tip=document.querySelector('[role="tooltip"]').getBoundingClientRect(),viewport=document.querySelector('.nm-map>div').getBoundingClientRect();return {tip:{left:tip.left,right:tip.right,top:tip.top,bottom:tip.bottom},viewport:{left:viewport.left,right:viewport.right,top:viewport.top,bottom:viewport.bottom}};});for(const key of ['left','top'])assert(state.tip[key]>=state.viewport[key]+7,JSON.stringify(state));for(const key of ['right','bottom'])assert(state.tip[key]<=state.viewport[key]-7,JSON.stringify(state));return state;}
async function assertShared(page,view,expectedLayers,truncated){
 const state=await page.evaluate(()=>sharedState()),viewId=view==='main'?'main':'fixture-inset';assert.equal(state.viewId,viewId);assert.equal(state.truncated,truncated);assert.equal(state.limit,truncated?2:3);assert.deepEqual(state.items.map(item=>item.layerId),expectedLayers);
 for(const item of state.items){assert.equal(item.id,view+'-'+item.layerId);assert.equal(item.viewId,viewId);assert.equal(item.availability,item.layerId==='zero'?'value':item.layerId);assert.equal(item.value,item.layerId==='zero'?0:item.layerId==='null'?null:undefined);}
 assert.equal(await page.locator('[role="tooltip"]').getAttribute('data-tooltip-count'),String(expectedLayers.length));assert.equal(await page.locator('[role="tooltip"]').getAttribute('data-tooltip-truncated'),String(truncated));return state;
}
async function assertSingle(page,view,kind,channel){
 const expected={kind:'point',id:view+'-'+kind,viewId:view==='main'?'main':'fixture-inset',layerId:kind,value:kind==='zero'?0:null,availability:kind==='zero'?'value':kind,aggregate:false,ownSourceValue:true,ownAvailability:true,ownAggregate:true,sourceValue:kind==='absent'?undefined:kind==='zero'?0:null};
 const contexts=await page.evaluate(()=>({formatter:singleState('lastSingle'),hover:singleState('lastHover')}));assert.deepEqual(contexts.formatter,expected,channel+' formatter '+view+' '+kind);assert.deepEqual(contexts.hover,expected,channel+' onHover '+view+' '+kind);return contexts;
}
async function singleDesktop(page){
 for(const view of ['main','inset'])for(const kind of ['zero','null','absent']){
  await page.mouse.move(5,5);await page.evaluate(kind=>enableSingle(kind),kind);await pointer(page,view,-1);await pointer(page,view,0);await assertSingle(page,view,kind,'pointer');
  const target=page.locator('[data-point="'+view+'-'+kind+'"][data-layer="'+kind+'"]');await target.focus();await tooltipBox(page);await assertSingle(page,view,kind,'focus');await page.keyboard.press(']');await tooltipBox(page);await assertSingle(page,view,kind,'keyboard');
  await page.evaluate(kind=>enableSingle(kind,true),kind);await page.mouse.move(5,5);await pointer(page,view);const text=await page.locator('[role="tooltip"]').textContent(),expected=kind==='zero'?' · 0':kind==='null'?'Sin datos (null)':'Sin valor';assert(text.includes(expected),text);results.push({singleDesktop:view,state:kind,pointer:true,focus:true,keyboard:true,onHover:true,defaultText:text});
 }
 await page.evaluate(()=>{ok(map.updateOptions({hiddenLayers:[]}));});
}
try{
 const {bundle,entryMode}=await tooltipBrowserSdk(directory,coverage);
 server=createServer((request,response)=>{if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(coverage?.document(html)??html);}else if(request.url==='/sdk.js'){response.setHeader('Content-Type','text/javascript');response.end(bundle);}else response.writeHead(404).end();});
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes)});const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
 const observe=page=>{page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(origin+'/'))external.push(request.url());});};
 const context=await browser.newContext({viewport:{width:1000,height:900}}),page=await context.newPage();observe(page);
 await coverage?.start(page,origin);
 await page.goto(origin);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>scrollTo(0,240));assert.equal(await page.evaluate(()=>scrollY),240);
 for(const view of ['main','inset']){
  await page.evaluate(()=>ok(map.updateOptions({tooltip:{position:'point',formatter:()=>({title:'Stable tooltip',lines:['Bounded placement']})}})));
  const anchored=await pointer(page,view,-8),same=await pointer(page,view,8);close(same.x,anchored.x);close(same.y,anchored.y);await inBounds(page);
  await page.evaluate(()=>ok(map.updateOptions({tooltip:{position:'pointer',formatter:()=>({title:'Stable tooltip',lines:['Bounded placement']})}})));
  const following=await pointer(page,view,-8),moved=await pointer(page,view,8);close(moved.x-following.x,16);close(moved.y,following.y);await inBounds(page);
  for(const corner of ['top-left','top-right','bottom-left','bottom-right']){
   await page.evaluate(corner=>ok(map.updateOptions({tooltip:{position:'fixed',fixedPosition:corner,offset:12,formatter:()=>({title:'Stable tooltip',lines:['Bounded placement']})}})),corner);
   const box=await pointer(page,view,-8),unchanged=await pointer(page,view,8),bounds=await inBounds(page);close(unchanged.x,box.x);close(unchanged.y,box.y);
   close(corner.endsWith('left')?box.x:box.x+box.width,corner.endsWith('left')?bounds.viewport.left+12:bounds.viewport.right-12);close(corner.startsWith('top')?box.y:box.y+box.height,corner.startsWith('top')?bounds.viewport.top+12:bounds.viewport.bottom-12);
  }
  const selector='[data-point="'+view+'-zero"][data-layer="zero"]';await page.locator(selector).focus();await tooltipBox(page);const id=await page.locator('[role="tooltip"]').getAttribute('id');assert.equal(await page.locator(selector).getAttribute('aria-describedby'),id);await page.keyboard.press('Escape');await page.locator('[role="tooltip"]').waitFor({state:'hidden'});assert.equal(await page.locator(selector).getAttribute('aria-describedby'),null);assert.equal(await page.locator('[aria-describedby]').count(),0);
  results.push({view,pointAnchored:true,pointerDelta:16,fixedCorners:4,scroll:true,focusEscapeAria:true});
 }
 await singleDesktop(page);
 for(const renderer of ['svg','canvas','webgl']){
  await page.mouse.move(5,5);
  await page.evaluate(renderer=>{
   enableSingle('zero',true);
   ok(map.updateOptions({pointRenderer:renderer,appearance:{pointHover:{stroke:'#123456'}}}));
   window.hoverFrame=map.getFrame();
  },renderer);
  for(const view of ['main','inset']){
   await pointer(page,view);
   const outline=page.locator('[data-point-hover]');
   assert.equal(await outline.count(),1);
   assert.equal(await outline.getAttribute('data-point-hover'),view+'-zero');
   assert.equal(await outline.getAttribute('data-point-hover-view'),view==='main'?'main':'fixture-inset');
   const surface=view==='main'?page.locator('.nm-map-surface'):page.locator('[data-map-inset="fixture-inset"]');
   assert.equal(await surface.getAttribute('data-point-renderer'),renderer);
   assert.equal(await outline.locator('circle').getAttribute('r'),'38');
   assert(await page.evaluate(()=>map.getFrame()===hoverFrame));
   await page.mouse.move(5,5);
   assert.equal(await outline.count(),0);
   results.push({pointHover:renderer,view,originalRadius:36,outlineRadius:38,frameReused:true});
  }
 }
 await page.evaluate(()=>ok(map.updateOptions({pointRenderer:'svg',appearance:{},hiddenLayers:[]})));

 for(const view of ['main','inset']){
  await page.evaluate(()=>enableShared(2));await pointer(page,view);await assertShared(page,view,['absent','null'],true);
  await page.evaluate(()=>enableShared(3));await pointer(page,view);const complete=await assertShared(page,view,['absent','null','zero'],false);
  await page.locator('[data-point="'+view+'-zero"][data-layer="zero"]').focus();await tooltipBox(page);await assertShared(page,view,['absent','null','zero'],false);
  await page.evaluate(()=>ok(map.setLayerVisibility('absent',false)));await pointer(page,view);await assertShared(page,view,['null','zero'],false);await page.evaluate(()=>ok(map.setLayerVisibility('absent',true)));
  results.push({sharedMouseFocus:view,oneOwningView:true,complete,truncatedAt2:true,hiddenLayer:true});
 }
 assert(await page.evaluate(()=>originalsIntact()));await page.evaluate(()=>map.destroy());assert.equal(await page.locator('.nm-map,[role="tooltip"]').count(),0);
 await coverage?.stop(page);
 await context.close();
 const phoneContext=await browser.newContext({viewport:{width:390,height:900},deviceScaleFactor:3,isMobile:true,hasTouch:true}),phone=await phoneContext.newPage();observe(phone);
 await coverage?.start(phone,origin);
 await phone.goto(origin);await phone.waitForFunction(()=>window.ready);await phone.evaluate(()=>{scrollTo(0,300);enableShared(3)});assert.equal(await phone.evaluate(()=>scrollY),300);const cdp=await phoneContext.newCDPSession(phone);
 for(const view of ['main','inset']){
  const at=await point(phone,view);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x,y:at.y,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await tooltipBox(phone);await assertShared(phone,view,['absent','null','zero'],false);await inBounds(phone);
  await phone.keyboard.press('Escape');await phone.locator('[role="tooltip"]').waitFor({state:'hidden'});assert.equal(await phone.locator('[aria-describedby]').count(),0);results.push({sharedCdpTap:view,dpr:3,viewport:390,scroll:true,oneOwningView:true,escapeCleanup:true});
 }
 for(const view of ['main','inset'])for(const kind of ['zero','null','absent']){
  await phone.waitForTimeout(450);await phone.evaluate(kind=>enableSingle(kind),kind);const at=await point(phone,view);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x,y:at.y,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await tooltipBox(phone);await assertSingle(phone,view,kind,'CDP tap');
  await phone.waitForTimeout(450);await phone.evaluate(kind=>enableSingle(kind,true),kind);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x,y:at.y,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await tooltipBox(phone);const text=await phone.locator('[role="tooltip"]').textContent();assert(text.includes(kind==='zero'?' · 0':kind==='null'?'Sin datos (null)':'Sin valor'),text);await phone.keyboard.press('Escape');assert.equal(await phone.locator('[aria-describedby]').count(),0);results.push({singleCdpTap:view,state:kind,formatter:true,onHover:true,defaultText:text,escapeCleanup:true});
 }
 assert(await phone.evaluate(()=>originalsIntact()));assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390);await phone.evaluate(()=>map.destroy());assert.equal(await phone.locator('.nm-map,[role="tooltip"]').count(),0);
 await coverage?.stop(phone);
 await coverage?.write();
 await phoneContext.close();
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await mkdir(new URL('../artifacts/',import.meta.url),{recursive:true});
 const report={schema:'neural-maps-tooltip-browser/1',browser:browser.version(),entryMode,sdkSha256:createHash('sha256').update(bundle).digest('hex'),sourceLabel:process.env.NEURAL_MAPS_TOOLTIP_SOURCE_LABEL??null,results,errors,externalRequests:external,limits:'Authored synthetic shapes and observations; Chromium headless, CDP-emulated touch and DPR3. No physical-mobile, other-browser or assistive-technology certification. Single points verify zero/null/absence in mouse, focus, keyboard and CDP tap contexts, including default text and onHover. Other tooltip timing/portal/split options and all aggregate variants are outside this fixture.'};await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{await browser?.close();if(server)await new Promise(yes=>server.close(yes));await rm(directory,{recursive:true,force:true});}
