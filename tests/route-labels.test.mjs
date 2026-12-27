import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,getMapLabels,planWebMap,prepareMap,prepareRouteLayer,renderMapSvg} from '../dist/index.js';
import {routeLabelGuide} from '../dist/route-label.js';

function ok(result){
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
}
const source={title:'Route example',url:'local:',license:'Test',version:'1',attribution:'Test'};
const geography=ok(prepareMap({type:'Feature',id:'area',properties:{},geometry:{type:'Polygon',coordinates:[[[-10,-12],[45,-12],[45,12],[-10,12],[-10,-12]]]}},{source}));
const coordinates=[[39,-4],[20,5],[0,-3]];
const route=ok(prepareRouteLayer([{id:'leg',name:'Westbound <service>',coordinates,value:0}],{id:'links'}));
const curved=ok(prepareRouteLayer([{id:'curve',name:'Flow',coordinates:[coordinates[0],coordinates[2]],value:10}],{id:'curves',type:'flow',curvature:.5}));
const labelRule={kinds:{region:false,route:{enabled:true,routePath:true}},allowOverlap:true};
const settings={width:800,height:480,projection:'equirectangular',routeLayers:[route,curved],labels:labelRule};

test('visible guides clip into a continuous fragment and pick a readable direction',()=>{
  const stub={curves:[],lines:[[{x:80,y:10},{x:20,y:10},{x:-40,y:10}],[{x:3,y:4},{x:5,y:4}]]};
  const right=routeLabelGuide(stub,60,40,50,true);
  assert.deepEqual(right.points,[{x:0,y:10},{x:20,y:10},{x:60,y:10}]);
  assert.deepEqual(right.anchor,{x:30,y:10});assert.equal(right.angle,0);assert.equal(right.availableWidth,60);
  const left=routeLabelGuide(stub,60,40,25,false);
  assert.deepEqual(left.anchor,{x:45,y:10});assert.equal(left.startOffset,25);assert.equal(left.availableWidth,30);
});

test('lines and curves produce safe shared SVG text paths with source IDs and values',()=>{
  const frame=ok(planWebMap(geography,settings)),scene=ok(getMapLabels(frame));
  assert.equal(scene.labels.length,2);
  const west=scene.labels.find(label=>label.context.id==='leg');
  assert.equal(west.context.sourceValue,0);assert.equal(west.text,'Westbound <service>');
  assert(west.routePath.path.startsWith('M'));assert.equal(west.routePath.startOffset,50);
  assert(scene.labels.find(label=>label.context.id==='curve').routePath.path.split('L').length>10);
  const svg=ok(renderMapSvg(geography,settings));
  const tree=parseHTML(svg).document;
  for(const path of tree.querySelectorAll('textPath')){
    assert.equal(path.getAttribute('startOffset'),'50%');
    const guide=tree.querySelector(path.getAttribute('href'));
    assert(guide?.hasAttribute('data-map-label-guide'));
  }
  assert.equal(tree.querySelectorAll('[data-map-route-label]').length,2);
  assert.equal(tree.querySelector('service'),null);assert(svg.includes('Westbound &lt;service&gt;'));
  assert.deepEqual(route.routes[0].coordinates,coordinates);
});

test('multiple map instances and camera updates keep guide references scoped to each view',()=>{
  const {document}=parseHTML('<html><body><div id="one"></div><div id="two"></div></body></html>');
  const first=ok(createMap(document.getElementById('one'),geography,settings));
  const second=ok(createMap(document.getElementById('two'),geography,settings));
  const guide=map=>map.getElement().querySelector('[data-map-label-guide]');
  const firstId=guide(first).id,secondId=guide(second).id;
  assert.notEqual(firstId,secondId);
  ok(first.setCamera({zoom:1.15,panX:4,panY:8}));
  const path=first.getElement().querySelector('textPath');
  assert.equal(first.getElement().querySelector(path.getAttribute('href')).id,firstId);
  assert.equal(guide(second).id,secondId);

  const current=first.getFrame();
  assert.equal(first.updateOptions({labels:{kinds:{route:{routePath:{startOffset:101}}}}}).status,'invalid');
  assert.equal(first.getFrame(),current);
  first.destroy();second.destroy();
});

test('multiline route text retains the regular placement and content',()=>{
  const options={...settings,labels:{...labelRule,formatter:context=>context.name+'\nAdditional line'}};
  const frame=ok(planWebMap(geography,options)),scene=ok(getMapLabels(frame));
  assert(scene.labels.every(label=>label.routePath===undefined&&label.lines.length===2));
});
