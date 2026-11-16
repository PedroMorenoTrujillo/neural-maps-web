import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,createMap,renderMapSvg,exportMapCsv} from '../dist/index.js';
const source={title:'A real source',url:'https://example.org',license:'Test',version:'1',attribution:'Test'};
const input={type:'FeatureCollection',features:[{type:'Feature',id:'<region>',properties:{name:'<script>alert(1)</script>'},geometry:{type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}}]};
const data=prepareMap(input,{source}).value;
test('SVG serialization works without DOM and escapes source text and identities',()=>{
 const result=renderMapSvg(data,{title:'<unsafe>',width:800,height:460});assert.equal(result.status,'ok');assert(!result.value.includes('<script>'));assert(result.value.includes('&lt;script&gt;'));assert(result.value.includes('fill-rule="evenodd"'));assert(result.value.includes('data-feature="&lt;region&gt;"'));
});
test('Web mounts, selects, updates values and exports every original feature',()=>{
 const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');const host=document.getElementById('map');let chosen;
 const result=createMap(host,data,{onSelect:feature=>{chosen=feature?.id;}});assert.equal(result.status,'ok');const map=result.value;
 assert.equal(host.querySelectorAll('path[data-feature]').length,1);host.querySelector('path[data-feature]').dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(chosen,'<region>');assert.equal(map.getFrame().features.length,1);
 const update=map.updateOptions({data:[{featureId:'<region>',value:0},{featureId:'missing',value:42}]});assert.equal(update.status,'ok');assert.equal(map.getFrame().features[0].value,0);assert.deepEqual(map.getFrame().unmatchedDataIds,['missing']);
 const before=map.getFrame();assert.equal(map.updateOptions({projection:'not-real'}).status,'invalid');assert.equal(map.getFrame(),before);
 assert.equal(map.exportCsv().split('\r\n').length,2);assert(map.exportSvg().includes('&lt;script&gt;'));map.zoomBy(2);assert.equal(map.getFrame().camera.zoom,2);map.resetView();assert.equal(map.getFrame().camera.zoom,1);
 map.destroy();assert.equal(host.children.length,0);map.destroy();assert.equal(map.update(data).status,'invalid');
});
test('controlled selection and camera emit proposals without applying them',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>');let camera,selected;
 const map=createMap(document.getElementById('map'),data,{camera:{zoom:1,panX:0,panY:0},selectedId:null,onCameraChange:value=>camera=value,onSelect:f=>selected=f?.id}).value;
 map.zoomBy(2);assert.equal(camera.zoom,2);assert.equal(map.getFrame().camera.zoom,1);map.select('<region>');assert.equal(selected,'<region>');assert(!map.exportSvg().includes('data-selected="true"'));map.destroy();
});
test('CSV retains missing values and protects spreadsheet formula text',()=>{
 const map=prepareMap({...input,features:[{...input.features[0],id:'=SUM(A1)',properties:{name:'@cmd'}}]},{source}).value;
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>');const result=createMap(document.getElementById('map'),map).value,csv=result.exportCsv();assert(csv.includes("'=SUM(A1)"));assert(csv.includes("'@cmd"));assert(csv.includes('"","absent"'));result.destroy();
});
test('source lines remain unfilled lines and do not become invented regions',()=>{
 const line=prepareMap({...input,features:[{...input.features[0],id:'river',geometry:{type:'LineString',coordinates:[[0,0],[10,0],[5,5]]}}]},{source}).value;
 const result=renderMapSvg(line);assert.equal(result.status,'ok');const {document}=parseHTML(result.value),path=document.querySelector('path[data-feature]');assert.equal(path.getAttribute('fill'),'none');assert(!path.getAttribute('d').includes('Z'));
});
