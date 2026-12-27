// Actual Neural Charts Web on synthetic source data. Only the loopback fixture is fetched.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {browserCoverage} from './browser-coverage.mjs';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const sdk=(await build({absWorkingDir:root,stdin:{resolveDir:root,contents:`
export {createMap} from '@neural-maps/web/map';
export {createNeuralChartsComposition} from '@neural-maps/web/composition';
export {prepareAnnotationLayer,exportMapImage} from '@neural-maps/web';
export {prepareMap,preparePointLayer,sourceCoordinateToPixel} from '@neural-maps/core';
export {createChart} from '@neural-charts/web';
`},bundle:true,format:'esm',target:'es2022',write:false,...(coverage ? {external:coverage.external} : {})})).outputFiles[0].contents;
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Composition fixture</title><div id="host" style="width:800px"></div>
<script type="module">
import * as sdk from './sdk.js';
const ok=result=>{if(result.status==='invalid')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;};
const source={title:'Authored synthetic fixture',url:'local:',version:'1',license:'Test',attribution:'Synthetic boundaries'};
const region=(id,x)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[x-10,-10],[x+10,-10],[x+10,10],[x-10,10],[x-10,-10]]]}});
const data=ok(sdk.prepareMap({type:'FeatureCollection',features:[region('west',-28),region('east',30)]},{source}));
const points=ok(sdk.preparePointLayer([{id:'a',coordinate:[-28,4],value:0},{id:'b',coordinate:[30,-4]}],{id:'stations'}));
const notes=ok(sdk.prepareAnnotationLayer([
  {id:'label',kind:'label',anchor:{type:'point',layerId:'stations',id:'a'},offset:{x:12,y:110},text:'Literal <label> Ω',verticalAlign:'top'},
  {id:'fixed',kind:'circle',anchor:{type:'pixel',x:90,y:65},radius:10,style:{stroke:'#224499',fill:'#224499'}},
  {id:'inset',kind:'rectangle',anchor:{type:'point',layerId:'stations',id:'b'},width:12,height:8},
],{id:'notes'}));
window.selected=[];
window.annotations=[];
window.activation=[];
window.chartOwners=new Map();
window.map=ok(sdk.createMap(document.querySelector('#host'),data,{
  projection:'equirectangular',height:460,pointLayers:[points],showLegend:true,showControls:false,
  data:[{featureId:'west',value:0}],annotationLayers:[notes],
  insets:[{id:'focus',featureIds:['east'],viewport:{x:68,y:54,width:28,height:38},shape:'ellipse'}],
  onSelect:item=>selected.push(item?.id),
  onAnnotationSelect:item=>annotations.push(item.id),
}));
const slices=[{id:'red',label:'Red',value:2},{id:'blue',label:'Blue',value:8}];
const items=[
  {id:'pie',anchor:{type:'region',id:'west'},width:86,height:76,offset:{x:70,y:-60},connector:{stroke:'#e111bd',strokeWidth:3},data:{type:'pie',data:slices}},
  {id:'donut',anchor:{type:'point',layerId:'stations',id:'b'},width:74,height:70,offset:{x:-58,y:-15},connector:{stroke:'#e111bd',strokeWidth:3},data:{type:'donut',data:slices}},
  {id:'line',anchor:{type:'pixel',x:130,y:355},width:112,height:75,offset:{x:65,y:5},connector:{stroke:'#e111bd',strokeWidth:3},data:{type:'line',axes:{x:{type:'linear'},y:{type:'linear'}},series:[{id:'monthly',name:'Monthly',data:[{id:'jan',x:0,y:3},{id:'feb',x:1,y:7},{id:'mar',x:2,y:4}]}]}},
 {id:'legend',anchor:{type:'pixel',x:570,y:109},width:254,height:185,label:'Shared observations <A/B>',data:{type:'pie',data:slices}},
];
const mounts=new Map();
let hidden=[];
const createChart=(element,data,options,mount)=>{
 const result=sdk.createChart(element,data,options,mount);
 if(result.status==='ok')chartOwners.set(mount.instanceId,result.value);
 return result;
};
const blue={seriesId:'blue',pointId:'blue'};
window.contexts={};
window.compositionErrors=[];
window.composition=ok(sdk.createNeuralChartsComposition(map,createChart,items,{
 onError:error=>compositionErrors.push(error),
 sourceInteraction:{activate:true,activePoint:context=>context.item.id==='pie'?blue:undefined},
 resolve:context=>{
   const {item,source}=context;
   contexts[item.id]=source&&{id:source.id,value:source.value,availability:source.availability};
   let mount=mounts.get(item.id);
   if(!mount){
     mount={instanceId:'fixture-'+item.id,onPointActivate:point=>activation.push([item.id,point.id])};
     if(item.id==='legend')mount.onHiddenSeriesChange=ids=>{
       hidden=ids;
       ok(map.setLayerVisibility('stations',!hidden.includes('blue')));
       ok(composition.refresh());
     };
     mounts.set(item.id,mount);
   }
   const shared=item.data.type!=='line',full=item.id==='legend';
   const stationVisible=context.frame.layers.find(layer=>layer.id==='stations')?.visible;
   const hiddenSeriesIds=shared?[...new Set([...hidden,...(stationVisible?[]:['blue'])])]:undefined;
   return {data:item.data,options:{
     title:full?'Shared observations':item.id,animation:{enabled:false},
     tooltip:{enabled:item.id==='pie'},legend:{visible:false},
     ...(full?{responsive:[{minWidth:80,options:{legend:{visible:true}}}]}:{}),
     ...(shared?{hiddenSeriesIds}:{}),
     ...(item.id==='pie'?{selectedPoints:context.selected?[blue]:[]}:{}),
     ...(item.id==='line'?{appearance:{dataLabels:true,dataLabelLayout:'all'}}:{}),
   },mount};
 },
}));
window.svg=()=>ok(composition.exportSvg());
window.connectorPixels=async()=>{
 const blob=ok(await sdk.exportMapImage(map,{format:'png'})),bitmap=await createImageBitmap(blob);
 const canvas=document.createElement('canvas');
 canvas.width=bitmap.width;canvas.height=bitmap.height;
 const ctx=canvas.getContext('2d');
 ctx.drawImage(bitmap,0,0);
 bitmap.close();
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
 let exact=0;
 for(let i=0;i<pixels.length;i+=4)if(pixels[i]===225&&pixels[i+1]===17&&pixels[i+2]===189&&pixels[i+3]===255)exact++;
 return exact;
};
window.ready=true;
</script></html>`;
const server=createServer((request,response)=>{
 if(request.url==='/'){
   response.writeHead(200,{'content-type':'text/html; charset=utf-8'});
   response.end(coverage?.document(html) ?? html);
 }else if(request.url==='/sdk.js'){
   response.writeHead(200,{'content-type':'text/javascript'});
   response.end(sdk);
 }else response.writeHead(404).end();
});
const report={browser:'',actualCharts:[],sourceAware:false,annotation:false,selection:false,hover:false,legend:false,labels:false,svg:false,png:false,errors:[],external:[]};
let browser;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox']});
 report.browser=browser.version();
 const page=await browser.newPage({viewport:{width:1000,height:750}});
 page.setDefaultTimeout(6000);
 page.on('pageerror',error=>report.errors.push(error.message));
 page.on('request',request=>{if(!request.url().startsWith(origin+'/')&&/^https?:/.test(request.url()))report.external.push(request.url());});
 await coverage?.start(page,origin);
 await page.goto(origin);
 await page.waitForFunction(()=>window.ready);
 const item=id=>page.locator('[data-map-composition="'+id+'"]');
 assert.deepEqual(await page.evaluate(()=>compositionErrors),[]);
 const connector=id=>page.locator('[data-map-composition-connector="'+id+'"]');
 for(const id of ['pie','donut','line']){
   assert(await item(id).locator('[data-nc-web] svg').count()>0,id);
   assert.equal(await connector(id).count(),1,id);
   assert.equal(await connector(id).getAttribute('pointer-events'),'none',id);
   assert.equal(await connector(id).getAttribute('aria-hidden'),'true',id);
   report.actualCharts.push(id);
 }
 assert.equal(await item('donut').evaluate(node=>node.closest('[data-map-inset]').style.clipPath),'ellipse(50% 50% at 50% 50%)');
 assert.equal(await item('line').evaluate(node=>!!node.closest('[data-map-screen-annotations]')),true);
 assert.deepEqual(await page.evaluate(()=>contexts.pie),{id:'west',value:0,availability:'value'});
 assert.deepEqual(await page.evaluate(()=>contexts.donut),{id:'b',value:undefined,availability:'absent'});
 report.sourceAware=true;

 const annotation=page.locator('[data-annotation="label"]');
 assert((await annotation.textContent()).includes('Literal <label> Ω'));
 assert.equal(await annotation.locator('label').count(),0);
 assert.equal(await page.locator('[data-map-inset="focus"] [data-annotation="inset"]').count(),1);
 const annotationRect=annotation.locator('rect').first();
 await annotationRect.click();
 assert.deepEqual(await page.evaluate(()=>annotations),['label']);
 assert.deepEqual(await page.evaluate(()=>selected),[]);
 report.annotation=true;

 const feature=page.locator('[data-feature="west"]').first();
 await feature.hover();
 assert.equal(await item('pie').getAttribute('data-composition-hovered'),'true');
 const pieTooltip=item('pie').locator('[role=tooltip]');
 assert.equal(await pieTooltip.isVisible(),true);
 assert.match(await pieTooltip.textContent(),/Blue/);
 const hoverSvg=await page.evaluate(()=>new DOMParser().parseFromString(svg(),'image/svg+xml').querySelector('[data-map-composition-export="pie"]')?.outerHTML);
 assert.match(hoverSvg,/data-composition-hovered="true"/);
 assert.match(hoverSvg,/stroke-width="2.5"/);
 await page.mouse.move(970,650);
 assert.equal(await item('pie').getAttribute('data-composition-hovered'),'false');
 assert.equal(await pieTooltip.isVisible(),false);
 await feature.hover();
 await page.evaluate(()=>map.updateOptions({interaction:{regions:{hover:false}}}));
 assert.equal(await item('pie').getAttribute('data-composition-hovered'),'false');
 assert.equal(await pieTooltip.isVisible(),false);
 await page.evaluate(()=>map.updateOptions({interaction:{regions:{hover:true}}}));
 report.hover=true;

 await feature.click();
 assert.deepEqual(await page.evaluate(()=>chartOwners.get('fixture-pie').getSelection()),[{seriesId:'blue',pointId:'blue'}]);
 assert.equal(await item('pie').getAttribute('data-composition-selected'),'true');
 await page.evaluate(()=>map.select(null));
 assert.deepEqual(await page.evaluate(()=>chartOwners.get('fixture-pie').getSelection()),[]);
 assert.equal(await item('pie').getAttribute('data-composition-selected'),'false');
 await item('pie').locator('[data-observation]').first().click();
 assert(await page.evaluate(()=>activation.some(([item])=>item==='pie')));
 assert.deepEqual(await page.evaluate(()=>selected),['west',undefined,'west']);
 assert.equal(await page.locator('[data-feature="west"][data-selected="true"]').count()>0,true);
 assert.equal(await item('pie').getAttribute('data-composition-selected'),'true');
 report.selection=true;

 const nativeLegend=item('legend').locator('[data-action=legend]');
 assert.deepEqual(await nativeLegend.evaluateAll(items=>items.map(item=>item.title)),['Red','Blue']);
 const fullCard=await item('legend').boundingBox();
 const blueLegend=nativeLegend.filter({hasText:'Blue'});
 const buttonBox=await blueLegend.boundingBox();
 assert(buttonBox.y+buttonBox.height<=fullCard.y+fullCard.height);
 await blueLegend.click();
 assert.equal(await blueLegend.getAttribute('aria-pressed'),'false');
 assert.equal(await page.locator('[data-layer-toggle="stations"]').isChecked(),false);
 assert.deepEqual(await page.evaluate(()=>chartOwners.get('fixture-pie').getHiddenSeriesIds()),['blue']);
 assert.equal(await item('donut').count(),0);
 assert.equal(await page.evaluate(()=>composition.getState().items.find(item=>item.id==='donut').status),'unresolved');
 const hiddenSvg=await page.evaluate(()=>{
   const parsed=new DOMParser().parseFromString(svg(),'image/svg+xml');
   const blue=parsed.querySelector('[data-export-legend="blue"]');
   return {opacity:blue?.getAttribute('opacity'),label:blue?.querySelector('title')?.textContent,donut:!!parsed.querySelector('[data-map-composition-export="donut"]')};
 });
 assert.deepEqual(hiddenSvg,{opacity:'0.45',label:'Blue',donut:false});
 await blueLegend.click();
 assert.deepEqual(await page.evaluate(()=>chartOwners.get('fixture-pie').getHiddenSeriesIds()),[]);
 const mapLegend=page.locator('[data-layer-toggle="stations"]');
 await mapLegend.uncheck();
 assert.equal(await blueLegend.getAttribute('aria-pressed'),'false');
 await mapLegend.check();
 assert.equal(await blueLegend.getAttribute('aria-pressed'),'true');
 assert.equal(await connector('donut').count(),1);
 report.legend=true;

 const beforeLine=Number(await connector('line').getAttribute('x1'));
 const beforePie=Number(await connector('pie').getAttribute('x1'));
 const chartNode=await item('pie').elementHandle();
 await page.evaluate(()=>map.setCamera({zoom:1,panX:22,panY:10}));
 assert.equal(Number(await connector('line').getAttribute('x1')),beforeLine);
 assert.equal(Number(await connector('pie').getAttribute('x1')),beforePie+22);
 assert(await item('pie').evaluate((node,before)=>node===before,chartNode));

 const vector=await page.evaluate(()=>{
   const parsed=new DOMParser().parseFromString(svg(),'image/svg+xml');
   const connectors=[...parsed.querySelectorAll('[data-map-composition-connector]')];
   return {
     charts:parsed.querySelectorAll('[data-map-composition-export]').length,
     connectors:connectors.length,
     insetClip:connectors.find(node=>node.getAttribute('data-map-composition-connector')==='donut').parentElement.getAttribute('clip-path'),
     foreignObject:parsed.querySelectorAll('foreignObject').length,
     note:parsed.querySelector('[data-annotation="label"]').textContent,
     selected:parsed.querySelectorAll('[data-feature="west"][data-selected="true"]').length,
     chartSelected:parsed.querySelector('[data-map-composition-export="pie"]').getAttribute('data-composition-selected'),
     miniLabel:parsed.querySelector('[data-map-composition-export="legend"]').getAttribute('aria-label'),
     labels:[...parsed.querySelectorAll('[data-map-composition-export="line"] [data-label]')].map(item=>item.textContent),
   };
 });
 assert.equal(vector.charts,4);
 assert.equal(vector.connectors,3);
 assert.match(vector.insetClip,/-field-0\)/);
 assert.equal(vector.foreignObject,0);
 assert(vector.note.includes('Literal <label> Ω'));
 assert(vector.selected>0);
 assert.equal(vector.chartSelected,'true');
 assert.equal(vector.miniLabel,'Shared observations <A/B>');
 const liveLabels=await item('line').locator('[data-label]').allTextContents();
 assert(liveLabels.length>0);
 assert.deepEqual(vector.labels,liveLabels);
 report.labels=true;
 report.svg=true;
 assert(await page.evaluate(()=>connectorPixels())>40);
 report.png=true;

 await page.evaluate(()=>map.setLayerVisibility('stations',false));
 assert.equal(await connector('donut').count(),0);
 assert.equal(await page.evaluate(()=>composition.getState().items.find(item=>item.id==='donut').status),'unresolved');
 await page.evaluate(()=>map.setLayerVisibility('stations',true));
 assert.equal(await connector('donut').count(),1);
 await page.evaluate(()=>composition.destroy());
 assert.equal(await page.locator('[data-map-composition],[data-map-composition-connector]').count(),0);
 assert.equal(await page.locator('[data-annotation="label"]').count(),1);
 assert.equal(await page.evaluate(()=>map.getData().features.length),2);
 await page.evaluate(()=>map.destroy());
 assert.equal(await page.locator('#host .nm-map').count(),0);
 assert.deepEqual(report.errors,[]);
 assert.deepEqual(report.external,[]);
 await coverage?.stop(page);
 await coverage?.write();
 const result=JSON.stringify(report,null,2)+'\n';
 if(process.env.NEURAL_MAPS_COMPOSITION_BROWSER_REPORT)await writeFile(process.env.NEURAL_MAPS_COMPOSITION_BROWSER_REPORT,result);
 process.stdout.write(result);
}finally{
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
