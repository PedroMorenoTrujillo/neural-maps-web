import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,planMap,withMapCamera,preparePointLayer,hitTestPoint,hitTestMap,lonLatToPixel,getMapFeature,createProjection} from '@neural-maps/core';
import {createMap,renderMapSvg} from '../dist/index.js';
import {paintPointCanvas} from '../dist/canvas.js';
const source={title:'Fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Fixture'};
// Explicit world-width exterior: ±170 follows the short seam and cannot contain a Greenwich hole.
const input={type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Land'},geometry:{type:'Polygon',coordinates:[[[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]],[[-3,-3],[-3,3],[3,3],[3,-3],[-3,-3]]]}}]};
const data=prepareMap(input,{source}).value;
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const plan=options=>unwrap(planMap(data,{width:800,height:460,projection:'equirectangular',...options}));
const points=(points,options={})=>unwrap(preparePointLayer(points,{id:'cities',...options}));

test('Web preserves SVG region nodes through zoom, selection and recoloring',()=>{
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data));
 const path=host.querySelector('path[data-feature]'),d=path.getAttribute('d');map.zoomBy(2);assert.equal(host.querySelector('path[data-feature]'),path);assert.equal(path.getAttribute('d'),d);assert.notEqual(host.querySelector('[data-map-camera]').getAttribute('transform'),'matrix(1 0 0 1 0 0)');
 map.select('land');map.updateOptions({data:[{featureId:'land',value:10}]});assert.equal(host.querySelector('path[data-feature]'),path);assert(path.hasAttribute('data-selected'));assert.equal(map.getFrame().features[0].value,10);map.destroy();
});
test('SVG and canvas render the same point positions, sizes, colors and cluster counts',()=>{
 const layer=points([{id:'a',coordinate:[0,0],value:20},{id:'b',coordinate:[10,10],value:100}],{type:'bubble'}),frame=plan({pointLayers:[layer]}),arcs=[],texts=[];
 const context={setTransform(){},clearRect(){},beginPath(){},arc(...args){arcs.push(args);},fill(){},stroke(){},fillText(...args){texts.push(args);}};
 const canvas={getContext(){return context;}};assert(paintPointCanvas(canvas,frame,2));assert.equal(canvas.width,1600);assert.equal(arcs.length,2);for(const [i,p] of frame.pointLayers[0].points.entries())assert.deepEqual(arcs[i].slice(0,3),[p.x,p.y,p.radius]);
 const svg=unwrap(renderMapSvg(data,{pointLayers:[layer]}));assert(svg.includes('data-point="a"'));assert(svg.includes('data-layer="cities"'));assert.equal(paintPointCanvas({getContext:()=>null},frame,1),false);
});
test('point callbacks and original-point CSV work independently from region selection and clustering',()=>{
 const layer=points([{id:'=a',name:'<unsafe>',coordinate:[10,20],value:0},{id:'b',coordinate:[10.01,20.01],value:1}],{cluster:{enabled:true}}),{document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let cluster;
 const host=document.getElementById('map'),map=unwrap(createMap(host,data,{pointLayers:[layer],onClusterSelect:p=>cluster=p}));host.querySelector('[data-point]').dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(cluster.count,2);assert(map.getFrame().camera.zoom>1);assert(map.getFrame().camera.zoom<=map.getFrame().cameraLimits[1]);const csv=map.exportPointsCsv();assert.equal(csv.split('\r\n').length,3);assert(csv.includes("'=a"));assert(csv.includes('<unsafe>'));map.destroy();
});
test('Canvas mount, picking and camera updates keep SVG export and release drawing memory on destroy',()=>{
 const layer=points([{id:'city',coordinate:[10,20]}]),{document,window}=parseHTML('<html><body><div id="map"></div></body></html>');let calls=0,chosen;
 const context={setTransform(){},clearRect(){},beginPath(){},arc(){calls++;},fill(){},stroke(){},fillText(){}};
 window.HTMLCanvasElement.prototype.getContext=()=>context;
 const host=document.getElementById('map'),map=unwrap(createMap(host,data,{pointLayers:[layer],pointRenderer:'canvas',onPointSelect:p=>chosen=p.id})),canvas=host.querySelector('canvas');
 assert(canvas);assert.equal(host.querySelectorAll('[data-point]').length,0);assert.equal(host.querySelector('.nm-map-surface').getAttribute('data-point-renderer'),'canvas');assert(map.exportSvg().includes('data-point="city"'));
 const p=map.getFrame().pointLayers[0].points[0],click=new window.Event('click',{bubbles:true});Object.assign(click,{clientX:p.x,clientY:p.y});host.querySelector('.nm-map-surface').dispatchEvent(click);assert.equal(chosen,'city');
 const before=calls;map.select('land');assert.equal(calls,before,'Selection must not redraw a dense point layer.');map.zoomBy(2);assert(calls>before);map.destroy();assert.equal(canvas.width,0);assert.equal(canvas.height,0);
 delete window.HTMLCanvasElement.prototype.getContext;
});
