import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePointLayer,sourceCoordinateToPixel} from '../dist/index.js';
import {placeTooltip,tooltipGeometry} from '../dist/tooltip-placement.js';

const bounds={left:8,top:8,right:312,bottom:192};
const size={width:80,height:40};
const source={title:'Test map',url:'local:',license:'Test',version:'1',attribution:'Test map'};
function ok(result){
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
}
function box(left,top,width,height){
  return {left,top,width,height};
}

test('preferred sides flip at the corresponding edge without covering the anchor',()=>{
  assert.deepEqual(placeTooltip({x:15,y:12},size,bounds,12,'top'),{point:{x:8,y:24},side:'bottom'});
  assert.deepEqual(placeTooltip({x:307,y:105},size,bounds,12,'right'),{point:{x:215,y:85},side:'left'});
  assert.deepEqual(placeTooltip({x:140,y:180},size,bounds,12,'bottom'),{point:{x:100,y:128},side:'top'});
  assert.deepEqual(placeTooltip({x:10,y:120},size,bounds,12,'left'),{point:{x:22,y:100},side:'right'});
  assert.deepEqual(placeTooltip({x:307,y:15},size,bounds,12,'auto'),{point:{x:215,y:27},side:'bottom'});
});

test('placement uses the visible intersection of a transformed map and the visual viewport',()=>{
  const viewport={
    getBoundingClientRect:()=>box(-5,-10,160,100),
    clientWidth:320,
    clientHeight:200,
    offsetWidth:320,
    offsetHeight:200,
    ownerDocument:{defaultView:{visualViewport:{offsetLeft:5,offsetTop:5,width:140,height:100}}},
  };
  const geometry=tooltipGeometry(viewport,box(-5,-10,160,100),{width:800,height:500});
  assert.deepEqual(geometry.bounds,{left:28,top:38,right:292,bottom:192});
  assert.deepEqual(geometry.projected({x:400,y:250}),{x:160,y:100});
  assert.deepEqual(geometry.local(75,40),{x:160,y:100});
  assert.equal(tooltipGeometry({...viewport,getBoundingClientRect:()=>box(200,0,160,100)},box(200,0,160,100),{width:800,height:500}),undefined);
});

test('an anchored outside tooltip follows scroll without reformatting and releases its portal out of view or on destroy',()=>{
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  Object.defineProperties(window,{innerWidth:{value:640,configurable:true},innerHeight:{value:480,configurable:true}});
  const geography=ok(prepareMap({type:'Feature',id:'region',geometry:{
    type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]],
  }},{source}));
  const points=ok(preparePointLayer([{id:'point',coordinate:[1,1],value:0}],{id:'points'}));
  let formats=0;
  const map=ok(createMap(document.getElementById('map'),geography,{
    pointLayers:[points],tooltip:{position:'point',placement:'top',outside:true,formatter:()=>{formats++;return 'Point';}},
  }));
  const viewport=map.getElement().firstElementChild;
  const drawing=viewport.querySelector('svg[data-neural-map]'),point=viewport.querySelector('[data-point="point"]');
  const tooltip=viewport.querySelector('[role="tooltip"]');
  let top=110;
  viewport.getBoundingClientRect=drawing.getBoundingClientRect=()=>({...box(180,top,150,100),right:330,bottom:top+100});
  tooltip.getBoundingClientRect=()=>box(0,0,180,40);
  try{
    point.dispatchEvent(new window.Event('focusin',{bubbles:true}));
    assert.equal(tooltip.parentElement,document.body);
    assert.equal(tooltip.style.position,'fixed');
    assert.ok(Number.parseFloat(tooltip.style.left)>=8);
    assert.ok(Number.parseFloat(tooltip.style.left)+180<=632);
    const before=Number.parseFloat(tooltip.style.top);
    top-=20;
    window.dispatchEvent(new window.Event('scroll'));
    assert.equal(tooltip.parentElement,document.body);
    assert.equal(Number.parseFloat(tooltip.style.top),before-20);
    assert.equal(formats,1);
    top=-150;
    window.dispatchEvent(new window.Event('scroll'));
    assert.equal(tooltip.parentElement,viewport);
    top=110;
    point.dispatchEvent(new window.Event('focusin',{bubbles:true}));
    assert.equal(tooltip.parentElement,document.body);
  }finally{
    map.destroy();
    delete window.innerWidth;
    delete window.innerHeight;
  }
  assert.equal(document.querySelector('[role="tooltip"]'),null);
});

