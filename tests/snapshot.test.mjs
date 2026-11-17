import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,createDrilldown,prepareMap,preparePointLayer,prepareAreaLayer} from '../dist/index.js';
import {snapshotOptions} from '../dist/snapshot.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const source={title:'Snapshot fixture',url:'local:',license:'Test',version:'1',attribution:'Authored source'};
const geo=id=>unwrap(prepareMap({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]] }},{source})),data=geo('original');
function mount(options={}){const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data,options));return {map,document,host};}

test('snapshots reuse only their own frozen containers while caller data is copied on every explicit acceptance',()=>{
 const points=unwrap(preparePointLayer([{id:'p',coordinate:[0,0]}],{id:'points'})),fn=value=>String(value),row={featureId:'original',value:0},raw={data:[row],pointLayers:[points],labels:{offset:{x:2,y:3},formatter:fn},formatValue:fn},first=snapshotOptions(raw),again=snapshotOptions(first),merged=snapshotOptions({...first,title:'Changed title'});
 assert.strictEqual(again,first);assert.strictEqual(merged.data,first.data);assert.strictEqual(merged.labels,first.labels);assert.strictEqual(merged.pointLayers,first.pointLayers);assert.strictEqual(merged.pointLayers[0],points);assert.strictEqual(first.labels.formatter,fn);assert.strictEqual(first.formatValue,fn);assert(Object.isFrozen(first));assert(Object.isFrozen(first.data[0]));assert(!Object.isFrozen(raw));assert(!Object.isFrozen(row));assert(!Object.isFrozen(raw.labels.offset));
 row.value=20;raw.labels.offset.x=99;const reapplied=snapshotOptions(raw);assert.notStrictEqual(reapplied,first);assert.notStrictEqual(reapplied.data,first.data);assert.equal(reapplied.data[0].value,20);assert.equal(reapplied.labels.offset.x,99);assert.equal(first.data[0].value,0);assert.equal(first.labels.offset.x,2);
 const shallowFrozen=snapshotOptions({data:Object.freeze([row])});row.value=50;assert.equal(shallowFrozen.data[0].value,20,'A caller-frozen array still needs owned row copies.');
 const frozenConfig=Object.freeze({schema:'neural-map-data/1',data:[{featureId:'original',value:1}]}),snapshot=snapshotOptions(frozenConfig);frozenConfig.data[0].value=2;assert.equal(snapshot.data[0].value,1,'The options root is configuration, even if it has an unrelated schema property.');
});

test('accepted options isolate caller mutation until an explicit update reapplies the mutable input',()=>{
 const points=unwrap(preparePointLayer([{id:'p',coordinate:[0,0],value:0}],{id:'points'})),proposals=[],callback=camera=>proposals.push(camera),rows=[{featureId:'original',value:5}],raw={title:'Accepted title',projection:'equirectangular',data:rows,camera:{zoom:1,panX:0,panY:0},colors:{original:'#ff0000'},labels:{fontSize:12},tooltip:{offset:8},markers:[{id:'m',name:'Original marker',coordinate:[0,0]}],pointLayers:[points],onCameraChange:callback}, {map,host}=mount(raw),accepted=map.captureState();
 assert.notStrictEqual(accepted.options,raw);assert.notStrictEqual(accepted.options.data,rows);assert.notStrictEqual(accepted.options.camera,raw.camera);assert.strictEqual(accepted.options.pointLayers[0],points);assert.strictEqual(accepted.options.onCameraChange,callback);
 rows[0].value=100;raw.camera.zoom=4;raw.colors.original='#000000';raw.title='Raw title changed';raw.labels.fontSize=30;raw.tooltip.offset=100;raw.markers[0].coordinate[0]=5;raw.pointLayers.length=0;raw.onCameraChange=()=>assert.fail('The accepted callback cannot be silently replaced.');
 map.zoomBy(2);assert.equal(proposals.at(-1).zoom,2);assert.equal(map.getFrame().camera.zoom,1);unwrap(map.updateOptions({description:'Explicit style update'}));const current=map.captureState();assert.strictEqual(current.options.data,accepted.options.data);assert.strictEqual(current.options.camera,accepted.options.camera);assert.equal(map.getFrame().baseFeatures[0].value,5);assert.equal(map.getFrame().baseFeatures[0].color,'#ff0000');assert.equal(current.options.labels.fontSize,12);assert.equal(current.options.tooltip.offset,8);assert.equal(current.options.markers[0].coordinate[0],0);assert.equal(current.options.pointLayers.length,1);assert(host.querySelector('svg').getAttribute('aria-label').includes('Accepted title'));
 raw.onCameraChange=callback;unwrap(map.updateOptions(raw));const reapplied=map.captureState();assert.equal(map.getFrame().baseFeatures[0].value,100);assert.equal(map.getFrame().camera.zoom,4);assert.equal(reapplied.options.labels.fontSize,30);assert.equal(reapplied.options.pointLayers.length,0);assert.equal(reapplied.options.title,'Raw title changed');assert.equal(accepted.options.data[0].value,5);assert.equal(accepted.options.camera.zoom,1);assert(!Object.isFrozen(raw.camera));map.destroy();
});

