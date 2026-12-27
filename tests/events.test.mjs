import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePointLayer,preparePlanarMap,prepareAreaLayer,prepareRouteLayer,projectedToPixel,pixelToProjected,sourceCoordinateToPixel} from '../dist/index.js';
const source={title:'Fixture',url:'local:',version:'1',license:'MIT',attribution:'Fixture'};
const geographic=id=>prepareMap({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}}]},{source}).value;
function mount(options={},setup){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');setup?.(window);const map=createMap(document.getElementById('map'),geographic('original'),options);assert.equal(map.status,'ok');return {map:map.value,document,window};}
test('initial render/load and filtered data/render subscriptions retain source identities',()=>{
 const initial=[];const {map}=mount({onEvent:event=>initial.push(event)});
 assert.deepEqual(initial.map(e=>e.type),['render','load']);assert(initial.every(Object.isFrozen));assert.equal(initial[1].frame.baseFeatures[0].id,'original');
 const events=[];const unsubscribe=map.subscribe(event=>events.push(event),{types:['data','render']});
 map.updateOptions({data:[{featureId:'original',value:0}]});assert.deepEqual(events.map(e=>e.type),['data','render']);assert.deepEqual(events[0].changed,['measurements']);assert.equal(events[0].frame.baseFeatures[0].value,0);
 map.update(geographic('replacement'),{projection:'mercator'});assert.deepEqual(events.at(-2).changed,['map','measurements']);assert.equal(events.at(-2).sourceChanged,true);assert.equal(events.at(-1).frame.baseFeatures[0].id,'replacement');
 const before=events.length;assert.equal(map.updateOptions({projection:'bad'}).status,'invalid');assert.equal(events.length,before);unsubscribe();unsubscribe();map.resetView();assert.equal(events.length,before);map.destroy();
});
test('camera and selection events distinguish controlled proposals from applied state',()=>{
 const {map}=mount({camera:{zoom:1,panX:0,panY:0},selectedId:null});const events=[];map.subscribe(event=>events.push(event),{types:['camera','selection']});
 map.zoomBy(2);assert.equal(events[0].camera.zoom,2);assert.equal(events[0].applied,false);assert.equal(events[0].frame.camera.zoom,1);map.select('original');assert.equal(events[1].item.id,'original');assert.equal(events[1].applied,false);
 map.updateOptions({camera:{zoom:2,panX:0,panY:0}});assert.equal(events.at(-1).type,'camera');assert.equal(events.at(-1).applied,true);assert.equal(events.at(-1).frame.camera.zoom,2);map.destroy();
 const local=mount().map;const accepted=[];local.subscribe(event=>accepted.push(event),{types:['camera','selection']});local.zoomBy(2);local.select('original');assert(accepted.every(e=>e.applied));assert.equal(local.captureState().selectedId,'original');local.destroy();
});
test('reentrant changes dispatch after complete transactions and keep the latest options',()=>{
 const {map}=mount();const events=[];let updated=false;
 map.subscribe(event=>{events.push(event);if(event.type==='data'&&!updated){updated=true;map.updateOptions({title:'Latest',projection:'miller'});}});
 map.updateOptions({title:'First',data:[{featureId:'original',value:0}]});assert.equal(map.captureState().options.title,'Latest');assert.equal(map.getFrame().projectionModel.name,'miller');assert.equal(events[0].type,'data');assert.equal(events[1].type,'render');assert(events.every((e,i)=>i===0||e.sequence>events[i-1].sequence));map.destroy();
});
test('subscription removal, listener errors and map destruction are isolated',()=>{
 const diagnostics=[],{map}=mount({onEventError:diagnostic=>diagnostics.push(diagnostic)}),events=[];
 const stop=map.subscribe(()=>{throw Error('listener failure');},{types:['selection']});map.subscribe(event=>events.push(event));map.select('original');assert.equal(diagnostics.length,1);assert.equal(diagnostics[0].code,'EVENT_LISTENER_FAILED');assert.equal(events.at(-1).type,'selection');stop();map.select(null);assert.equal(diagnostics.length,1);
 map.destroy();assert.equal(events.at(-1).type,'destroy');const before=events.length;map.destroy();map.select('original');const unsubscribeDestroyed=map.subscribe(()=>assert.fail('destroyed subscription'));unsubscribeDestroyed();unsubscribeDestroyed();assert.equal(events.length,before);
});
test('destroy requested from a subscriber is delivered once and releases subscriptions',()=>{
 const {map}=mount(),events=[];map.subscribe(event=>{events.push(event.type);if(event.type==='selection')map.destroy();});map.select('original');assert.equal(events.filter(type=>type==='destroy').length,1);assert.equal(map.isDestroyed(),true);
});
test('unbounded reentrant subscribers stop at the dispatch budget',()=>{
 const diagnostics=[],{map}=mount({onEventError:error=>diagnostics.push(error)});let calls=0;const stop=map.subscribe(event=>{if(event.type==='render'){calls++;map.updateOptions({title:String(calls)});}});map.updateOptions({title:'start'});assert.equal(calls,256);assert.equal(diagnostics.at(-1).code,'EVENT_REENTRANCY_LIMIT');stop();map.destroy();
});
test('pointer events carry map pixels and geographic/projected coordinates without mutating input',()=>{
 const {map,document,window}=mount({projection:'equirectangular'}),events=[];map.subscribe(event=>events.push(event),{types:['pointer']});
 const target=document.querySelector('[data-feature]'),event=new window.Event('pointermove',{bubbles:true});Object.assign(event,{clientX:400,clientY:230,pointerType:'pen'});target.dispatchEvent(event);
 assert.equal(events.length,1);const pointer=events[0];assert.equal(pointer.type,'pointer');assert.equal(pointer.action,'move');assert.equal(pointer.pointerType,'pen');assert.deepEqual(pointer.pixel,{x:400,y:230});assert.equal(pointer.viewId,'main');assert.equal(pointer.item.id,'original');assert(pointer.coordinate.every(Number.isFinite));assert(pointer.projected.every(Number.isFinite));assert(Object.isFrozen(pointer.coordinate));
 document.querySelector('.nm-map-surface').dispatchEvent(new window.Event('pointerleave',{bubbles:true}));assert.equal(events.at(-1).action,'leave');assert.equal(events.at(-1).coordinate,undefined);map.destroy();
});
test('resize reports prior and committed dimensions; hidden layers retain original records',()=>{
 let resize;
 const scheduled=new Map();
 let nextFrame=0;
 const layer=preparePointLayer([{id:'p',coordinate:[5,5],value:0}],{id:'cities'}).value;
 const {map,document}=mount({pointLayers:[layer]},window=>{
   window.ResizeObserver=class{constructor(callback){resize=callback;}observe(){}disconnect(){}};
   window.requestAnimationFrame=callback=>{scheduled.set(++nextFrame,callback);return nextFrame;};
   window.cancelAnimationFrame=id=>scheduled.delete(id);
 });
 const events=[];
 map.subscribe(event=>events.push(event),{types:['resize','visibility']});
 const host=document.getElementById('map');
 resize();
 assert.equal(scheduled.size,0);
 Object.defineProperty(host,'clientWidth',{value:450,configurable:true});
 resize();
 resize();
 assert.equal(scheduled.size,1);
 assert.deepEqual(events,[]);
 const [id,render]=scheduled.entries().next().value;
 scheduled.delete(id);
 render();
 assert.equal(events[0].type,'resize');
 assert.equal(events[0].previous.width,800);
 assert.equal(events[0].size.width,450);
 map.setLayerVisibility('cities',false);
 assert.equal(events.at(-1).type,'visibility');
 assert.deepEqual(events.at(-1).hiddenLayers,['cities']);
 assert.equal(map.captureState().options.pointLayers[0].points[0].value,0);
 Object.defineProperty(host,'clientWidth',{value:470,configurable:true});
 resize();
 assert.equal(scheduled.size,1);
 map.destroy();
 assert.equal(scheduled.size,0);
});

test('pointer coordinates round-trip through the owning inset and preserve planar units',()=>{
  const main={type:'Feature',id:'original',properties:{},geometry:{type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}};
  const island={type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[[[20,20],[25,20],[25,25],[20,25],[20,20]]]}};
  const data=prepareMap({type:'FeatureCollection',features:[main,island]},{source}).value;
  const actualPair=(result,expected)=>assert(result.every((value,i)=>Math.abs(value-expected[i])<1e-9),JSON.stringify(result));
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const host=document.getElementById('map');
  const map=createMap(host,data,{insets:[{id:'detail',featureIds:['island'],viewport:{x:60,y:55,width:35,height:40},projection:'mercator'}]}).value;
  const events=[];
  const off=map.subscribe(event=>events.push(event),{types:['pointer']});
  const frame=map.getFrame(),coordinate=[22,22],pixel=sourceCoordinateToPixel(frame,coordinate,'detail');
  const drawing=host.querySelector('.nm-map-surface');
  const dispatch=(target,type,position,detail)=>target.dispatchEvent(Object.assign(
    new window.Event(type,{bubbles:true}),{clientX:position.x,clientY:position.y,detail,pointerType:'mouse'},
  ));
  dispatch(drawing,'pointermove',pixel,0);
  const event=events.at(-1);
  assert.equal(event.viewId,'detail');
  actualPair(event.coordinate,coordinate);
  assert.deepEqual(event.projected,pixelToProjected(frame,pixel.x,pixel.y,'detail'));
  const fromProjected=projectedToPixel(frame,event.projected,event.viewId);
  actualPair([fromProjected.x,fromProjected.y],[pixel.x,pixel.y]);
  dispatch(host.querySelector('[data-feature="island"]'),'click',{x:0,y:0},0);
  assert.equal(events.at(-1).viewId,'detail');
  assert.equal(events.at(-1).pixel,undefined);
  off();
  map.destroy();

  const planar=preparePlanarMap({type:'FeatureCollection',features:[main]},{source}).value;
  const planarMap=createMap(host,planar).value;
  planarMap.subscribe(event=>events.push(event),{types:['pointer']});
  const xy=[4,6];
  dispatch(host.querySelector('.nm-map-surface'),'pointermove',sourceCoordinateToPixel(planarMap.getFrame(),xy),0);
  const eventPlanar=events.at(-1);
  assert.equal(eventPlanar.coordinate,undefined);
  actualPair(eventPlanar.sourceCoordinate,xy);
  actualPair(eventPlanar.projected,xy);
  planarMap.destroy();
});

