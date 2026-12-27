import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,preparePositionedPointLayer,createMap,createPointEditor} from '../dist/index.js';import {createProjection,getMapPoint,hitTestPoint,lonLatToPixel} from '@neural-maps/core';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Test'};
const data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}}]},{source}));
function setup(options={},mapOptions={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),layer=unwrap(preparePointLayer([{id:'original',coordinate:[0,0],symbol:'star'}],{id:'points',radius:10})),map=unwrap(createMap(document.getElementById('map'),data,{projection:'equirectangular',pointLayers:[layer],...mapOptions})),commits=[],previews=[],cancels=[],editor=unwrap(createPointEditor(map,{onCommit:p=>commits.push(p),onPreview:p=>previews.push(p),onCancel:r=>cancels.push(r),...options}));return {document,window,root:map.getElement(),layer,map,editor,commits,previews,cancels};}
function pointer(window,target,type,p,id=1,extra={}){const e=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{pointerId:id,pointerType:'mouse',button:0,clientX:p.x,clientY:p.y,...extra});target.dispatchEvent(e);}
function start(s,id=1,extra={}){const p=s.map.getFrame().pointLayers[0].points[0];pointer(s.window,s.root,'pointerdown',p,id,extra);return p;}
test('moving a coordinate bubble proposes only its position and preserves its measured size value',()=>{
 const bubbles=unwrap(preparePointLayer([{id:'measured',coordinate:[0,0],value:50}],{id:'bubbles',type:'bubble'}));
 const s=setup({layers:['bubbles']},{pointLayers:[bubbles]});
 try{
  start(s);
  const position=lonLatToPixel(s.map.getFrame(),[3,2]);
  pointer(s.window,s.window,'pointermove',position);
  pointer(s.window,s.window,'pointerup',position);
  assert.equal(s.commits.length,1);
  assert.equal(s.commits[0].point.value,50);
  assert.deepEqual(bubbles.points[0].coordinate,[0,0]);
 }finally{s.map.destroy();}
});
test('drag previews one symbol, emits a controlled edit and leaves source coordinates and the map camera unchanged',()=>{
 const s=setup(),before=s.map.getFrame(),p=start(s),target=lonLatToPixel(before,[4,3]);assert(s.editor.isDragging());pointer(s.window,s.window,'pointermove',target);assert.equal(s.previews.length,1);assert(s.root.querySelector('[data-point-edit-preview] path'));assert.equal(s.map.getFrame(),before);assert.deepEqual(s.layer.points[0].coordinate,[0,0]);pointer(s.window,s.window,'pointerup',target);assert(!s.editor.isDragging());assert.equal(s.commits.length,1);assert(Math.abs(s.commits[0].coordinate[0]-4)<1e-9);assert(Math.abs(s.commits[0].coordinate[1]-3)<1e-9);assert.deepEqual(s.commits[0].original,[0,0]);assert.equal(s.commits[0].point.id,'original');assert.equal(s.root.querySelector('[data-point-edit-preview]'),null);assert.equal(s.map.getFrame(),before);assert.equal(p.symbol,'star');s.map.destroy();
});
test('axis restrictions, grid snapping, geographic limits and custom rejection apply before commit',()=>{
 const s=setup({axis:'longitude',snap:2,bounds:{west:-3,east:3,south:-1,north:1}});start(s);const p=lonLatToPixel(s.map.getFrame(),[5.4,3]);pointer(s.window,s.window,'pointermove',p);pointer(s.window,s.window,'pointerup',p);assert.deepEqual(s.commits[0].coordinate,[3,0]);s.map.destroy();
 const rejected=setup({constrain:()=>null});start(rejected);const q=lonLatToPixel(rejected.map.getFrame(),[2,2]);pointer(rejected.window,rejected.window,'pointermove',q);pointer(rejected.window,rejected.window,'pointerup',q);assert.equal(rejected.commits.length,0);assert.equal(rejected.previews.length,0);rejected.map.destroy();
});
test('tap thresholds, layer restrictions and page-scrolling touch do not start unwanted edits',()=>{
 const s=setup(),p=start(s);pointer(s.window,s.window,'pointermove',{x:p.x+1,y:p.y+1});pointer(s.window,s.window,'pointerup',p);assert.equal(s.commits.length,0);assert.equal(s.previews.length,0);s.map.destroy();
 const layer=setup({layers:['other']});start(layer);assert(!layer.editor.isDragging());layer.map.destroy();const page=setup({}, {touchInteraction:'page'});start(page,1,{pointerType:'touch'});assert(!page.editor.isDragging());page.map.destroy();
});
test('frame replacement, multitouch, invalid constraints and cancellation clean up the preview and suppress commits',()=>{
 const changed=setup();start(changed);changed.map.zoomBy(2);pointer(changed.window,changed.window,'pointermove',{x:420,y:250});assert.deepEqual(changed.cancels,['frame-changed']);assert(!changed.editor.isDragging());assert.equal(changed.commits.length,0);changed.map.destroy();
 const multi=setup(),p=start(multi);pointer(multi.window,multi.root,'pointerdown',p,2,{pointerType:'touch'});assert.deepEqual(multi.cancels,['multitouch']);assert(!multi.editor.isDragging());multi.map.destroy();
 const invalid=setup({constrain:()=>[999,0]});start(invalid);pointer(invalid.window,invalid.window,'pointermove',{x:440,y:250});assert.deepEqual(invalid.cancels,['constraint']);assert.equal(invalid.commits.length,0);invalid.map.destroy();
 const cancelled=setup();start(cancelled);pointer(cancelled.window,cancelled.window,'pointermove',{x:440,y:250});assert(cancelled.root.querySelector('[data-point-edit-preview]'));pointer(cancelled.window,cancelled.window,'pointercancel',{x:440,y:250});assert(!cancelled.root.querySelector('[data-point-edit-preview]'));assert.deepEqual(cancelled.cancels,['cancelled']);cancelled.map.destroy();
});
test('inset editing uses its own projection and camera while retaining the source point identity',()=>{
 const island={type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[[[30,-5],[40,-5],[40,5],[30,5],[30,-5]]]}},mapData=unwrap(prepareMap({type:'FeatureCollection',features:[...data.features.map(f=>({type:'Feature',id:f.id,properties:{},geometry:f.geometry})),island]},{source})),{document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),layer=unwrap(preparePointLayer([{id:'island-city',coordinate:[35,0]}],{id:'cities'})),map=unwrap(createMap(document.getElementById('map'),mapData,{projection:'equirectangular',pointLayers:[layer],insets:[{id:'islands',featureIds:['island'],projection:'mercator',viewport:{x:55,y:55,width:40,height:40}}]}));let committed;const editor=unwrap(createPointEditor(map,{onCommit:p=>committed=p})),p=lonLatToPixel(map.getFrame(),[35,0]),q=lonLatToPixel(map.getFrame(),[36,1]);pointer(window,map.getElement(),'pointerdown',p);pointer(window,window,'pointermove',q);pointer(window,window,'pointerup',q);assert.equal(committed.viewId,'islands');assert.equal(committed.point.id,'island-city');assert(Math.abs(committed.coordinate[0]-36)<1e-9);assert(Math.abs(committed.coordinate[1]-1)<1e-9);assert(!editor.isDragging());map.destroy();
});
test('destruction removes listeners and previews, and invalid configurations are diagnosed',()=>{
 const s=setup();assert.equal(createPointEditor(s.map,{onCommit(){}}).status,'invalid');s.editor.destroy();assert.equal(createPointEditor(s.map,{onCommit(){},snap:0}).status,'invalid');assert.equal(createPointEditor(s.map,{onCommit(){},bounds:{west:-180,east:180,south:20,north:-20}}).status,'invalid');s.editor=unwrap(createPointEditor(s.map,{onCommit:p=>s.commits.push(p),onCancel:r=>s.cancels.push(r)}));start(s);pointer(s.window,s.window,'pointermove',{x:440,y:250});s.map.destroy();assert(!s.editor.isDragging());assert.equal(s.root.querySelector('[data-point-edit-preview]'),null);assert.deepEqual(s.cancels,['destroyed']);pointer(s.window,s.window,'pointerup',{x:440,y:250});assert.equal(s.commits.length,0);s.editor.destroy();assert.equal(createPointEditor(s.map,{onCommit(){}}).status,'invalid');
});