test('100,000 raw measurement rows are snapshotted once rather than on capture, zoom or style updates',()=>{
 let copies=0;const rows=Array.from({length:100000},(_,i)=>({featureId:i===0?'original':'unmatched-'+i,value:i}));Object.defineProperty(rows,Symbol.iterator,{value:function*(){copies++;for(let i=0;i<this.length;i++)yield this[i];}});
 const {map}=mount({data:rows}),initial=map.captureState();assert.equal(copies,1);assert.equal(initial.options.data.length,100000);assert.equal(map.getFrame().unmatchedDataIds.length,99999);
 for(let i=0;i<1000;i++){const state=map.captureState();assert.strictEqual(state.options,initial.options);assert.strictEqual(state.options.data,initial.options.data);assert.strictEqual(state.insetCameras,initial.insetCameras);}
 for(let i=0;i<20;i++){map.zoomBy(1.01);assert.strictEqual(map.captureState().options.data,initial.options.data);}assert.equal(copies,1);
 unwrap(map.updateOptions({title:'Style-only acceptance'}));const styled=map.captureState();assert.notStrictEqual(styled.options,initial.options);assert.strictEqual(styled.options.data,initial.options.data);assert.equal(copies,1);
 rows[0].value=42;unwrap(map.updateOptions({data:rows}));const changed=map.captureState();assert.equal(copies,2);assert.notStrictEqual(changed.options.data,initial.options.data);assert.equal(changed.options.data[0].value,42);assert.equal(map.getFrame().baseFeatures[0].value,42);assert.equal(initial.options.data[0].value,0);rows[0].value=99;map.zoomBy(1.01);assert.equal(map.captureState().options.data[0].value,42);map.destroy();
});

test('local cameras remain uncontrolled in accepted configuration during render callbacks and restores',()=>{
 let controller;const seen=[],{map}=mount({data:[{featureId:'original',value:2}],labels:{formatter:item=>{if(controller)seen.push(controller.captureState().options.camera);return item.name;}}});controller=map;map.zoomBy(2);map.select('original');const snapshot=map.captureState();assert.equal(snapshot.options.camera,undefined);assert.equal(snapshot.options.selectedId,undefined);assert.equal(snapshot.camera.zoom,2);assert.equal(snapshot.selectedId,'original');
 unwrap(map.updateOptions({showLabels:true,title:'Local options'}));assert(seen.length>0);assert(seen.every(camera=>camera===undefined));const callbackStates=[];map.subscribe(event=>{if(event.type==='render')callbackStates.push(map.captureState().options.camera);});unwrap(map.update(geo('child'),{}));unwrap(map.restoreState(snapshot));assert.equal(map.getFrame().camera.zoom,2);assert.equal(map.captureState().selectedId,'original');assert.equal(map.captureState().options.camera,undefined);assert(callbackStates.every(camera=>camera===undefined));map.zoomBy(2);assert.equal(map.getFrame().camera.zoom,4);map.destroy();
});

