import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,prepareTileLayer,createMap,renderMapSvg} from '../dist/index.js';
const source={title:'Synthetic cartogram',url:'https://example.org',license:'Test',version:'1',attribution:'Explicit grid; not geographic boundaries'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const map=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source})),rows=[{id:'<tile>',name:'A < B',x:0,y:0,value:0},{id:'other',x:1,y:0,value:100}];
test('tilemaps render all four shapes from original IDs and export the original grid',()=>{
 for(const shape of ['hexagon','circle','diamond','square']){const layer=unwrap(prepareTileLayer(rows,{id:'cartogram',shape,source})),svg=unwrap(renderMapSvg(map,{tileLayers:[layer],showLabels:true}));assert(svg.includes('data-tile="&lt;tile&gt;"'));assert(svg.includes('A &lt; B'));assert(!svg.includes('data-feature='));
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let selected;const host=document.getElementById('map'),controller=unwrap(createMap(host,map,{tileLayers:[layer],onTileSelect:p=>selected=p})),path=host.querySelector('[data-tile]');path.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(selected.id,'<tile>');assert.equal(selected.value,0);assert.equal(controller.exportTilesCsv().split('\r\n').length,3);controller.zoomBy(2);assert.equal(host.querySelector('[data-tile]'),path);assert.equal(controller.getFrame().camera.zoom,2);controller.destroy();
 }
});
test('Web camera API honors custom limits, reset, controlled proposals and fitting',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),controller=unwrap(createMap(host,map,{zoomLimits:[2,256]}));assert.equal(controller.getFrame().camera.zoom,2);controller.zoomBy(10);assert.equal(controller.getFrame().camera.zoom,20);controller.resetView();assert.equal(controller.getFrame().camera.zoom,2);assert.equal(controller.setView([0,0],200).status,'ok');assert.equal(controller.getFrame().camera.zoom,200);const before=controller.getFrame();assert.equal(controller.setView([0,91]).status,'invalid');assert.equal(controller.getFrame(),before);assert.equal(controller.fitBounds({left:300,right:500,top:100,bottom:300},{maxZoom:250}).status,'ok');controller.destroy();
 let proposal;const controlled=unwrap(createMap(host,map,{camera:{zoom:1,panX:0,panY:0},onCameraChange:p=>proposal=p}));controlled.setView([10,20],2);assert.equal(proposal.zoom,2);assert.equal(controlled.getFrame().camera.zoom,1);controlled.destroy();
});