test('native activation uses the currently owned identity, view and interaction rules',()=>{
  const received=[];
  const current=geographic('original');
  const points=preparePointLayer([{id:'original',coordinate:[5,5],value:0}],{id:'cities'}).value;
  const route=prepareRouteLayer([{id:'original',coordinates:[[4,4],[6,6]]}],{id:'roads'}).value;
  const areas=prepareAreaLayer(current,{id:'regions',data:[{featureId:'original',value:0}]}).value;
  const {map}=mount({
    pointLayers:[points],routeLayers:[route],areaLayers:[areas],
    insets:[{id:'detail',featureIds:['original'],viewport:{x:60,y:55,width:35,height:40}}],
    onPointSelect:item=>received.push(['point',item.id,item.viewId]),
    onRouteSelect:item=>received.push(['route',item.id,item.viewId]),
    onAreaSelect:item=>received.push(['area',item.feature.id,item.viewId]),
  });
  const events=[];
  map.subscribe(event=>events.push(event),{types:['selection']});
  for(const [kind,layerId] of [['point','cities'],['route','roads'],['area','regions']]){
    const result=map.activateItem({kind,layerId,id:'original',viewId:'detail'});
    assert.equal(result.status,'ok',result.diagnostic?.message);
    assert.equal(result.value.kind,kind);
    assert.equal(result.value.viewId,'detail');
    assert.equal(events.at(-1).item.kind,kind);
    assert.equal(events.at(-1).item.viewId,'detail');
  }
  assert.deepEqual(received,[['point','original','detail'],['route','original','detail'],['area','original','detail']]);
  assert.equal(events[0].item.sourceValue,0);
  assert.equal(events[1].item.sourceValue,undefined);
  assert.equal(events[1].item.availability,'absent');
  map.updateOptions({interaction:{layers:{cities:{selection:false}}}});
  assert.equal(map.activateItem({kind:'point',id:'original',layerId:'cities'}).status,'invalid');
  assert.equal(map.activateItem({kind:'bubble',id:'original',layerId:'cities'}).status,'invalid');
  assert.equal(map.activateItem({kind:'route',id:'original',layerId:'roads',viewId:'missing'}).status,'invalid');
  assert.equal(received.length,3);
  map.destroy();
});

