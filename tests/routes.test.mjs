import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,joinMapData,prepareRouteLayer,preparePointLayer,planMap,withMapCamera,hitTestRoute,lonLatToPixel} from '@neural-maps/core';
import {renderMapSvg,createMap} from '../dist/index.js';
import {parseHTML} from 'linkedom';
const source={title:'Fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Test'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const input={type:'FeatureCollection',features:['a','b'].map((id,i)=>({type:'Feature',id,properties:{name:id,code:100+i,nested:{tags:['original']}},geometry:{type:'Point',coordinates:[i*20,i*20]}}))};
const map=unwrap(prepareMap(input,{source}));
test('source lines split at the dateline without a world-spanning chord and remain unfilled',()=>{
 const layer=unwrap(prepareRouteLayer([{id:'line',coordinates:[[170,20],[-170,20]]}],{id:'lines',type:'line'})),frame=unwrap(planMap(map,{width:800,height:460,routeLayers:[layer]})),route=frame.routeLayers[0].routes[0];assert.equal(route.lines.length,2);assert.equal(route.arrowPath,'');
 const svg=unwrap(renderMapSvg(map,{routeLayers:[layer]})),{document}=parseHTML(svg);assert.equal(document.querySelector('[data-route] path').getAttribute('fill'),'none');assert.equal((route.path.match(/M/g)??[]).length,2);
});
test('weighted curved flows have direction, selectable geometry and camera-correct paths',()=>{
 const layer=unwrap(prepareRouteLayer([{id:'flow',name:'<schematic>',coordinates:[[0,0],[20,20]],value:40}],{id:'flows',type:'flow',valueDomain:[0,100],minWidth:2,maxWidth:12})),frame=unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',routeLayers:[layer]})),route=frame.routeLayers[0].routes[0];assert.equal(route.width,6);assert(route.arrowPath);assert(route.path.includes('Q'));
 const middle=route.lines[0][16];assert.equal(hitTestRoute(frame,middle.x,middle.y)?.id,'flow');assert.equal(hitTestRoute(frame,-1000,-1000),undefined);
 const moved=unwrap(withMapCamera(frame,{zoom:2,panX:10,panY:20})),start=moved.routeLayers[0].routes[0].lines[0][0],expected=lonLatToPixel(moved,[0,0]);assert(Math.hypot(start.x-expected.x,start.y-expected.y)<1e-8);assert.equal(moved.routeLayers[0].routes[0].width,6);
 const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let clicked;const controller=unwrap(createMap(document.getElementById('map'),map,{routeLayers:[layer],onRouteSelect:r=>clicked=r}));document.querySelector('[data-route] path').dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(clicked.id,'flow');assert(!controller.exportSvg().includes('<schematic>'));controller.destroy();
});
