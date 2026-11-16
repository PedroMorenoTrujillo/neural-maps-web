import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,prepareAreaLayer,prepareGeoHeatmapLayer,renderMapSvg,createMap} from '../dist/index.js';
const source={title:'Original source',url:'https://example.org',license:'Test',version:'1',attribution:'Test'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const map=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Land'},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}}]},{source}));
const layer=unwrap(prepareGeoHeatmapLayer([{id:'cell',name:'<measured>',coordinate:[0,0],value:0}],{id:'heat',source,colSize:2,rowSize:2}));
test('server SVG includes independent area layers and escapes cell metadata',()=>{
 const svg=unwrap(renderMapSvg(map,{areaLayers:[layer]})),{document}=parseHTML(svg);assert.equal(document.querySelectorAll('[data-feature]').length,1);assert.equal(document.querySelectorAll('[data-area]').length,1);assert(svg.includes('&lt;measured&gt;'));assert(!svg.includes('<measured>'));assert.equal(document.querySelector('[data-area-layer]').getAttribute('stroke'),'#ffffff');
});
test('area selection uses its layer namespace and keeps paths during camera changes',()=>{
 const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let chosen;const host=document.getElementById('map'),controller=unwrap(createMap(host,map,{areaLayers:[layer],onAreaSelect:hit=>chosen=hit})),path=host.querySelector('[data-area]'),original=path.getAttribute('d');
 path.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(chosen.layerId,'heat');assert.equal(chosen.feature.id,'cell');assert(path.hasAttribute('data-selected'));controller.zoomBy(2);assert.equal(host.querySelector('[data-area]'),path);assert.equal(path.getAttribute('d'),original);assert.equal(controller.exportAreasCsv().split('\r\n').length,2);assert(controller.exportAreasCsv().includes('"0","value"'));
 controller.selectArea('heat',null);assert(!path.hasAttribute('data-selected'));assert.equal(chosen,undefined);controller.destroy();
});
test('controlled area selection proposes without applying and invalid updates preserve the old view',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>');let chosen;const host=document.getElementById('map'),controller=unwrap(createMap(host,map,{areaLayers:[layer],selectedArea:null,onAreaSelect:hit=>chosen=hit}));controller.selectArea('heat','cell');assert.equal(chosen.feature.id,'cell');assert(!host.querySelector('[data-area]').hasAttribute('data-selected'));const before=controller.getFrame();assert.equal(controller.updateOptions({areaLayers:[{...layer}]}).status,'invalid');assert.equal(controller.getFrame(),before);controller.destroy();
});
test('multiple area layers retain their independent values and styles on resize/update',()=>{
 const second=unwrap(prepareAreaLayer(map,{id:'overlay',data:[{featureId:'land',value:10}],style:{stroke:'#123456',strokeWidth:2,dash:[4,2],opacity:.5}})),{document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),controller=unwrap(createMap(host,map,{areaLayers:[layer,second]}));assert.equal(host.querySelectorAll('[data-area-layer]').length,2);assert.equal(host.querySelectorAll('[data-area-layer]')[1].getAttribute('stroke-dasharray'),'4 2');controller.updateOptions({width:640});assert.equal(controller.getFrame().areaLayers[0].features[0].value,0);assert.equal(controller.getFrame().areaLayers[1].features[0].value,10);controller.destroy();
});