test('controlled inset and area proposals leave the accepted scene intact even when observers throw',()=>{
  const current=geographic('original');
  const areas=prepareAreaLayer(current,{id:'regions',data:[{featureId:'original',value:0}]}).value;
  const home={zoom:1,panX:0,panY:0};
  const diagnostics=[],changes=[];
  const {map}=mount({
    selectedArea:null,areaLayers:[areas],insets:[{id:'detail',featureIds:['original'],viewport:{x:60,y:55,width:35,height:40},camera:home}],
    onEventError:error=>diagnostics.push(error),
    onAreaSelect(){throw Error('consumer error');},
  });
  map.subscribe(event=>changes.push(event),{types:['camera','selection']});
  map.subscribe(()=>{throw Error('observer error');},{types:['camera']});
  const previous=map.getFrame(),proposal={zoom:2,panX:0,panY:0};
  assert.equal(map.setInsetCamera('detail',proposal).status,'ok');
  map.selectArea('regions','original','detail');
  assert.deepEqual(changes.map(e=>[e.type,e.applied]),[['camera',false],['selection',false]]);
  assert(changes.every(e=>e.frame===previous));
  assert.equal(map.getFrame(),previous);
  assert.equal(map.captureState().selectedArea,null);
  assert.deepEqual(map.getFrame().insets[0].frame.camera,home);
  assert(diagnostics.length>=2);
  map.destroy();
});

