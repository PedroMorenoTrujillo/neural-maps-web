// Real browser acceptance using owned synthetic measurement fixtures only.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {browserCoverage} from './browser-coverage.mjs';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const reportFile=process.env.NEURAL_MAPS_COLOR_FIELDS_REPORT??'/tmp/neural-maps-color-fields-browser.json';
const fixture=`
import * as maps from '@neural-maps/web';
import {getTilePoint,hitTestArea,hitTestRoute,mapInsetAt} from '@neural-maps/core';
const source={title:'Authored cells',url:'local:',version:'1',license:'MIT',attribution:'Synthetic measurements'};
const host=document.getElementById('host');
const ok=result=>{if(result.status!=='ok')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;};
const expect=(value,message)=>{if(!value)throw Error(message);};
const parse=text=>new DOMParser().parseFromString(text,'image/svg+xml');
const projectionBounds={left:-Math.PI,right:Math.PI,top:-Math.PI/2,bottom:Math.PI/2};
const empty=ok(maps.prepareMap({type:'FeatureCollection',features:[]},{source}));
let owner,map,selection;
function release(){selection?.destroy();owner?.destroy();map?.destroy();selection=owner=map=undefined;}
const raw=[
 {id:'main-zero',name:'Main zero',coordinate:[-12,0],value:4},
 {id:'main-edge',name:'Main edge',coordinate:[-8,0],value:10},
 {id:'main-null',name:'Main null',coordinate:[-12,4],value:7},
 {id:'main-absent',name:'Main absent',coordinate:[-8,4],value:8},
 {id:'detail-low',name:'Detail low',coordinate:[40,0],value:20},
 {id:'detail-high',name:'Detail high',coordinate:[44,0],value:30},
];
const cellData=[{featureId:'main-zero',value:0},{featureId:'main-edge',value:10},{featureId:'main-null',value:null},
 {featureId:'detail-low',value:20},{featureId:'detail-high',value:30}];
const scale={domain:[0,30],colors:['#102080','#ed4400'],missingColor:'#cfd2d9'};
const area=ok(maps.prepareGeoHeatmapLayer(raw,{id:'measurements',source,colSize:4,rowSize:4,data:cellData,colorScale:scale,affectsMapView:true}));
const grid=ok(maps.prepareHeatmapLayerGrid(area));
const inset={id:'detail',geoBounds:{west:37,east:47,south:-3,north:3},viewport:{x:65,y:50,width:30,height:38},shape:'ellipse',projection:'mercator'};
const labels={kinds:{area:true},formatter:context=>context.name,allowOverlap:true,allowOutside:true};
const location=(coordinate,view='main')=>maps.sourceCoordinateToPixel(map.getFrame(),coordinate,view);
window.locate=(coordinate,view='main')=>{
 const {x,y}=location(coordinate,view),bounds=host.querySelector('.nm-map-surface').getBoundingClientRect(),frame=map.getFrame();
 return {x:bounds.left+x*bounds.width/frame.width,y:bounds.top+y*bounds.height/frame.height};
};
window.prepareHeat=async()=>{
 release();
 map=ok(maps.createMap(host,empty,{height:400,areaLayers:[area],projection:'equalEarth',insets:[inset],showLegend:false,colorLegend:false,labels,
  tooltip:{formatter:item=>{window.lastItem=item;return item.name+' · '+item.availability;}},
  onAreaSelect:item=>{window.lastSelection=item?.feature.id;},
 }));
 const original=map.exportAreasCsv();
 expect(original.replaceAll('"','').includes('main-zero,Main zero,0,value'),'zero measurement export');
 const cell=host.querySelector('[data-area="main-null"]');
 expect(cell&&cell.getAttribute('fill')==='#cfd2d9','null fill is the missing color');
 const absent=host.querySelector('[data-area="main-absent"]');
 expect(absent&&absent.getAttribute('fill')==='#cfd2d9','absent fill is the missing color');
 owner=ok(maps.createHeatmapOverlay(map,grid,{layerId:area.id,resolution:.5,blur:3,method:'bilinear',colorScale:scale}));
 ok(await owner.whenReady());
 const images=[...host.querySelectorAll('[data-heatmap-view]')];
 expect(images.length===2,'one image per owning view');
 const png=[];
 for(const node of images){
  const image=new Image();image.src=node.getAttribute('href');await image.decode();
  expect(image.naturalWidth>0&&image.naturalHeight>0,'real PNG decodes');
  png.push([node.getAttribute('data-heatmap-view'),image.naturalWidth,image.naturalHeight]);
 }
 expect(host.querySelectorAll('[data-map-label]').length>0,'label geometry remains');
 const originalPoint=location(raw[0].coordinate);
 const sample=ok(owner.sample(originalPoint.x,originalPoint.y));
 expect(sample.value===0&&sample.contributors[0].id===raw[0].id,'derived sample retains zero and source contributors');
 expect(hitTestArea(map.getFrame(),originalPoint.x,originalPoint.y,'measurements').feature.id===raw[0].id,'image remains hit-through');
 const detail=location(raw[4].coordinate,'detail');
 expect(mapInsetAt(map.getFrame(),detail.x,detail.y).id==='detail','inset owns its point');
 expect(ok(owner.sample(detail.x,detail.y)).value===20,'inset uses its own measurements');
 const snapshot=map.exportSvg(),svg=parse(snapshot);
 for(const node of images)expect([...svg.querySelectorAll('[data-heatmap-interpolation]')].some(image=>image.getAttribute('href')===node.getAttribute('href')),'export uses ready image bytes');
 expect(svg.querySelectorAll('[data-map-label]').length>0,'SVG export retains original labels');
 const blob=await map.exportPng(),bitmap=await createImageBitmap(blob);
 expect(bitmap.width>0&&bitmap.height>0,'whole-map PNG decodes');
 const exportedPixels=[bitmap.width,bitmap.height];bitmap.close();
 expect(map.exportAreasCsv()===original,'source measurements stay intact');
 expect(area.cellData[0].value===4,'raw value stays independent from applied value');
 return {png,exportedPixels,cellCount:grid.cells.length,viewCount:owner.getState().views.length,nullCount:grid.nullCount,absentCount:grid.absentCount};
};
window.hitState=()=>({id:window.lastItem?.id,availability:window.lastItem?.availability,sourceValue:window.lastItem?.sourceValue,viewId:window.lastItem?.viewId,selected:window.lastSelection});

window.projections=async()=>{
 const wrapCells=[{id:'west',coordinate:[179,1],value:0},{id:'east',coordinate:[-179,1],value:10},
  {id:'northwest',coordinate:[179,3],value:20},{id:'northeast',coordinate:[-179,3],value:30}];
 const wrapLayer=ok(maps.prepareGeoHeatmapLayer(wrapCells,{id:'seam',source,colSize:2,rowSize:2,colorScale:scale,affectsMapView:true}));
 const wrapGrid=ok(maps.prepareHeatmapLayerGrid(wrapLayer,{wrapLongitude:true}));
 const results=[];
 for(const projection of ['equirectangular','mercator','orthographic']){
  const scene=ok(maps.planWebMap(empty,{width:580,height:360,areaLayers:[wrapLayer],projection,...(projection==='equirectangular'?{viewBounds:projectionBounds}:{})}));
  const east=maps.sourceCoordinateToPixel(scene,[-179,1]);
  if(projection==='orthographic'){
   expect(!scene.projectionModel.visible([-179,1]),'back side outside hemisphere');
   expect(!east||hitTestArea(scene,east.x,east.y,'seam')===undefined,'rear cells cannot be selected');
   expect(scene.areaLayers[0].features.every(feature=>feature.bounds===undefined),'rear hemisphere cells clipped');
  }else{
   const west=maps.sourceCoordinateToPixel(scene,[179,1]);
   expect(hitTestArea(scene,west.x,west.y,'seam')?.feature.id==='west','west side source cell remains pickable');
   expect(hitTestArea(scene,east.x,east.y,'seam')?.feature.id==='east','east side source cell remains pickable');
  }
  results.push({projection,retained:scene.areaLayers[0].features.map(feature=>feature.id),wrap:wrapGrid.wrapLongitude});
 }
 const sphere=ok(maps.planWebMap(empty,{width:160,height:160,projection:'orthographic',areaLayers:[area]}));
 const image=ok(await maps.renderHeatmapImage(sphere,grid,{resolution:.5,blur:1}));
 expect(image.transparentCount>0&&image.sampledCount>0,'orthographic image clips finite data and outside pixels');
 expect(image.rgba[3]===0,'top left remains transparent');
 return {results,orthographicSamples:image.sampledCount};
};

const region=(id,x,y,properties)=>({type:'Feature',id,properties,geometry:{type:'Polygon',coordinates:[[[x,y],[x+5,y],[x+5,y+5],[x,y+5],[x,y]]]}});
window.prepareLegends=()=>{
 release();
 const data=ok(maps.prepareMap({type:'FeatureCollection',features:[
  region('cat-zero',-15,-2,{band:'0'}),region('cat-null',-7,-2,{band:'north'}),
  region('numeric',1,-2,{band:0}),region('unmatched',9,-2,{band:'unknown'}),
 ]},{source}));
 const categorical=ok(maps.prepareCategoricalAreaLayer(data,{id:'bands',name:'District bands',colorKey:'band',categories:[
  {value:'0',label:'Code 0',color:'#1c7655'},{value:'north',label:'North',color:'#6d3d8d'},
 ],data:[{featureId:'cat-zero',value:900},{featureId:'cat-null',value:null},{featureId:'numeric',value:0}]}));
 const readings=ok(maps.preparePointLayer([{id:'reading0',coordinate:[-10,9],value:900,colorValue:0},{id:'reading1',coordinate:[10,9],value:20,colorValue:100}],{
  id:'readings',affectsMapView:true,radius:7,strokeWidth:0,colorKey:'colorValue',colorScale:{domain:[0,100],colors:['#1558aa','#cf3e10'],reversed:true},
 }));
 const options={height:560,data:[{featureId:'numeric',value:1},{featureId:'unmatched',value:100}],colorScale:{type:'logarithmic',domain:[1,100]},
  pointLayers:[readings],areaLayers:[categorical],showLegend:true,colorLegend:{title:'Original values',regions:{tickValues:[1,10,100],formatValue:n=>n+' units'},
   layers:{bands:{title:'District category',classToggle:'automatic',indicator:true},readings:{title:'Independent color',orientation:'vertical',tickValues:[0,25,100],formatValue:n=>n+' °C'}}},
  tooltip:{formatter:item=>{window.lastItem=item;return item.name;}},
 };
 map=ok(maps.createMap(host,data,options));
 const chart=ok(maps.getColorLegends(map.getFrame(),map.captureState().options));
 expect(chart.panels.length===3,'three axes');
 const [base,bands,points]=chart.panels;
 expect(base.gradient.orientation==='horizontal'&&points.gradient.orientation==='vertical','mixed orientations');
 expect(base.description.type==='logarithmic'&&points.description.reversed,'log and reversal remain independent');
 expect(points.description.ticks.map(tick=>tick.value).join(',')==='0,25,100','explicit ticks on the readings axis');
 expect(points.description.stops[0].color==='#cf3e10','reversed min stop');
 const tickLabels=[...host.querySelectorAll('[data-color-layer="readings"] text')].map(node=>node.textContent);
 expect([0,25,100].every(value=>tickLabels.includes(value+' °C')),'axis formatter produces each visible tick label');
 expect(host.querySelector('[data-point="reading0"] circle').getAttribute('fill')==='#cf3e10','glyph uses independent color value');
 expect(host.querySelector('[data-area="cat-zero"]').getAttribute('fill')==='#1c7655','text category is not a numeric observation');
 expect(bands.classRows.map(row=>row.label).join(',')==='Code 0,North','class labels');
 expect(!host.querySelector('[data-color-page]'),'compact legend shows both classes without paging');
 const doc=parse(map.exportColorLegendSvg());
 expect(doc.querySelectorAll('[data-color-legend]').length===3,'standalone legend exports the same axes');
 return {axes:chart.panels.map(panel=>({layer:panel.context.layerId??'source',title:panel.title,kind:panel.description.kind,orientation:panel.gradient?.orientation,ticks:panel.description.ticks.map(tick=>tick.value)}))};
};
window.readCategory=()=>({value:window.lastItem?.sourceValue,group:window.lastItem?.feature.properties.band});
window.readCategoryCsv=()=>map.exportAreasCsv();
window.routeCuts=()=>{
 release();
 const lines=[{id:'seam',coordinates:[[179,1],[-179,1]]}];
 const seam=ok(maps.prepareRouteLayer(lines,{id:'tracks',width:4}));
 map=ok(maps.createMap(host,empty,{height:350,projection:'equirectangular',viewBounds:projectionBounds,routeLayers:[seam],showLegend:false}));
 const frame=map.getFrame(),route=frame.routeLayers[0].routes[0];
 expect(route.lines.length===2,'antimeridian splits the same source line into two parts');
 expect(hitTestRoute(frame,frame.width/2,frame.height/2,4,'tracks')===undefined,'no false bridge through the center');
 expect(route.lines.every(part=>hitTestRoute(frame,part[0].x,part[0].y,4,'tracks')?.id==='seam'),'both parts pick the same source');
 expect((host.querySelector('[data-route="seam"] path').getAttribute('d').match(/M/g)||[]).length===2,'live line has two SVG subpaths');
 expect(map.exportRoutesCsv().includes('179')&&JSON.stringify(seam.routes[0].coordinates)===JSON.stringify(lines[0].coordinates),'source coordinates retained');
 const cut=ok(maps.prepareRouteLayer([{id:'horizon',coordinates:[[-60,0],[120,0]]}],{id:'globe',width:4,endMarker:{type:'arrow'}}));
 const sphere=ok(maps.planWebMap(empty,{width:420,height:420,projection:'orthographic',routeLayers:[cut]})),globe=sphere.routeLayers[0].routes[0];
 expect(globe.lines.length===1&&globe.endMarker===undefined,'horizon cut never replaces a physical end marker');
 expect(globe.lines[0].at(-1).x<=sphere.width,'visible projection only');
 return {antimeridianParts:route.lines.length,falseCrossMapHit:false,horizonPhysicalEndMarker:false};
};

window.preparePatterns=()=>{
 release();
 const data=ok(maps.prepareMap({type:'FeatureCollection',features:[region('first',-10,-4,{name:'North district'}),region('second',0,-4,{name:'South district'})]},{source}));
 const definitions=[
  {id:'dot',kind:'dots',foreground:'#000000',background:'#ffffff',size:8},
  {id:'line',kind:'stripes',foreground:'#000000',background:'#ffffff',size:8,rotation:35},
 ];
 map=ok(maps.createMap(host,data,{height:370,theme:'high-contrast',showLabels:true,showLegend:false,
  labels:{formatter:item=>item.name,allowOverlap:true},data:[{featureId:'first',value:0},{featureId:'second',value:0}],
  patterns:{definitions,assignments:[{kind:'region',id:'first',patternId:'dot'},{kind:'region',id:'second',patternId:'line'}]},
 }));
 const fills=[...host.querySelectorAll('[data-feature]')].map(node=>node.getAttribute('fill'));
 expect(fills.length===2&&new Set(fills).size===2&&fills.every(fill=>fill.startsWith('url(#')),'different visible SVG patterns at equal measurements');
 expect(host.querySelectorAll('pattern circle').length>0&&host.querySelectorAll('pattern line').length>0,'both motifs have visible primitives');
 const annotations=[...host.querySelectorAll('[data-map-label]')].map(node=>node.textContent);
 expect(annotations.includes('North district')&&annotations.includes('South district'),'the distinction is also available in plain text');
 const svg=parse(map.exportSvg());
 expect(svg.querySelectorAll('pattern').length>=2,'export retains the motifs');
 return {motifs:['dots','stripes'],identicalMeasurement:0,textIdentity:annotations};
};

window.preparePlanar=()=>{
 release();
 const base=ok(maps.preparePlanarMap({type:'FeatureCollection',features:[]},{source}));
 const cells=ok(maps.preparePlanarHeatmapLayer([{id:'xy-zero',x:-.25,y:4.5,value:0},{id:'xy-null',x:2.25,y:4.5,value:null},{id:'xy-absent',x:5.25,y:4.5}],{
  id:'xy-temperature',source,colSize:1.75,rowSize:.8,colorScale:{domain:[0,10],missingColor:'#cccddd'},
 }));
 map=ok(maps.createMap(host,base,{height:350,areaLayers:[cells],labels,colorLegend:false,showLegend:false,
  tooltip:{formatter:item=>{window.lastItem=item;return item.name+' · '+item.availability;}},
  onAreaSelect:item=>{window.lastSelection=item?.feature.id;},
 }));
 expect(map.getFrame().coordinateSpace==='planar','planar map owns XY cells');
 expect(cells.map.features[2].properties.value===undefined,'source absence');
 const point=location([2.25,4.5]);
 expect(hitTestArea(map.getFrame(),point.x,point.y,'xy-temperature').feature.availability==='null','explicit null picking');
 const gap=location([1,4.5]);
 expect(hitTestArea(map.getFrame(),gap.x,gap.y,'xy-temperature')===undefined,'fractional cell gap');
 expect(parse(map.exportSvg()).querySelectorAll('[data-area]').length===3,'vector exports all cells');
 return {areaCount:3,cellDimensions:[1.75,.8],coordinateSpace:'planar'};
};
window.prepareTiles=async shape=>{
 release();
 const tiles=ok(maps.prepareTileLayer([{id:'low',name:'Zero sample',x:0,y:0,value:0},{id:'unknown',name:'Unknown sample',x:1,y:0,value:null}],{
  id:'tile-observations',shape,source,gap:2,colorScale:{domain:[0,50],colors:['#006644','#cc7733'],missingColor:'#dce4ee'},
 }));
 map=ok(maps.createMap(host,empty,{height:350,tileLayers:[tiles],selectedId:null,selectedArea:null,
  appearance:{tileHover:{stroke:'#172233',strokeWidth:3}},colorLegend:{position:'bottom-right',layers:{'tile-observations':{title:'Tile samples',tickValues:[0,50],indicator:true}}},
  labels:{kinds:{tile:true},allowOverlap:true,formatter:item=>item.name},
  tooltip:{formatter:item=>{window.lastItem=item;return item.name+' · '+String(item.sourceValue);}},
  onTileSelect:tile=>{window.lastSelection=tile?.id;},
 }));
 selection=ok(maps.createMapSelection(map,{mode:'single'}));
 // Initial viewport observation can be delivered on the next animation frame.
 await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
 const tile=getTilePoint(map.getFrame(),'tile-observations','low');
 const native=host.querySelector('[data-tile="low"]');
 expect(native&&native.getAttribute('fill')==='#006644','tile takes the independent axis color');
 expect([...host.querySelectorAll('[data-map-label]')].some(node=>node.textContent==='Zero sample'),'tile label follows its source');
 expect(host.querySelector('[data-color-layer="tile-observations"] title').textContent==='Tile samples','tile legend is associated with its layer');
 const bounds=host.querySelector('.nm-map-surface').getBoundingClientRect(),frame=map.getFrame();
 window.tileFrame=frame;
 return {x:bounds.left+tile.x*bounds.width/frame.width,y:bounds.top+tile.y*bounds.height/frame.height};
};
window.inspectTile=()=>{
 const tile=getTilePoint(map.getFrame(),'tile-observations','low'),marker=host.querySelector('[data-tile-hover="low"] path');
 const svg=parse(map.exportSvg());
 return {source:hitState(),samePath:marker?.getAttribute('d')===tile.path,
  frameReused:window.tileFrame===map.getFrame(),selection:selection.getState().selected.map(item=>item.id),
  exportedSelection:!!svg.querySelector('[data-selection-id="low"]'),hoverExported:!!svg.querySelector('[data-tile-hover]'),
 };
};
window.ready=true;
`;
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const result=await build({absWorkingDir:root,stdin:{contents:fixture,resolveDir:root,sourcefile:'browser-color-fields.js'},external:coverage?.external,bundle:true,format:'esm',platform:'browser',target:'es2022',write:false});
const bundle=result.outputFiles[0].contents;
const html='<!doctype html><html lang="es"><meta charset="UTF-8"><body style="margin:20px"><div id="host" style="width:860px"></div><script type="module" src="/fixture.js"></script></body></html>';
const errors=[],external=[];
let browser;
const server=createServer((req,res)=>{
  if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle);}
  else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(coverage?.document(html)??html);}
  else res.writeHead(404).end();
});
try{
  await new Promise((pass,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',pass);});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1100,height:900}});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{if(/^https?:/.test(req.url())&&!req.url().startsWith(origin+'/'))external.push(req.url());});
  await coverage?.start(page,origin);
  await page.goto(origin);
  await page.waitForFunction(()=>window.ready);
  const heatmap=await page.evaluate(()=>prepareHeat());
  const main=await page.evaluate(()=>locate([-12,0]));
  await page.mouse.move(main.x,main.y);
  await page.waitForFunction(()=>window.lastItem?.id==='main-zero');
  await page.mouse.click(main.x,main.y);
  assert.deepEqual(await page.evaluate(()=>hitState()),{id:'main-zero',availability:'value',sourceValue:0,viewId:'main',selected:'main-zero'});
  const detail=await page.evaluate(()=>locate([44,0],'detail'));
  await page.mouse.move(detail.x,detail.y);
  await page.waitForFunction(()=>window.lastItem?.id==='detail-high');
  assert.equal((await page.evaluate(()=>hitState())).viewId,'detail');
  const projections=await page.evaluate(()=>window.projections());
  const legends=await page.evaluate(()=>prepareLegends());
  const category=page.locator('[data-area="cat-zero"]').first();
  await category.focus();
  await page.waitForFunction(()=>window.lastItem?.id==='cat-zero');
  assert.deepEqual(await page.evaluate(()=>readCategory()),{value:900,group:'0'});
  assert.equal(await page.locator('[data-color-indicator]').getAttribute('data-color-class'),'0');
  assert.equal(await page.locator('[data-color-indicator]').getAttribute('data-color-category'),'0');
  assert.equal(await page.locator('[data-color-indicator]').getAttribute('data-color-value'),null);
  const csv=await page.evaluate(()=>readCategoryCsv());
  const categoryButton=page.locator('button[data-color-class="0"]');
  await categoryButton.click();
  assert.equal(await category.count(),0);
  assert.equal(await categoryButton.getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(()=>readCategoryCsv()),csv);
  await categoryButton.focus();
  await page.keyboard.press('Space');
  assert(await category.count()>0);
  const routes=await page.evaluate(()=>routeCuts());
  const patterns=await page.evaluate(()=>preparePatterns());
  const planar=await page.evaluate(()=>preparePlanar());
  const xy=await page.evaluate(()=>locate([-.25,4.5]));
  await page.mouse.click(xy.x,xy.y);
  await page.waitForFunction(()=>window.lastItem?.id==='xy-zero');
  assert.deepEqual(await page.evaluate(()=>hitState()),{id:'xy-zero',availability:'value',sourceValue:0,viewId:'main',selected:'xy-zero'});
  const tiles=[];
  for(const shape of ['square','diamond','circle','hexagon']){
    const at=await page.evaluate(shape=>prepareTiles(shape),shape);
    await page.mouse.move(at.x,at.y);
    await page.waitForFunction(()=>document.querySelector('[data-tile-hover="low"]'));
    const hovered=await page.evaluate(()=>inspectTile());
    assert(hovered.samePath&&hovered.frameReused,JSON.stringify({shape,hovered}));
    assert.equal(hovered.source.sourceValue,0);
    await page.mouse.click(at.x,at.y);
    const accepted=await page.evaluate(()=>inspectTile());
    assert.deepEqual(accepted.selection,['low']);
    assert.equal(accepted.source.selected,'low');
    assert(accepted.exportedSelection);
    assert.equal(accepted.hoverExported,false);
    await page.mouse.move(5,5);
    assert.equal(await page.locator('[data-tile-hover]').count(),0);
    await page.locator('[data-tile="unknown"]').focus();
    await page.waitForFunction(()=>window.lastItem?.id==='unknown');
    assert.equal((await page.evaluate(()=>hitState())).sourceValue,null);
    assert.equal(await page.locator('[data-tile-hover="unknown"]').count(),1);
    tiles.push({shape,hover:true,selection:true,stableExport:true,keyboardFocus:true});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  await coverage?.stop(page);await coverage?.write();
  const report={browser:browser.version(),bundleSha256:createHash('sha256').update(bundle).digest('hex'),heatmap,projections,legends,categoricalToggle:true,planar,routes,patterns,tiles,errors,external};
  await writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser?.close();
  if(server.listening)await new Promise(done=>server.close(done));
}
