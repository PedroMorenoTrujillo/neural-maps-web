// Optional real Chromium DOM/input acceptance, with a controlled browser clock.
// Shapes and observations are authored fixtures, not administrative geography.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';import {createHash} from 'node:crypto';import {tooltipBrowserSdk} from './tooltip-browser-sdk.mjs';
import {browserCoverage} from './browser-coverage.mjs';
const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const directory=await mkdtemp(join(tmpdir(),'neural-tooltip-timing-')),results=[],errors=[],external=[];
const reportPath=process.env.NEURAL_MAPS_TOOLTIP_TIMING_REPORT??fileURLToPath(new URL('../artifacts/tooltip-timing-browser.json',import.meta.url));
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
let browser,server;
const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:20px"><div id="host" style="width:min(640px,calc(100vw - 40px))"></div><script type="module">
import * as sdk from './sdk.js';window.sdk=sdk;window.ok=r=>{if(r.status!=='ok')throw Error(r.diagnostic.code+': '+r.diagnostic.message);return r.value;};
const ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],raw={type:'FeatureCollection',features:[{type:'Feature',id:'main',properties:{name:'Authored main'},geometry:{type:'Polygon',coordinates:[ring(-20,-12,40,24)]}},{type:'Feature',id:'island',properties:{name:'Authored inset'},geometry:{type:'Polygon',coordinates:[ring(43,-7,12,14)]}}]},rows=[{id:'a',coordinate:[-8,0],value:0},{id:'b',coordinate:[8,0],value:null},{id:'ia',coordinate:[46,0]},{id:'ib',coordinate:[51,0],value:1}];
const source=ok(sdk.prepareMap(raw,{source:{title:'Synthetic timing fixture',url:'local:',license:'Authored fixture',version:'1',attribution:'Not administrative geography'}})),points=ok(sdk.preparePointLayer(rows,{id:'observations',radius:22})),original=JSON.stringify({raw,rows,source,points});
window.formats=[];window.formatter=context=>{formats.push({id:context.id,viewId:context.viewId,value:context.value,availability:context.availability,time:performance.now()});return context.id+' · '+(context.availability==='absent'?'absent':context.availability==='null'?'null':String(context.sourceValue));};
window.map=ok(sdk.createMap(document.getElementById('host'),source,{height:420,projection:'equirectangular',pointLayers:[points],showLegend:false,colorLegend:false,bubbleLegend:false,showLabels:false,showControls:false,insets:[{id:'detail',featureIds:['island'],viewport:{x:65,y:55,width:30,height:40},padding:8}],tooltip:{formatter}}));
window.configure=options=>{ok(map.updateOptions({tooltip:{formatter,...options}}));window.formats=[];};
window.locationFor=(id,view='main')=>{const frame=map.getFrame(),p=sdk.sourceCoordinateToPixel(frame,rows.find(row=>row.id===id).coordinate,view),box=document.querySelector('.nm-map-surface').getBoundingClientRect();return {x:box.left+p.x*box.width/frame.width,y:box.top+p.y*box.height/frame.height};};
window.originalsIntact=()=>map.getData()===source&&JSON.stringify({raw,rows,source,points})===original;window.ready=true;
</script></body></html>`;
try{
 const {bundle,entryMode}=await tooltipBrowserSdk(directory,coverage);
 server=createServer((request,response)=>{if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(coverage?.document(html)??html);}else if(request.url==='/sdk.js'){response.setHeader('Content-Type','text/javascript');response.end(bundle);}else response.writeHead(404).end();});await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});const context=await browser.newContext({viewport:{width:1000,height:800}}),page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(origin+'/'))external.push(request.url());});
 await coverage?.start(page,origin);
 await page.clock.install({time:new Date('2030-01-01T00:00:00Z')});await page.goto(origin);await page.waitForFunction(()=>window.ready);await page.clock.pauseAt(new Date('2030-01-01T01:00:00Z'));
 const tip=page.locator('[role="tooltip"]'),shown=()=>tip.isVisible(),tick=ms=>page.clock.fastForward(ms),at=(id,view)=>page.evaluate(({id,view})=>locationFor(id,view),{id,view});
 async function move(id,view,dx=0){const p=await at(id,view);await page.mouse.move(p.x+dx,p.y);}
 async function configure(options){await page.mouse.move(5,5);await page.evaluate(options=>configure(options),options);await page.locator('.nm-map-surface').focus();}
 for(const [view,id,other] of [['main','a','b'],['detail','ia','ib']]){
  await configure({showDelay:500,hideDelay:300});await move(id,view);const start=await page.evaluate(()=>performance.now());assert.equal(await shown(),false);await tick(200);await move(id,view,1);await tick(299);assert.equal(await shown(),false);await tick(1);assert(await shown());const first=await page.evaluate(()=>formats[0]);assert.equal(first.id,id);assert.equal(first.viewId,view);assert(first.time-start>=500);await move(other,view);assert(await shown());assert.equal(await page.evaluate(()=>formats.at(-1).id),other);
  await page.mouse.move(5,5);await tick(200);assert(await shown());await move(other,view);await tick(200);assert(await shown());await page.mouse.move(5,5);await tick(300);assert.equal(await shown(),false);assert.equal(await page.locator('[aria-describedby]').count(),0);results.push({view,initialShowDelay:true,sameItemDeadlineRetained:true,visibleSwitchImmediate:true,delayedHideReentry:true});
  for(const action of ['hide','escape','camera','options','source']){
   await configure({showDelay:500,hideDelay:500});await move(id,view);assert.equal(await shown(),false);
   if(action==='escape')await page.keyboard.press('Escape');else await page.evaluate(action=>{if(action==='hide')map.hideTooltip();else if(action==='camera')map.zoomBy(1.05);else if(action==='options')ok(map.updateOptions({tooltip:{enabled:false}}));else ok(map.update(map.getData(),{pointLayers:[]}));},action);
   await tick(1000);assert.equal(await shown(),false,view+' hard cancel '+action);assert.equal(await page.evaluate(()=>formats.length),0,view+' formatter '+action);assert.equal(await page.locator('[aria-describedby]').count(),0);if(action==='source')break;
  }
  // Restore the original source layers through a fresh page for the next view.
  assert(await page.evaluate(()=>originalsIntact()));await page.reload();await page.waitForFunction(()=>window.ready);
 }
 await configure({showDelay:500,hideDelay:500});await move('a','main');await page.locator('[data-point="a"]').first().focus();assert(await shown());assert.equal(await page.evaluate(()=>formats.at(-1).value),0);await page.keyboard.press('Escape');assert.equal(await shown(),false);await tick(1000);assert.equal(await shown(),false);results.push({keyboardFocusImmediate:true,escapeCancels:true});
 await configure({stickOnContact:true,hideDelay:0});await move('a','main');assert(await shown());const box=await tip.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await tick(1000);assert(await shown());assert.equal(await page.evaluate(()=>formats.at(-1).id),'a');await page.mouse.move(5,5);await tick(1);assert.equal(await shown(),false);results.push({stickyContact:true,zeroDelayContactTransfer:true,normalLeaveCloses:true});
 await page.setViewportSize({width:390,height:800});await configure({showDelay:500,hideDelay:500});await page.locator('.nm-map-surface').focus();const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});const tap=await at('a','main');await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:tap.x,y:tap.y,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});assert(await shown());assert.equal(await page.evaluate(()=>formats.at(-1).value),0);await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});await cdp.detach();assert(await page.evaluate(()=>originalsIntact()));results.push({emulatedTapImmediate:true,originalZero:true,sourcePreserved:true});
 await configure({showDelay:500,hideDelay:500});await move('a','main');await page.evaluate(()=>map.destroy());await tick(1000);assert.equal(await page.locator('[role="tooltip"]').count(),0);assert.equal(await page.evaluate(()=>formats.length),0);results.push({destroyCancelsPending:true});
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);const report={schema:'neural-tooltip-timing-browser/1',browser:browser.version(),entryMode,sdkSha256:createHash('sha256').update(bundle).digest('hex'),results,errors,externalRequests:external,limits:'Actual Chromium DOM, pointer and keyboard input with a controlled browser clock. Authored synthetic shapes; no physical-device, real-time latency, GPU/FPS or accessibility certification. Defaults keep immediate compact tooltips. Portal/split remain outside this cohort.'};await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 await coverage?.stop(page);await coverage?.write();
}finally{await browser?.close();if(server)await new Promise(yes=>server.close(yes));await rm(directory,{recursive:true,force:true});}