test('point tooltips convert inset anchors and measured size into responsive CSS pixels',()=>{
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const host=document.getElementById('map');
  const coordinates=[[30,-5],[40,-5],[40,5],[30,5],[30,-5]];
  const geography=ok(prepareMap({type:'Feature',id:'island',properties:{name:'Island'},geometry:{type:'Polygon',coordinates:[coordinates]}},{source}));
  const points=ok(preparePointLayer([{id:'port',name:'Port',coordinate:[35,0],value:0}],{id:'ports'}));
  const seen=[];
  const map=ok(createMap(host,geography,{
    projection:'equirectangular',
    insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:55,width:40,height:40}}],
    pointLayers:[points],
    tooltip:{position:'point',placement:'top',positioner:context=>{seen.push(context);return {x:10000,y:-10000};}},
  }));
  const viewport=map.getElement().firstElementChild;
  const drawing=viewport.querySelector('.nm-map-surface');
  const rootSvg=drawing.querySelector('svg');
  const point=drawing.querySelector('[data-point="port"]');
  const tooltip=viewport.querySelector('[role="tooltip"]');
  let width=320,height=200;
  Object.defineProperties(viewport,{clientWidth:{get:()=>width},clientHeight:{get:()=>height}});
  viewport.getBoundingClientRect=()=>box(10,20,width/2,height/2);
  rootSvg.getBoundingClientRect=()=>box(10,20,width/2,height/2);
  tooltip.getBoundingClientRect=()=>box(0,0,40,20);
  const frame=map.getFrame();
  const pointPixel=sourceCoordinateToPixel(frame,[35,0],'islands');
  const show=()=>point.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  show();
  assert.equal(seen.length,1);
  assert.equal(seen[0].mode,'point');
  assert.deepEqual(seen[0].size,size);
  assert(Object.isFrozen(seen[0].anchor));
  assert(Math.abs(seen[0].anchor.x-pointPixel.x*width/frame.width)<1e-9);
  assert(Math.abs(seen[0].anchor.y-pointPixel.y*height/frame.height)<1e-9);
  assert.equal(tooltip.style.left,'232px');
  assert.equal(tooltip.style.top,'8px');
  assert.equal(point.getAttribute('aria-describedby'),tooltip.id);
  assert.equal(tooltip.style.overflowWrap,'anywhere');

  width=280;height=170;
  show();
  assert.equal(seen.length,2);
  assert(Math.abs(seen[1].anchor.x-pointPixel.x*width/frame.width)<1e-9);
  assert(Math.abs(seen[1].anchor.y-pointPixel.y*height/frame.height)<1e-9);
  assert.equal(tooltip.style.left,'192px');
  map.destroy();
});

test('positioner failures and reentrant dismissal leave no visible tooltip or ARIA owner',()=>{
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const host=document.getElementById('map');
  const geography=ok(prepareMap({type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[[[30,-5],[40,-5],[40,5],[30,5],[30,-5]]]}},{source}));
  const errors=[];
  const map=ok(createMap(host,geography,{tooltip:{positioner:()=>({x:NaN,y:15}),onError:diagnostic=>errors.push(diagnostic.code)}}));
  const show=()=>host.querySelector('[data-feature="island"]').dispatchEvent(new window.Event('focusin',{bubbles:true}));
  const tooltip=host.querySelector('[role="tooltip"]');
  show();
  assert.deepEqual(errors,['INVALID_TOOLTIP_POSITION']);
  assert.equal(tooltip.style.display,'none');
  assert.equal(tooltip.hasAttribute('data-tooltip-placement'),false);
  assert.equal(host.querySelector('[data-feature="island"]').hasAttribute('aria-describedby'),false);
  assert.equal(map.updateOptions({tooltip:{placement:'outside'}}).status,'invalid');
  ok(map.updateOptions({tooltip:{positioner:()=>{map.hideTooltip();return {x:10,y:20};}}}));
  show();
  assert.equal(tooltip.style.display,'none');
  assert.equal(host.querySelector('[data-feature="island"]').hasAttribute('aria-describedby'),false);
  map.destroy();
});
