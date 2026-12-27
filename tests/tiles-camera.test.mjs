import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,prepareTileLayer,createMap,renderMapSvg,buildMapDataTable,createSonification} from '../dist/index.js';
const source={title:'Synthetic cartogram',url:'https://example.org',license:'Test',version:'1',attribution:'Explicit grid; not geographic boundaries'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const map=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source})),rows=[{id:'<tile>',name:'A < B',x:0,y:0,value:0},{id:'other',x:1,y:0,value:100}];
test('tilemaps render all four shapes from original IDs and export the original grid',()=>{
 for(const shape of ['hexagon','circle','diamond','square']){const layer=unwrap(prepareTileLayer(rows,{id:'cartogram',shape,source})),svg=unwrap(renderMapSvg(map,{tileLayers:[layer],showLabels:true}));assert(svg.includes('data-tile="&lt;tile&gt;"'));assert(svg.includes('A &lt; B'));assert(!svg.includes('data-feature='));
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let selected;const host=document.getElementById('map'),controller=unwrap(createMap(host,map,{tileLayers:[layer],onTileSelect:p=>selected=p})),path=host.querySelector('[data-tile]');
  path.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  const focus=host.querySelector('[data-map-shape-focus]');
  assert.equal(focus.getAttribute('d'),path.getAttribute('d'));
  assert.equal(focus.getAttribute('pointer-events'),'none');
  assert.equal(focus.getAttribute('aria-hidden'),'true');
  assert.doesNotMatch(controller.exportSvg(),/data-map-shape-focus/);
  path.dispatchEvent(new window.Event('focusout',{bubbles:true}));
  assert.equal(host.querySelector('[data-map-shape-focus]'),null);
  assert.equal(path.hasAttribute('data-map-shape-target'),false);
  path.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(selected.id,'<tile>');assert.equal(selected.value,0);assert.equal(controller.exportTilesCsv().split('\r\n').length,3);controller.zoomBy(2);assert.equal(host.querySelector('[data-tile]'),path);assert.equal(controller.getFrame().camera.zoom,2);controller.destroy();
 }
});
test('live and static rendering share corner arcs without changing the original tile values',()=>{
 const layer=unwrap(prepareTileLayer(rows,{id:'cartogram',shape:'square',source,borderRadius:'30%'}));
 const options={tileLayers:[layer],width:480,height:300};
 const svg=unwrap(renderMapSvg(map,options));
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>');
 const host=document.getElementById('map'),controller=unwrap(createMap(host,map,options));
 const live=host.querySelector('[data-tile]').getAttribute('d');
 const staticPath=parseHTML(svg).document.querySelector('[data-tile]').getAttribute('d');
 assert.match(live,/A/);
 assert.equal(live,staticPath);
 assert.equal(layer.data[0].value,0);
 controller.destroy();
});

test('tile tooltips, activation and data exports share the original null and absent distinction',()=>{
 const observations=[{id:'absent',x:0,y:0},{id:'null',x:1,y:0,value:null},{id:'zero',x:2,y:0,value:0}];
 const inputs={id:'grid',shape:'square',source};
 const layer=unwrap(prepareTileLayer(observations,inputs));
 const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
 const host=document.getElementById('map');
 const seen=[];
 const controller=unwrap(createMap(host,map,{tileLayers:[layer],onTileSelect:point=>seen.push(point.id)}));
 const point=id=>host.querySelector(`[data-tile="${id}"]`);
 for(const [id,text] of [['absent','Sin valor'],['null','Sin datos (null)']]){
  point(id).dispatchEvent(new window.Event('focusin',{bubbles:true}));
  assert(host.querySelector('[role="tooltip"]').textContent.includes(text));
 }
 assert.equal(unwrap(controller.activateItem({kind:'tile',layerId:'grid',id:'absent'})).sourceValue,undefined);
 assert.equal(unwrap(controller.activateItem({kind:'tile',layerId:'grid',id:'null'})).sourceValue,null);
 assert.deepEqual(seen,['absent','null']);

 const passive=unwrap(prepareTileLayer(observations,{...inputs,nullInteraction:false}));
 unwrap(controller.updateOptions({tileLayers:[passive]}));
 assert.equal(point('null').getAttribute('pointer-events'),'none');
 assert.equal(point('absent').getAttribute('tabindex'),null);
 assert.equal(point('zero').getAttribute('tabindex'),'0');
 point('null').dispatchEvent(new window.Event('click',{bubbles:true}));
 controller.activateTile('grid','absent');
 assert.equal(controller.activateItem({kind:'tile',layerId:'grid',id:'null'}).status,'invalid');
 assert.deepEqual(seen,['absent','null']);
 const csv=controller.exportTilesCsv();
 assert(csv.includes('"grid","absent","absent","0","0","","absent"'));
 assert(csv.includes('"grid","null","null","1","0","","null"'));
 assert(csv.includes('"grid","zero","zero","2","0","0","value"'));
 const table=unwrap(buildMapDataTable(controller,{source:{type:'tiles'}}));
 const available=table.columns.findIndex(column=>column.key==='availability');
 assert.deepEqual(table.rows.map(row=>row[available]),['absent','null','value']);
 const observed=[];
 const audio=unwrap(createSonification(controller,{source:{type:'tiles',layerId:'grid'},timeline:{missing:'rest'},
  mapping:observation=>{observed.push([observation.availability,observation.original.value]);},
 }));
 assert.deepEqual(observed,[['absent',undefined],['null',null],['value',0]]);
 audio.destroy();
 controller.destroy();
});

test('Web camera API honors custom limits, reset, controlled proposals and fitting',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),controller=unwrap(createMap(host,map,{zoomLimits:[2,256]}));assert.equal(controller.getFrame().camera.zoom,2);controller.zoomBy(10);assert.equal(controller.getFrame().camera.zoom,20);controller.resetView();assert.equal(controller.getFrame().camera.zoom,2);assert.equal(controller.setView([0,0],200).status,'ok');assert.equal(controller.getFrame().camera.zoom,200);const before=controller.getFrame();assert.equal(controller.setView([0,91]).status,'invalid');assert.equal(controller.getFrame(),before);assert.equal(controller.fitBounds({left:300,right:500,top:100,bottom:300},{maxZoom:250}).status,'ok');controller.destroy();
 let proposal;const controlled=unwrap(createMap(host,map,{camera:{zoom:1,panX:0,panY:0},onCameraChange:p=>proposal=p}));controlled.setView([10,20],2);assert.equal(proposal.zoom,2);assert.equal(controlled.getFrame().camera.zoom,1);controlled.destroy();
});
