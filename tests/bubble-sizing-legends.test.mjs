import {hitTestPoint,sourceCoordinateToPixel} from '@neural-maps/core';
import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,planWebMap,createMap,getBubbleLegends,renderMapSvg} from '../dist/index.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const source={title:'Original sizing fixture',url:'local:',license:'Test',version:'1',attribution:'Original'};
const data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'mainland',properties:{name:'Original mainland'},geometry:{type:'Polygon',coordinates:[[[-10,-5],[10,-5],[10,5],[-10,5],[-10,-5]]]}},{type:'Feature',id:'island',properties:{name:'Original island'},geometry:{type:'Polygon',coordinates:[[[30,-5],[40,-5],[40,5],[30,5],[30,-5]]]}}]},{source}));
const rows=[{id:'lower-main',coordinate:[-2,0],value:15},{id:'upper-main',coordinate:[0,0],value:100},{id:'lower-island',coordinate:[33,0],value:15},{id:'upper-island',coordinate:[35,0],value:100}];
test('relative bubble size legends use each owning viewport and preserve original threshold values',()=>{
 for(const sizeBy of ['area','radius'])for(const [width,height] of [[800,400],[400,800]]){
  const layer=ok(preparePointLayer(rows,{id:'values',type:'bubble',minRadius:'1%',maxRadius:'5%',sizeThreshold:50,sizeByAbsoluteValue:true,negativePolicy:'absolute',negativeColor:'#cc2222',sizeBy}));
  const options={width,height,pointLayers:[layer],showLegend:true,bubbleLegend:{tickValues:[15,100]},insets:[{id:'island-view',featureIds:['island'],viewport:{x:60,y:55,width:35,height:35}}]},frame=ok(planWebMap(data,options)),scene=ok(getBubbleLegends(frame,options));
  assert.equal(scene.panels.length,2);
  for(const panel of scene.panels){const view=panel.context.viewId==='main'?frame:frame.insets.find(v=>v.id===panel.context.viewId).frame,planned=view.pointLayers[0];assert.equal(panel.description.sizeThreshold,50);assert.equal(panel.description.sizeByAbsoluteValue,true);assert(panel.texts.some(t=>t.text.includes('distancia al umbral 50')));assert(!panel.texts.some(t=>t.text.includes('valores negativos')));assert.deepEqual(panel.description.valueDomain,[15,100]);
   for(const glyph of panel.glyphs){const point=planned.points.find(p=>p.value===glyph.value);assert(point);assert.equal(glyph.radius,point.radius*panel.displayScale);assert.equal(glyph.color,point.color);}
   const maximum=panel.glyphs.find(g=>g.value===100);assert(Math.abs(maximum.radius-Math.min(view.width,view.height)*.05*panel.displayScale)<1e-8);
  }
  assert.equal(layer.minRadius,'1%');assert.equal(layer.maxRadius,'5%');assert.deepEqual(layer.points.map(p=>p.value),[15,100,15,100]);assert.equal(frame.baseFeatures.length,2);assert(ok(renderMapSvg(data,options)).includes('data-map-bubble-legends'));
 }
});
test('percentage resolution failure on resize retains the accepted map, legend and original values atomically',()=>{
 const layer=ok(preparePointLayer(rows,{id:'values',type:'bubble',minRadius:4,maxRadius:'1%'})),{document}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host'),map=ok(createMap(host,data,{width:800,height:800,pointLayers:[layer],showLegend:true}));
 const frame=map.getFrame(),coast=host.querySelector('[data-feature]'),exported=map.exportSvg(),snapshot=map.captureState();
 const failed=map.updateOptions({width:100,height:100});assert.equal(failed.status,'invalid');assert.equal(map.getFrame(),frame);assert.equal(host.querySelector('[data-feature]'),coast);assert.equal(map.exportSvg().replace(/nm-map-\d+/g,'nm-map-instance'),exported.replace(/nm-map-\d+/g,'nm-map-instance'));assert.equal(map.captureState().options,snapshot.options);assert.equal(layer.points.length,4);map.destroy();
});
test('below-threshold hiding removes glyphs and picking but keeps original measurements and global legend source',()=>{
 const layer=ok(preparePointLayer(rows,{id:'values',type:'bubble',minRadius:'1%',maxRadius:'5%',sizeThreshold:50,negativePolicy:'hide'})),options={pointLayers:[layer],showLegend:true},frame=ok(planWebMap(data,options)),scene=ok(getBubbleLegends(frame,options));
 assert.equal(frame.pointLayers[0].points.filter(p=>p.radius>0).length,2);assert(frame.pointLayers[0].points.filter(p=>p.radius>0).every(p=>p.value===100));const hidden=sourceCoordinateToPixel(frame,[-2,0]);assert.equal(hitTestPoint(frame,hidden.x,hidden.y,0,'values'),undefined);const svg=ok(renderMapSvg(data,options));assert.equal([...svg.matchAll(/data-point=/g)].length,2);assert.equal(scene.panels[0].description.sourceCount,4);assert.equal(scene.panels[0].description.representedCount,2);assert(scene.panels[0].texts.some(t=>t.text.includes('Valores ocultos bajo el umbral')));assert.deepEqual(scene.panels[0].description.valueDomain,[15,100]);assert.deepEqual(layer.points.map(p=>p.id),rows.map(p=>p.id));assert.deepEqual(layer.points.map(p=>p.value),rows.map(p=>p.value));
});

test('signed sizing legend distinguishes a signed distance from an absolute magnitude',()=>{const layer=ok(preparePointLayer(rows,{id:'values',type:'bubble',sizeThreshold:50,sizeByAbsoluteValue:false,negativePolicy:'absolute'})),options={pointLayers:[layer],showLegend:true},scene=ok(getBubbleLegends(ok(planWebMap(data,options)),options));assert(scene.panels[0].texts.map(t=>t.text).join('').includes('distancia con signo al umbral 50'));});
