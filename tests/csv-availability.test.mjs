import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv,prepareMap,preparePointLayer,prepareRegionBubbleLayer,prepareRouteLayer,prepareTileLayer} from '@neural-maps/core';
import {exportPointsCsv,exportRoutesCsv,exportTilesCsv} from '../dist/svg.js';

const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const records=text=>{const table=ok(parseCsv(text));return table.rows.map(row=>Object.fromEntries(table.columns.map((key,i)=>[key,row[i]])));};
const source={title:'Original source',url:'local:',license:'Test',version:'1',attribution:'Original source'};

test('CSV preserves absent, null and zero behind clusters and outside the viewport',()=>{
  const points=ok(preparePointLayer([{id:'absent',coordinate:[0,0]},{id:'null',coordinate:[0,0],value:null},{id:'zero',coordinate:[179,80],value:0}],{id:'points',cluster:{enabled:true}}));
  const rows=records(exportPointsCsv({pointLayers:[points]}));
  assert.deepEqual(rows.map(row=>[row.id,row.value,row.availability]),[['absent','','absent'],['null','','null'],['zero','0','value']]);
  assert.equal(rows[2].longitude,'179');assert.equal(rows[2].latitude,'80');assert.equal(rows[0].source_feature_id,'');
  const route=ok(prepareRouteLayer([{id:'absent',coordinates:[[0,0],[1,1]]},{id:'null',coordinates:[[0,0],[1,1]],value:null},{id:'zero',coordinates:[[0,0],[1,1]],value:0}],{id:'routes'}));
  assert.deepEqual(records(exportRoutesCsv({routeLayers:[route]})).map(row=>[row.id,row.value,row.availability]),[['absent','','absent'],['null','','null'],['zero','0','value']]);
});

test('CSV retains original region bubbles without inventing coordinates for unanchored or unknown features',()=>{
  const map=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Original land'},geometry:{type:'Point',coordinates:[1,2]}},{type:'Feature',id:'no-position',properties:{name:'No position'},geometry:null}]},{source}));
  const result=ok(prepareRegionBubbleLayer(map,[{id:'anchored',featureId:'land',value:0},{id:'unanchored',featureId:'no-position',value:null},{id:'unknown',featureId:'missing'}],{id:'bubbles'}));
  assert.equal(result.layer.points.length,1);
  const rows=records(exportPointsCsv({pointLayers:[result.layer]}));
  assert.deepEqual(rows.map(row=>[row.id,row.source_feature_id,row.availability]),[['anchored','land','value'],['unanchored','no-position','null'],['unknown','missing','absent']]);
  assert.equal(rows[0].name,'Original land');assert.equal(rows[0].longitude,'1');assert.equal(rows[0].latitude,'2');
  for(const row of rows.slice(1)){assert.equal(row.longitude,'');assert.equal(row.latitude,'');}
});

test('cartogram CSV labels its original grid and preserves null versus zero',()=>{
  const layer=ok(prepareTileLayer([{id:'null',x:0,y:0,value:null},{id:'zero',x:1,y:0,value:0}],{id:'grid',source}));
  assert.deepEqual(records(exportTilesCsv({tileLayers:[layer]})).map(row=>[row.id,row.x,row.y,row.value,row.availability]),[['null','0','0','','null'],['zero','1','0','0','value']]);
});
