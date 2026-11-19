import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,prepareAreaLayer,prepareTileLayer,prepareFlowLayer,patchPointLayer,createMap,updatePointLayer,updateMapLayers} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Test'},data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}}]},{source})),points=rows=>unwrap(preparePointLayer(rows,{id:'cities'}));
function setup(){const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),cities=points([{id:'a',coordinate:[-5,0]},{id:'b',coordinate:[5,0]}]),other=unwrap(preparePointLayer([{id:'a',coordinate:[0,5]}],{id:'other'})),flows=unwrap(prepareFlowLayer([{id:'link',from:{layerId:'cities',id:'a'},to:{layerId:'cities',id:'b'},weight:4}],{id:'links',pointLayers:[cities]})),map=unwrap(createMap(document.getElementById('map'),data,{pointLayers:[cities,other],routeLayers:[flows],projection:'equirectangular'}));return {map,cities,other,flows,host:document.getElementById('map')};}
test('one source replacement updates linked flow coordinates, SVG, CSV and retains other layers and coastlines',()=>{
 const {map,other,flows,host}=setup(),coast=host.querySelector('[data-feature]'),path=host.querySelector('[data-route] path').getAttribute('d'),next=points([{id:'a',coordinate:[-3,2]},{id:'b',coordinate:[5,0]}]);unwrap(updatePointLayer(map,next));const snapshot=map.captureState();assert.equal(snapshot.options.pointLayers[1],other);assert.deepEqual(snapshot.options.routeLayers[0].routes[0].coordinates,[[-3,2],[5,0]]);assert.notEqual(host.querySelector('[data-route] path').getAttribute('d'),path);assert(host.querySelector('[data-feature]')===coast);assert(map.exportRoutesCsv().includes('[[-3,2],[5,0]]'));assert.deepEqual(flows.routes[0].coordinates,[[-5,0],[5,0]]);assert.equal(snapshot.options.routeLayers[0].flowData,flows.flowData);map.destroy();
});
test('invalid link updates roll back both sources and routes, and hidden originals still resolve',()=>{
 const {map,host}=setup(),before=map.getFrame(),path=host.querySelector('[data-route] path').getAttribute('d');assert.equal(updatePointLayer(map,points([{id:'a',coordinate:[1,1]}])).status,'invalid');assert.equal(map.getFrame(),before);assert.equal(host.querySelector('[data-route] path').getAttribute('d'),path);unwrap(map.setLayerVisibility('cities',false));unwrap(updatePointLayer(map,points([{id:'a',coordinate:[1,1]},{id:'b',coordinate:[5,0]}])));assert.equal(map.getFrame().pointLayers.length,1);assert.deepEqual(map.captureState().options.routeLayers[0].routes[0].coordinates[0],[1,1]);assert.equal(updatePointLayer(map,unwrap(preparePointLayer([],{id:'unknown'}))).status,'invalid');map.destroy();assert.equal(updatePointLayer(map,points([])).status,'invalid');
});

test('CSV retains numeric negative coordinates/values while still escaping formula-like source text',()=>{
 const {map}=setup(),replacement=unwrap(preparePointLayer([{id:'=source-id',name:'-source-name',coordinate:[-3,-4],value:-2}],{id:'cities'}));unwrap(updatePointLayer(map,replacement,{rebindFlows:false}));const csv=map.exportPointsCsv();assert(csv.includes("\"'=source-id\""));assert(csv.includes("\"'-source-name\""));assert(csv.includes('"-3","-4","-2"'));map.destroy();
});

test('incremental source patches preserve unchanged records and rebind only coordinate-dependent flows',()=>{
 const {map,cities,flows,host}=setup(),coast=host.querySelector('[data-feature]'),changed=unwrap(patchPointLayer(cities,[{id:'a',value:0}]));assert.equal(changed.points[1],cities.points[1]);unwrap(updatePointLayer(map,changed));assert.equal(map.captureState().options.routeLayers[0],flows);assert.equal(map.captureState().options.pointLayers[0].points[0].value,0);const moved=unwrap(patchPointLayer(changed,[{id:'a',coordinate:[-2,2]}]));unwrap(updatePointLayer(map,moved));assert.deepEqual(map.captureState().options.routeLayers[0].routes[0].coordinates[0],[-2,2]);assert.deepEqual(cities.points[0].coordinate,[-5,0]);assert(host.querySelector('[data-feature]')===coast);map.destroy();
});

test('layer batches add, move, hide and remove by original ID in one accepted transaction',()=>{
  const {map,host,other}=setup(),root=map.getElement(),coast=host.querySelector('[data-feature]');
  const extra=unwrap(prepareAreaLayer(data,{id:'measurements',data:[{featureId:'land',value:0}]}));
  const tiles=unwrap(prepareTileLayer([{id:'cell',x:0,y:0,value:0}],{id:'cells',source}));
  const events=[];
  map.subscribe(event=>events.push(event));
  unwrap(updateMapLayers(map,[
    {action:'set',kind:'area',layer:extra},
    {action:'set',kind:'tile',layer:tiles},
    {action:'patchPoints',id:'cities',changes:[{id:'a',coordinate:[-2,1],value:0}]},
    {action:'visibility',id:'cells',visible:false},
  ]));
  assert.equal(map.getElement(),root);
  assert.equal(host.querySelector('[data-feature]'),coast);
  assert.equal(map.captureState().options.pointLayers[1],other);
  assert.deepEqual(map.captureState().options.routeLayers[0].routes[0].coordinates,[[-2,1],[5,0]]);
  assert.equal(map.getFrame().tileLayers.length,0);
  assert.equal(map.captureState().options.tileLayers[0],tiles);
  assert.deepEqual(events.map(event=>event.type),['data','render','visibility']);
  assert.deepEqual(events[0].changed,['points','areas','tiles','routes']);
  assert(events.every(event=>event.frame===map.getFrame()));
  const frame=map.getFrame();
  assert.equal(updateMapLayers(map,[{action:'remove',id:'cities'}]).status,'invalid');
  assert.equal(map.getFrame(),frame);
  unwrap(map.updateOptions({layerOrder:[{target:{kind:'tile',layerId:'cells'},zIndex:1}]}));
  unwrap(updateMapLayers(map,[
    {action:'remove',id:'cells'},
    {action:'remove',id:'cities'},
    {action:'remove',id:'links'},
  ]));
  assert.deepEqual(map.captureState().options.hiddenLayers,[]);
  assert.deepEqual(map.captureState().options.layerOrder,[]);
  assert.equal(map.captureState().options.pointLayers[0],other);
  assert.equal(map.captureState().options.areaLayers[0],extra);
  assert.equal(map.getElement(),root);
  map.destroy();
});

test('full layer replacement can insert and remove original points while retaining the map owner',()=>{
  const {map}=setup();
  const root=map.getElement(),original=map.captureState().options;
  const withExtra=points([{id:'a',coordinate:[-5,0]},{id:'b',coordinate:[5,0]},{id:'c',coordinate:[0,1],value:0}]);
  unwrap(updateMapLayers(map,[{action:'set',kind:'point',layer:withExtra}]));
  assert.equal(map.captureState().options.pointLayers[0].points[2].id,'c');
  assert.equal(map.captureState().options.routeLayers,original.routeLayers);
  unwrap(updateMapLayers(map,[{action:'set',kind:'point',layer:original.pointLayers[0]}]));
  assert.equal(map.captureState().options.pointLayers[0].points.length,2);
  assert.equal(map.getElement(),root);
  map.destroy();
});
