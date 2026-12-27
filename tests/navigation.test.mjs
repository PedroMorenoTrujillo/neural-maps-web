import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePointLayer,resolveMapNavigation} from '../dist/index.js';
const source={title:'Fixture',url:'local:',version:'1',license:'MIT',attribution:'Fixture'};
const data=prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'region',properties:{name:'Region'},geometry:{type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}}]},{source}).value;
function mounted(navigation){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');const map=createMap(document.getElementById('map'),data,{navigation,wheel:'always'});assert.equal(map.status,'ok');return {document,window,map:map.value};}
function dispatch(window,node,type,properties){const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,properties);node.dispatchEvent(event);return event;}
test('buttons use configured zoom factor and accessible labels, retain live configuration',()=>{
 const {map,document,window}=mounted({position:'top-left',zoomFactor:2,buttonSize:48,buttons:['zoomIn','reset'],labels:{zoomIn:'Ampliar dos veces'}});
 const buttons=[...document.querySelectorAll('.nm-map button')];assert.equal(buttons[0].getAttribute('aria-label'),'Ampliar dos veces');assert.equal(buttons[0].style.width,'48px');assert.equal(buttons[2].hidden,true);assert.equal(buttons[0].parentNode.style.top,'14px');buttons[0].dispatchEvent(new window.Event('click'));assert.equal(map.getFrame().camera.zoom,2);buttons[1].dispatchEvent(new window.Event('click'));assert.equal(map.getFrame().camera.zoom,1);
 map.updateOptions({navigation:{zoomFactor:3,buttons:[]}});assert.equal(buttons[0].parentNode.hidden,true);map.destroy();
});
test('wheel sensitivity normalizes delta modes and preserves zoom anchor',()=>{
 const {map,document,window}=mounted({wheelSensitivity:.01}),surface=document.querySelector('.nm-map-surface');
 dispatch(window,surface,'wheel',{deltaY:-10,deltaMode:0,clientX:400,clientY:230});const zoom=map.getFrame().camera.zoom;assert(Math.abs(zoom-Math.exp(.1))<1e-10);map.resetView();dispatch(window,surface,'wheel',{deltaY:-.625,deltaMode:1,clientX:400,clientY:230});assert(Math.abs(map.getFrame().camera.zoom-zoom)<1e-10);map.destroy();
});
test('keyboard pans explicitly while regular arrows preserve region navigation',()=>{
 const {map,document,window}=mounted({panStep:25}),surface=document.querySelector('.nm-map-surface');dispatch(window,surface,'keydown',{key:'ArrowLeft',shiftKey:true});assert.equal(map.getFrame().camera.panX,25);assert.equal(map.captureState().selectedId,null);dispatch(window,surface,'keydown',{key:'ArrowRight',shiftKey:false});assert.equal(map.captureState().selectedId,'region');assert.equal(map.getFrame().camera.panX,25);map.destroy();
});
test('double click can be disabled without changing selection or camera',()=>{
 const {map,document,window}=mounted({doubleClick:false}),region=document.querySelector('[data-feature]');const before=map.getFrame();dispatch(window,region,'dblclick',{clientX:400,clientY:230});assert(map.getFrame()===before);assert.equal(map.captureState().selectedId,null);map.updateOptions({navigation:{doubleClick:'zoom',zoomFactor:1.75}});dispatch(window,document.querySelector('[data-feature]'),'dblclick',{clientX:400,clientY:230});assert.equal(map.getFrame().camera.zoom,1.75);assert.equal(map.captureState().selectedId,null);map.destroy();
});
test('a zoom double click activates the region only once',()=>{
 const {map,document,window}=mounted({doubleClick:'zoom',transitionDuration:0});
 try{
   const selections=[];
   map.subscribe(event=>{if(event.type==='selection')selections.push(event.item?.id);});
   const pointer={clientX:400,clientY:230,pointerType:'mouse'};
   dispatch(window,document.querySelector('[data-feature]'),'click',{...pointer,detail:1});
   dispatch(window,document.querySelector('[data-feature]'),'click',{...pointer,detail:2});
   dispatch(window,document.querySelector('[data-feature]'),'dblclick',{...pointer,detail:2});
   assert.deepEqual(selections,['region']);
   assert.equal(map.getFrame().camera.zoom,1.5);
 }finally{map.destroy();}
});