test('editor teardown removes ownership and listeners even when a cancellation callback throws',()=>{
 const s=setup({onCancel:()=>{throw Error('Consumer cancellation failure');}});start(s);pointer(s.window,s.window,'pointermove',{x:440,y:250});assert.throws(()=>s.editor.destroy(),/Consumer cancellation failure/);assert(!s.root.querySelector('[data-point-edit-preview]'));const replacement=unwrap(createPointEditor(s.map,{onCommit(){}}));assert(!replacement.isDragging());s.map.destroy();
});

test('legend controls and buttons retain pointer ownership above editable point coordinates',()=>{
 const s=setup({}, {showLegend:true}),point=s.map.getFrame().pointLayers[0].points[0],toggle=s.root.querySelector('[data-layer-toggle]');pointer(s.window,toggle,'pointerdown',point);assert(!s.editor.isDragging());const button=s.root.querySelector('button');pointer(s.window,button,'pointerdown',point);assert(!s.editor.isDragging());s.map.destroy();
});

test('projected and region positioned glyphs remain selectable while geographic drag editing applies only to direct coordinates',()=>{
 const projection=createProjection('equirectangular'),layer=unwrap(preparePositionedPointLayer([
   {id:'projected',placement:{type:'projected',coordinate:projection.forward([-5,2]),projection}},
   {id:'anchored',placement:{type:'region',id:'land',offset:{x:28,y:-18}}},
   {id:'direct',coordinate:[-6,-4]}
 ],{id:'placed',radius:6},data));
 const s=setup({}, {pointLayers:[layer]});
 for(const id of ['projected','anchored']){
   const point=getMapPoint(s.map.getFrame(),'placed',id);
   assert.equal(hitTestPoint(s.map.getFrame(),point.x,point.y)?.id,id);
   pointer(s.window,s.root,'pointerdown',point);
   assert(!s.editor.isDragging());
   assert.equal(s.root.querySelector('[data-point-edit-preview]'),null);
 }
 assert.equal(s.commits.length,0);
 const direct=getMapPoint(s.map.getFrame(),'placed','direct'),destination=lonLatToPixel(s.map.getFrame(),[-7,-3]);
 pointer(s.window,s.root,'pointerdown',direct);
 assert(s.editor.isDragging());
 pointer(s.window,s.window,'pointermove',destination);
 pointer(s.window,s.window,'pointerup',destination);
 assert.equal(s.commits[0]?.point.id,'direct');
 s.map.destroy();
});