test('both replacement entry points reset incompatible projection cameras and retain subscriptions',()=>{
  const {map}=mount({projection:'mercator'}),events=[];
  map.subscribe(event=>events.push(event),{types:['camera','render']});
  const requested={zoom:2,panX:30,panY:-15},home={zoom:1,panX:0,panY:0};
  assert.equal(map.setCamera(requested).status,'ok');
  assert.equal(map.updateOptions({data:[{featureId:'original',value:0}]}).status,'ok');
  assert.deepEqual(map.getFrame().camera,requested);
  assert.equal(map.update(map.getData(),{projection:'miller'}).status,'ok');
  assert.deepEqual(map.getFrame().camera,home);
  assert.equal(map.setCamera(requested).status,'ok');
  assert.equal(map.updateOptions({projection:undefined}).status,'ok');
  assert.deepEqual(map.getFrame().camera,home);
  assert.equal(map.getFrame().projection,'equalEarth');
  assert.equal(map.update(geographic('replacement'),{camera:requested}).status,'ok');
  assert.deepEqual(map.getFrame().camera,requested);
  assert(events.every((event,index)=>index===0||event.sequence>events[index-1].sequence));
  assert.equal(events.at(-1).frame.baseFeatures[0].id,'replacement');
  map.destroy();
});

test('failed creation and invalid replacement leave host content intact; successful owners tear down and remount',()=>{
  const {document}=parseHTML('<html><body><div id="map"><span id="existing">Existing content</span></div></body></html>');
  const host=document.getElementById('map'),existing=host.firstElementChild;
  const data=geographic('original');
  assert.equal(createMap(host,data,{projection:'unknown'}).status,'invalid');
  assert.deepEqual([...host.children],[existing]);
  const map=createMap(host,data).value,root=map.getElement(),frame=map.getFrame();
  assert.equal(map.update(geographic('replacement'),{zoomLimits:[2,1]}).status,'invalid');
  assert.deepEqual([...host.children],[existing,root]);
  assert.equal(map.getFrame(),frame);
  assert.equal(map.getData(),data);
  map.destroy();
  map.destroy();
  assert.deepEqual([...host.children],[existing]);
  const next=createMap(host,data).value;
  assert.notEqual(next.getElement(),root);
  next.destroy();
  assert.deepEqual([...host.children],[existing]);
});