test('cluster activation fits its members up to the configured zoom multiplier',()=>{
  const layer=preparePointLayer([
    {id:'a',coordinate:[4,4]},{id:'b',coordinate:[4.01,4.01]},{id:'c',coordinate:[4.02,4.02]}
  ],{id:'observations',source,cluster:{enabled:true,cellSize:64,minPoints:2}});
  assert.equal(layer.status,'ok');
  const {map,document,window}=mounted({maxClusterZoomFactor:2.5});
  try{
    assert.equal(map.updateOptions({pointLayers:[layer.value]}).status,'ok');
    const cluster=document.querySelector('[data-point^="cluster:"]');
    assert.ok(cluster);
    dispatch(window,cluster,'keydown',{key:'Enter'});
    assert.equal(map.getFrame().camera.zoom,2.5);
    const previous=map.getFrame();
    assert.equal(map.updateOptions({navigation:{maxClusterZoomFactor:0.5}}).status,'invalid');
    assert.equal(map.getFrame(),previous);
  }finally{
    map.destroy();
  }
});
test('invalid navigation options reject transactionally and copy mutable configuration',()=>{
 const options={buttons:['zoomIn'],labels:{zoomIn:'Zoom'}};const resolved=resolveMapNavigation(options);assert.equal(resolved.status,'ok');options.buttons.push('reset');options.labels.zoomIn='Changed';assert.deepEqual(resolved.value.buttons,['zoomIn']);assert.equal(resolved.value.labels.zoomIn,'Zoom');assert(Object.isFrozen(resolved.value.labels));
 const {map}=mounted();for(const navigation of [{zoomFactor:1},{position:'middle'},{buttons:['reset','reset']},{labels:{reset:'<valid text>'.repeat(30)}},{wheelSensitivity:Infinity}]){const frame=map.getFrame();assert.equal(map.updateOptions({navigation}).status,'invalid');assert(map.getFrame()===frame);}map.destroy();
});

test('navigation lays out the same configurable buttons in caller order and clamps offsets to its view',()=>{
 const {map,document,window}=mounted({position:'top-left',buttons:['reset','zoomIn'],offsetX:19,offsetY:21,layout:'vertical',style:{background:'#112233',color:'#ffffff',borderRadius:4}});
 const controls=document.querySelector('.nm-map-controls'),[reset,plus,minus]=controls.querySelectorAll('button');
 assert.equal(controls.style.flexDirection,'column');
 assert.equal(controls.style.left,'19px');
 assert.equal(controls.style.top,'21px');
 assert.equal(reset.dataset.navigationAction,'reset');
 assert.equal(reset.style.background,'#112233');
 assert.equal(reset.style.borderRadius,'4px');
 assert.equal(minus.hidden,true);
 plus.dispatchEvent(new window.Event('click'));
 assert.equal(map.getFrame().camera.zoom,1.5);
 reset.dispatchEvent(new window.Event('click'));
 assert.equal(map.getFrame().camera.zoom,1);
 const before=map.getFrame();
 let reads=0;
 const result=map.updateOptions({navigation:{get style(){reads++;return {};}}});
 assert.equal(result.status,'invalid');
 assert.equal(reads,0);
 assert.equal(map.getFrame(),before);
 map.updateOptions({showControls:false,navigation:{style:{}}});
 assert.equal(controls.style.display,'none');
 assert(controls.contains(reset));
 assert.equal(reset.style.borderRadius,'7px');
 map.destroy();
});