test('captured local area selection cannot be mutated through a snapshot and restores independently of control options',()=>{
 const layer=unwrap(prepareAreaLayer(data,{id:'overlay',data:[{featureId:'original',value:0}]})),{map}=mount({areaLayers:[layer]});map.selectArea('overlay','original');const snapshot=map.captureState();assert.equal(snapshot.options.selectedArea,undefined);assert.deepEqual(snapshot.selectedArea,{layerId:'overlay',featureId:'original'});assert(Object.isFrozen(snapshot.selectedArea));assert.throws(()=>{snapshot.selectedArea.featureId='changed';},TypeError);assert.equal(map.captureState().selectedArea.featureId,'original');
 map.selectArea('overlay',null);unwrap(map.restoreState(snapshot));assert.deepEqual(map.captureState().selectedArea,{layerId:'overlay',featureId:'original'});assert.equal(map.captureState().options.selectedArea,undefined);map.selectArea('overlay',null);assert.equal(map.captureState().selectedArea,null);assert.equal(snapshot.selectedArea.featureId,'original');map.destroy();
});

test('invalid updates retain the accepted options and drilldown restores the same immutable source data',async()=>{
 const rows=[{featureId:'original',value:3}],{map}=mount({title:'Root',data:rows}),snapshot=map.captureState(),root={id:'root',title:'Root',data,links:{original:'child'}},child={id:'child',title:'Child',data:geo('child')},nav=unwrap(createDrilldown(map,{root,levels:[child]}));
 rows[0].value=100;const before=map.getFrame();assert.equal(map.updateOptions({data:[{featureId:'original',value:NaN}]}).status,'invalid');assert.strictEqual(map.getFrame(),before);assert.strictEqual(map.captureState().options,snapshot.options);unwrap(await nav.drillFeature('original'));assert.equal(map.getData(),child.data);assert.equal(map.captureState().options.camera,undefined);unwrap(nav.drillUp());assert.equal(map.getData(),data);assert.equal(map.getFrame().baseFeatures[0].value,3);assert.strictEqual(map.captureState().options.data,snapshot.options.data);assert.equal(map.captureState().options.camera,undefined);map.destroy();
});


test('camera proposal callbacks remain mutable without changing the owned camera used by a later refresh',()=>{
 const proposals=[],{map}=mount({onCameraChange:camera=>{proposals.push(camera);camera.zoom=63;camera.panX=12345;}});map.zoomBy(2);assert.equal(proposals[0].zoom,63);assert(!Object.isFrozen(proposals[0]));assert.equal(map.getFrame().camera.zoom,2);assert.equal(map.getFrame().camera.panX,0);unwrap(map.updateOptions({title:'Refresh after callback mutation'}));assert.equal(map.getFrame().camera.zoom,2);assert.equal(map.getFrame().camera.panX,0);assert.equal(map.captureState().options.camera,undefined);map.zoomBy(2);assert.equal(map.getFrame().camera.zoom,4);map.destroy();
});


test('restoring a caller-created mutable camera keeps the accepted local view independent',()=>{
 const {map}=mount(),original=map.captureState(),camera={zoom:3,panX:12,panY:-5},snapshot={...original,camera};unwrap(map.restoreState(snapshot));assert.equal(map.getFrame().camera.zoom,3);camera.zoom=40;camera.panX=999;unwrap(map.updateOptions({title:'After caller mutated restored camera'}));assert.equal(map.getFrame().camera.zoom,3);assert.equal(map.getFrame().camera.panX,12);assert.equal(map.captureState().options.camera,undefined);assert(!Object.isFrozen(camera));map.destroy();
});
