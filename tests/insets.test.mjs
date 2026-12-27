import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,createMap,renderMapSvg,preparePointLayer,prepareAreaLayer,createDrilldown} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Test',url:'local:',license:'Test',version:'1',attribution:'Original test geometries'},ring=(x,y,w=10,h=10)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'main',properties:{name:'Mainland'},geometry:{type:'Polygon',coordinates:[ring(-10,-10,20,20)]}},{type:'Feature',id:'island',properties:{name:'Original island'},geometry:{type:'Polygon',coordinates:[ring(40,-5,10,10),ring(42,-2,2,4)]}}]},{source}));
const inset={id:'islands',name:'Island inset',featureIds:['island'],viewport:{x:3,y:60,width:32,height:35}},options={projection:'equirectangular',insets:[inset]};
function setup(extra={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data,{...options,...extra}));return {document,window,host,map};}
function key(window,node,value){const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:value});node.dispatchEvent(event);}
function pointer(window,node,type,id,x,y){const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{pointerId:id,pointerType:'touch',button:0,clientX:x,clientY:y});node.dispatchEvent(event);}
test('SVG/CSV retain real identities, selection is global and main pan retains independent inset DOM',()=>{
 let selected;const {host,map,window}=setup({onSelect:f=>selected=f}),child=host.querySelector('[data-map-inset]'),path=child.querySelector('[data-feature="island"]');assert(path);assert.equal(host.querySelector('[data-map-camera]').querySelector('[data-feature="island"]'),null);path.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(selected.id,'island');assert.equal(selected.viewId,'islands');assert(path.hasAttribute('data-selected'));map.zoomBy(2);assert(host.querySelector('[data-map-inset]')===child,'Main pan retains inset SVG');assert(child.querySelector('[data-feature="island"]')===path,'Main pan retains inset path');assert.equal(map.getFrame().insets[0].frame.camera.zoom,1);assert.equal(map.exportCsv().split('\r\n').length,3);assert.equal(map.getData(),data);assert(map.exportSvg().includes('data-map-inset="islands"'));map.destroy();
});
test('inset pan/pinch/keyboard own their camera and leave main camera and coastline nodes untouched',()=>{
 const {host,map,window}=setup(),node=host.querySelector('[data-map-inset]'),coast=node.querySelector('[data-feature]'),rootCamera=map.getFrame().camera;pointer(window,node,'pointerdown',1,100,100);pointer(window,window,'pointermove',1,130,120);pointer(window,window,'pointerup',1,130,120);assert.equal(map.getFrame().camera,rootCamera);assert.equal(map.getFrame().insets[0].frame.camera.panX,30);assert(node.querySelector('[data-feature]')===coast,'Inset camera retains coast node');key(window,node,'+');assert.equal(map.getFrame().insets[0].frame.camera.zoom,1.5);key(window,node,'0');assert.equal(map.getFrame().insets[0].frame.camera.zoom,1);assert.equal(map.getFrame().insets[0].frame.camera.panX,0);
 pointer(window,node,'pointerdown',2,100,100);pointer(window,node,'pointerdown',3,200,100);pointer(window,window,'pointermove',3,300,100);pointer(window,window,'pointerup',3,300,100);pointer(window,window,'pointerup',2,100,100);assert.equal(map.getFrame().insets[0].frame.camera.zoom,2);assert.equal(map.getFrame().camera,rootCamera);map.destroy();
});
test('controlled inset proposals, compatible option updates and snapshots preserve camera ownership',()=>{
 const proposals=[],controlled=setup({insets:[{...inset,camera:{zoom:1,panX:0,panY:0}}],onInsetCameraChange:(id,camera)=>proposals.push({id,camera})});controlled.map.zoomBy(2,'islands');assert.equal(controlled.map.getFrame().insets[0].frame.camera.zoom,1);assert.equal(proposals[0].id,'islands');assert.equal(proposals[0].camera.zoom,2);controlled.map.destroy();
 const {map}=setup();map.zoomBy(3,'islands');unwrap(map.updateOptions({showLabels:true}));assert.equal(map.getFrame().insets[0].frame.camera.zoom,3);const snapshot=map.captureState();map.resetView('islands');unwrap(map.restoreState(snapshot));assert.equal(map.getFrame().insets[0].frame.camera.zoom,3);map.zoomBy(2,'islands');assert.equal(map.getFrame().insets[0].frame.camera.zoom,6);const root=map.getFrame().camera;map.focus('island');assert.equal(map.getFrame().camera,root);unwrap(map.setInsetView('islands',[48,0],4));assert.equal(map.getFrame().insets[0].frame.camera.zoom,4);map.destroy();
});
test('a main reset restores independently zoomed insets and an inset reset leaves main framing alone',()=>{
  const {map}=setup();
  const initial=map.getFrame();
  const main={zoom:2,panX:35,panY:-24};
  const detail={zoom:3,panX:-16,panY:7};
  try{
    unwrap(map.setCamera(main));
    unwrap(map.setInsetCamera('islands',detail));
    map.resetView('islands');
    assert.deepEqual(map.getFrame().camera,main);
    assert.deepEqual(map.getFrame().insets[0].frame.camera,initial.insets[0].frame.camera);
    unwrap(map.setInsetCamera('islands',detail));
    map.resetView();
    assert.deepEqual(map.getFrame().camera,initial.camera);
    assert.deepEqual(map.getFrame().insets[0].frame.camera,initial.insets[0].frame.camera);
  }finally{map.destroy();}
});
test('point and area events carry original IDs and inset context, and CSV has originals once',()=>{
 const points=unwrap(preparePointLayer([{id:'root-point',coordinate:[0,0]},{id:'island-point',coordinate:[48,0]}],{id:'points'})),areas=unwrap(prepareAreaLayer(data,{id:'areas',data:[{featureId:'main',value:1},{featureId:'island',value:0}]}));let point,area;const {host,map,window}=setup({pointLayers:[points],areaLayers:[areas],onPointSelect:p=>point=p,onAreaSelect:a=>area=a}),child=host.querySelector('[data-map-inset]');child.querySelector('[data-point]').dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(point.id,'island-point');assert.equal(point.viewId,'islands');child.querySelector('[data-area]').dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(area.feature.id,'island');assert.equal(area.viewId,'islands');assert.equal(map.exportPointsCsv().split('\r\n').length,3);assert.equal(map.exportAreasCsv().split('\r\n').length,3);map.destroy();
});
test('invalid updates preserve mounted map and independent clip IDs do not collide across widgets',()=>{
 const {map,host}=setup(),before=map.getFrame(),node=host.querySelector('[data-map-inset]');assert.equal(map.updateOptions({insets:[{...inset,featureIds:['fake']}]}).status,'invalid');assert.equal(map.getFrame(),before);assert(host.querySelector('[data-map-inset]')===node,'Invalid update retains mounted inset');
 const a=parseHTML(unwrap(renderMapSvg(data,options))).document,b=parseHTML(unwrap(renderMapSvg(data,options))).document;assert.notEqual(a.querySelector('clipPath').getAttribute('id'),b.querySelector('clipPath').getAttribute('id'));map.destroy();
});
test('drilldown clears parent insets for child sources and restores parent inset camera',async()=>{
 const {map}=setup(),child=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'detail',properties:{name:'Detail'},geometry:{type:'Polygon',coordinates:[ring(0,0)]}}]},{source}));map.zoomBy(2,'islands');const nav=unwrap(createDrilldown(map,{root:{id:'root',title:'Root',data,links:{main:'detail'}},levels:[{id:'detail',title:'Detail',data:child}]}));assert.equal((await nav.drillFeature('main')).status,'ok');assert.equal(map.getFrame().insets.length,0);unwrap(nav.drillUp());assert.equal(map.getFrame().insets[0].frame.camera.zoom,2);map.destroy();
});

