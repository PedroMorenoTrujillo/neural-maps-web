import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,createMap,renderMapSvg,createProjection,registerProjection} from '../dist/index.js';
const source={title:'Test',url:'local:',license:'Test',version:'1',attribution:'Projection test fixtures'};
const features=[{type:'Feature',id:'horizon',properties:{name:'Horizon'},geometry:{type:'Polygon',coordinates:[[[70,-30],[120,-30],[120,30],[70,30],[70,-30]]]}},{type:'Feature',id:'back',properties:{name:'Back'},geometry:{type:'Polygon',coordinates:[[[130,20],[140,20],[140,30],[130,30],[130,20]]]}}];
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},data=unwrap(prepareMap({type:'FeatureCollection',features},{source}));
test('live and exported globe paths retain circular clipping and hide the rear side',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data,{projection:'orthographic'}));assert.equal(host.querySelector('[data-feature="back"]'),null);assert.match(host.querySelector('[data-feature="horizon"]').getAttribute('d'),/A/);assert.match(map.exportSvg(),/A/);assert(map.exportCsv().includes('"back"'));assert.equal(map.getFrame().baseFeatures.length,2);map.zoomBy(4);const layout=map.getFrame().layout;
 unwrap(map.updateOptions({projection:{name:'orthographic',rotation:[0,0,0]}}));assert.equal(map.getFrame().camera.zoom,4);assert.equal(map.getFrame().layout,layout);
 unwrap(map.updateOptions({projection:{name:'orthographic',rotation:[130,20,0]}}));assert.equal(map.getFrame().camera.zoom,1);assert(host.querySelector('[data-feature="back"]'));assert.equal(map.getFrame().baseFeatures.length,2);map.destroy();
});
test('a selected globe region outlines the source boundary when it differs from the clipped fill',()=>{
 const {document}=parseHTML('<div id="map"></div>'),host=document.getElementById('map');
 const cap=[[-180,-89],[90,-89],[0,-89],[-90,-89],[-180,-89]],coast=[[-180,-80],[-90,-80],[0,-70],[90,-80],[-180,-80]];
 const polar=unwrap(prepareMap({type:'Feature',id:'polar',properties:{name:'Polar region'},geometry:{type:'Polygon',coordinates:[cap,coast]}},{source}));
 const map=unwrap(createMap(host,polar,{projection:{name:'orthographic',rotation:[180,-40,0]},selectedId:'polar'}));
 const fill=host.querySelector('[data-feature="polar"][data-region-fill]');
 const boundary=host.querySelector('[data-feature="polar"][data-region-boundary]');
 const outline=host.querySelector('[data-map-selected-outline]');
 assert.notEqual(fill.getAttribute('d'),boundary.getAttribute('d'));
 assert.equal(outline.getAttribute('d'),boundary.getAttribute('d'));
 assert.doesNotMatch(outline.getAttribute('d'),/[AZ]/);
 assert.equal(outline.parentElement,boundary.parentElement);
 map.destroy();
});
test('SSR uses owned registered projections and snapshots keep the model after unregister',()=>{
 const unregister=registerProjection('test-custom',()=>({forward:([x,y])=>[x,-y],inverse:([x,y])=>[x,-y],clip:'none'})),projection=createProjection('test-custom'),{document}=parseHTML('<div id="map"></div>'),map=unwrap(createMap(document.getElementById('map'),data,{projection})),snapshot=map.captureState();unregister();assert.equal(snapshot.options.projection,projection);assert(unwrap(renderMapSvg(data,{projection})).includes('data-feature="back"'));unwrap(map.restoreState(snapshot));assert.equal(map.getFrame().projectionModel,projection);const before=map.getFrame(),invalid=map.updateOptions({projection:'not-registered'});assert.equal(invalid.status,'invalid');assert.equal(map.getFrame(),before);map.destroy();
});
