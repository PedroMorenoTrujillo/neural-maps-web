import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePointLayer} from '../dist/index.js';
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
 map.destroy();assert.equal(events.at(-1).type,'destroy');const before=events.length;map.destroy();map.select('original');map.subscribe(()=>assert.fail('destroyed subscription'));assert.equal(events.length,before);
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
 let resize;const layer=preparePointLayer([{id:'p',coordinate:[5,5],value:0}],{id:'cities'}).value;
 const {map,document}=mount({pointLayers:[layer]},window=>{window.ResizeObserver=class{constructor(callback){resize=callback;}observe(){}disconnect(){}};});const events=[];map.subscribe(event=>events.push(event),{types:['resize','visibility']});
 const host=document.getElementById('map');Object.defineProperty(host,'clientWidth',{value:450,configurable:true});resize();assert.equal(events[0].type,'resize');assert.equal(events[0].previous.width,800);assert.equal(events[0].size.width,450);map.setLayerVisibility('cities',false);assert.equal(events.at(-1).type,'visibility');assert.deepEqual(events.at(-1).hiddenLayers,['cities']);assert.equal(map.captureState().options.pointLayers[0].points[0].value,0);map.destroy();
});
