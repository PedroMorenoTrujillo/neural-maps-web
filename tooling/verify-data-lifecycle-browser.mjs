// Optional Chromium acceptance through the public map and data modules.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import {browserCoverage} from './browser-coverage.mjs';
const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const packageEntry=`
import {createMap} from '@neural-maps/web/map';
import {readMapHtmlTable,updateMapLayers} from '@neural-maps/web/data';
import {prepareMap,preparePointLayer,sourceCoordinateToPixel} from '@neural-maps/core';
const ok=result=>{if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;};
const region=(id,x,y)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[x,y],[x+5,y],[x+5,y+5],[x,y+5],[x,y]]]}});
const source={title:'Synthetic inset fixture',url:'local:',license:'Test',version:'1',attribution:'Not administrative boundaries'};
const data=ok(prepareMap({type:'FeatureCollection',features:[region('main',0,0),region('inset',20,20)]},{source}));
const readings=ok(readMapHtmlTable(data,document.querySelector('table')));
const cities=ok(preparePointLayer([{id:'city',coordinate:[22,22],value:0}],{id:'cities',radius:8}));
const events=[], host=document.querySelector('#host');
const map=ok(createMap(host,data,{data:readings.data,camera:{zoom:1,panX:0,panY:0},
 insets:[{id:'detail',featureIds:['inset'],viewport:{x:55,y:55,width:40,height:40},projection:'mercator',camera:{zoom:1,panX:0,panY:0}}]}));
map.subscribe(event=>events.push(event));
ok(updateMapLayers(map,[{action:'set',kind:'point',layer:cities}]));
window.qa={map,events,readings,point:()=>sourceCoordinateToPixel(map.getFrame(),[22,22],'detail'),ok};
`;
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const {outputFiles}=await build({stdin:{contents:packageEntry,resolveDir:process.cwd(),sourcefile:'data-lifecycle.mjs'},external:coverage?.external,bundle:true,write:false,format:'esm'});
const html='<html><body style="margin:0"><table hidden><tr><th>id</th><th>value</th></tr><tr><td>main</td><td>0</td></tr><tr><td>inset</td><td></td></tr></table><div id="host" style="width:760px"></div><script type="module" src="/bundle.js"></script></body></html>';
const server=createServer((req,res)=>{
 if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(outputFiles[0].contents);}
 else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(coverage?.document(html)??html);}
 else{res.writeHead(404);res.end();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try{
 browser=await chromium.launch({
   ...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),
   args:['--no-sandbox','--disable-dev-shm-usage'],
 });
 const page=await browser.newPage({viewport:{width:920,height:650}});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const origin='http://127.0.0.1:'+server.address().port;
 const external=[];
 await page.route('**/*',route=>{
   if(new URL(route.request().url()).origin===origin)return route.continue();
   external.push(route.request().url());
   return route.abort();
 });
 await coverage?.start(page,origin);
 await page.goto(origin+'/');
 await page.waitForFunction(()=>!!window.qa);
 const point=await page.evaluate(()=>qa.point());
 await page.mouse.move(point.x,point.y);
 const pointer=await page.evaluate(()=>qa.events.at(-1));
 assert.equal(pointer.type,'pointer');
 assert.equal(pointer.viewId,'detail');
 assert.equal(pointer.item.id,'city');
 assert.equal(pointer.item.sourceValue,0);
 assert(pointer.coordinate.every(value=>Math.abs(value-22)<.1));
 assert(pointer.projected.every(Number.isFinite));
 const accepted=await page.evaluate(()=>{
   const {map,events,ok}=qa,frame=map.getFrame();
   ok(map.setInsetCamera('detail',{zoom:2,panX:0,panY:0}));
   const proposal=events.at(-1);
   const item=ok(map.activateItem({kind:'point',id:'city',layerId:'cities',viewId:'detail'}));
   return {sameFrame:frame===map.getFrame(),proposal:proposal.applied,view:item.viewId};
 });
 assert.deepEqual(accepted,{sameFrame:true,proposal:false,view:'detail'});
 await page.evaluate(()=>document.querySelector('#host').style.width='530px');
 await page.waitForFunction(()=>qa.map.getFrame().width===530);
 assert(await page.evaluate(()=>qa.events.some(event=>event.type==='resize'&&event.previous.width===760&&event.size.width===530)));
 assert(await page.evaluate(()=>qa.readings.data[0].value===0&&qa.readings.data[1].value===null));
 await page.evaluate(()=>qa.map.destroy());
 assert.equal(await page.locator('#host > *').count(),0);
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
 await coverage?.stop(page);await coverage?.write();
 console.log(JSON.stringify({browser:browser.version(),insetPointer:1,controlledProposal:1,resize:1,htmlMeasurements:1,teardown:1,errors,external}));
}finally{
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
