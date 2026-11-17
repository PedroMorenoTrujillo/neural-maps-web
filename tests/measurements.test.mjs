import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePlanarMap,createSonification} from '../dist/index.js';
import {isPreparedMapData} from '@neural-maps/core';
import {snapshotOptions,isOwnedSnapshot} from '../dist/snapshot.js';
import {getPlanningMapData} from '../dist/measurements.js';
import {planWebMap} from '../dist/svg.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Original fixture',url:'local:',license:'Test',version:'1',attribution:'Original source IDs'};
const geography=(id='a')=>ok(prepareMap({type:'FeatureCollection',features:[id,'b','c'].map((key,i)=>({type:'Feature',id:key,properties:{name:key},geometry:{type:'Polygon',coordinates:[[[i*20,0],[i*20+4,0],[i*20+4,4],[i*20,4],[i*20,0]]]}}))},{source})),data=geography();
const regionState=frame=>({domain:frame.colorDomain,unmatched:frame.unmatchedDataIds,rows:frame.baseFeatures.map(f=>[f.id,f.value,f.availability,f.color,f.path]),insets:frame.insets.map(i=>({id:i.id,frame:regionState(i.frame)}))});

test('only snapshot-owned arrays are compiled and cached; caller-frozen raw arrays stay raw',()=>{
 const row={featureId:'a',value:0},raw=[row],frozen=Object.freeze([row]);assert(!isOwnedSnapshot(raw));assert(!isOwnedSnapshot(frozen));assert.strictEqual(ok(getPlanningMapData(raw)),raw);assert.strictEqual(ok(getPlanningMapData(frozen)),frozen);
 const owned=snapshotOptions({data:raw}).data,prepared=ok(getPlanningMapData(owned));assert(isOwnedSnapshot(owned));assert(isPreparedMapData(prepared));assert.strictEqual(ok(getPlanningMapData(owned)),prepared);assert.equal(prepared.rows[0].value,0);row.value=5;assert.equal(prepared.rows[0].value,0);assert.equal(ok(getPlanningMapData(raw))[0].value,5);const next=snapshotOptions({data:raw}).data,nextPrepared=ok(getPlanningMapData(next));assert.notStrictEqual(nextPrepared,prepared);assert.equal(nextPrepared.rows[0].value,5);assert.equal(ok(getPlanningMapData(undefined)),undefined);assert.equal(getPlanningMapData(prepared).diagnostic.code,'INVALID_MAP_MEASUREMENTS');
});

test('pure Web plans revalidate mutable raw data while owned plans reuse source bindings',()=>{
 const rows=[{featureId:'a',value:0},{featureId:'unknown',value:99}],owned=snapshotOptions({data:rows}),first=ok(planWebMap(data,owned)),next=ok(planWebMap(data,{...owned,title:'Styled'}));assert.strictEqual(first.unmatchedDataIds,next.unmatchedDataIds);assert.equal(first.baseFeatures[0].value,0);
 rows[0].value=5;const raw=ok(planWebMap(data,{data:rows}));assert.equal(raw.baseFeatures[0].value,5);assert.equal(ok(planWebMap(data,owned)).baseFeatures[0].value,0);rows[0].value=NaN;assert.equal(planWebMap(data,{data:rows}).status,'invalid');assert.equal(ok(planWebMap(data,owned)).baseFeatures[0].value,0);
 const invalidOwned=snapshotOptions({data:[{featureId:'a',value:1},{featureId:'a',value:2}]}).data;assert.equal(getPlanningMapData(invalidOwned).diagnostic.code,'DUPLICATE_DATA_ID');assert.equal(getPlanningMapData(invalidOwned).diagnostic.code,'DUPLICATE_DATA_ID','Invalid inputs never create a reusable model.');
});

test('controller options remain original-data arrays for optional owners and recompile only explicit measurement replacements',()=>{
 const rows=[{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'unknown',value:100}],{document}=parseHTML('<html><body><div id="map"></div></body></html>'),map=ok(createMap(document.getElementById('map'),data,{data:rows})),initial=map.captureState(),compiled=ok(getPlanningMapData(initial.options.data));assert(Array.isArray(initial.options.data));assert(!isPreparedMapData(initial.options.data));assert.equal(initial.options.data.length,3);
 const changes=[];map.subscribe(event=>changes.push(event),{types:['data']});ok(map.updateOptions({title:'Style one'}));const bound=map.getFrame().unmatchedDataIds;ok(map.updateOptions({description:'Style two'}));assert.strictEqual(map.getFrame().unmatchedDataIds,bound);assert.strictEqual(ok(getPlanningMapData(map.captureState().options.data)),compiled);assert.equal(changes.length,0);const audio=ok(createSonification(map));assert.equal(audio.getTimeline().sourceCount,3);assert.equal(audio.getTimeline().events[0].value,0);
 rows[0].value=10;ok(map.updateOptions({data:rows}));assert.equal(changes.length,1);assert.deepEqual(changes[0].changed,['measurements']);const replacement=ok(getPlanningMapData(map.captureState().options.data));assert.notStrictEqual(replacement,compiled);assert.equal(replacement.rows[0].value,10);assert.equal(compiled.rows[0].value,0);assert.equal(map.getFrame().baseFeatures[0].value,10);assert(map.exportCsv().includes('"a","a","10","value"'));audio.destroy();map.destroy();
});

test('owned and raw plans remain identical across color axes, visibility and geographic insets',()=>{
 const rows=[{featureId:'c',value:100},{featureId:'unknown',value:-999},{featureId:'b',value:null},{featureId:'a',value:1}],configs=[{colorScale:{type:'logarithmic',reversed:true}},{colorScale:{classes:[{to:1,color:'#ff0000'},{from:1,color:'#00ff00'}]}},{regionVisibility:{mode:'matched',hiddenIds:['c']}}];
 for(const config of configs){const options={...config,insets:[{id:'detail',featureIds:['b'],viewport:{x:65,y:60,width:30,height:30}}]},owned=snapshotOptions({...options,data:rows}),raw=ok(planWebMap(data,{...options,data:rows})),prepared=ok(planWebMap(data,owned));assert.deepEqual(regionState(prepared),regionState(raw));assert.equal(prepared.baseFeatures.length,3);assert.equal(prepared.insets[0].frame.baseFeatures[0].availability,'null');assert.deepEqual(prepared.insets[0].frame.unmatchedDataIds,[]);assert.deepEqual(prepared.unmatchedDataIds,['unknown']);}
 const planar=ok(preparePlanarMap({type:'Feature',id:'a',properties:{},geometry:{type:'Polygon',coordinates:[[[1000,2000],[1100,2000],[1100,2100],[1000,2100],[1000,2000]]]}},{source})),options={data:[{featureId:'a',value:0}]};assert.deepEqual(regionState(ok(planWebMap(planar,snapshotOptions(options)))),regionState(ok(planWebMap(planar,options))));
});