test('compatible live measurements do not cancel an active inset gesture',()=>{
 const {host,map,window}=setup(),node=host.querySelector('[data-map-inset]');pointer(window,node,'pointerdown',1,100,100);pointer(window,window,'pointermove',1,140,120);unwrap(map.updateOptions({data:[{featureId:'island',value:42}]}));pointer(window,window,'pointerup',1,140,120);assert.equal(map.getFrame().insets[0].frame.camera.panX,40);assert.equal(map.getFrame().insets[0].frame.baseFeatures[0].value,42);assert.equal(map.getFrame().camera.zoom,1);map.destroy();
});
test('each inset can use Canvas independently and main points are layered below inset backgrounds',()=>{
 const layer=unwrap(preparePointLayer(Array.from({length:20},(_,i)=>({id:'p'+i,coordinate:[48+i/1000,0]})),{id:'dense'})),{document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),arcs=[],context={setTransform(){},clearRect(){},beginPath(){},arc(...args){arcs.push(args);},fill(){},stroke(){},fillText(){}};window.HTMLCanvasElement.prototype.getContext=()=>context;
 const host=document.getElementById('map'),map=unwrap(createMap(host,data,{...options,pointLayers:[layer],canvasThreshold:10})),node=host.querySelector('[data-map-inset]'),canvas=node.querySelector('canvas');assert(canvas);assert.equal(node.getAttribute('data-point-renderer'),'canvas');assert.equal(host.querySelector('.nm-map-surface').getAttribute('data-point-renderer'),'svg');assert.equal(node.querySelectorAll('[data-point]').length,0);assert.equal(arcs.length,20);assert.equal(map.exportPointsCsv().split('\r\n').length,21);assert(map.exportSvg().includes('data-point="p0"'));map.destroy();assert.equal(canvas.width,0);assert.equal(canvas.height,0);delete window.HTMLCanvasElement.prototype.getContext;
});
