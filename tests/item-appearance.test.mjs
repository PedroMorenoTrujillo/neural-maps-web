import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,createMapSelection,planWebMap,prepareFlowLayer,prepareMap,preparePointLayer,prepareTileLayer} from '../dist/index.js';
import {getMapItemNormalStyle} from '../dist/entries/ssr.js';

const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const source={title:'Fixture',url:'local:',license:'Fixture',version:'1',attribution:'Original'};
const square=(id,x)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]]]}});
const data=ok(prepareMap({type:'FeatureCollection',features:[square('a',-5),square('b',35)]},{source}));
const points=ok(preparePointLayer([{id:'city',coordinate:[0,0],className:'emphasis',value:0},{id:'island',coordinate:[40,0],value:5}],{id:'points',radius:8}));
const bubbles=ok(preparePointLayer([{id:'bubble',coordinate:[-2,-2],value:12}],{id:'bubbles',type:'bubble'}));
const flows=ok(prepareFlowLayer([{id:'flow',from:[-4,3],to:[4,3],weight:2}],{id:'flows',body:{shape:'ribbon'}}));

function setup(t,options={}) {
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const map=ok(createMap(document.getElementById('map'),data,{projection:'equirectangular',pointLayers:[points,bubbles],routeLayers:[flows],selectedId:null,selectedArea:null,...options}));
  t.after(()=>map.destroy());
  return {map,root:map.getElement(),window};
}

test('item appearance merges category, semantic class, layer and original item styles, snapshotting caller options',()=>{
  const itemAppearance={kinds:{point:{fill:'#385190',opacity:.9}},classes:{emphasis:{stroke:'#afa32a'}},layers:{points:{style:{strokeWidth:2},items:{city:{fill:'#198c66'}}}}};
  const planned=ok(planWebMap(data,{pointLayers:[points],itemAppearance}));
  assert.deepEqual(getMapItemNormalStyle(planned,'point','points','city','emphasis'),{fill:'#198c66',stroke:'#afa32a',strokeWidth:2,opacity:.9});
  itemAppearance.layers.points.items.city.fill='#aa0000';
  assert.equal(getMapItemNormalStyle(planned,'point','points','city','emphasis').fill,'#198c66');
  let calls=0;
  const unsafe={get fill(){calls++;return '#ffffff';}};
  assert.equal(planWebMap(data,{itemAppearance:{kinds:{point:unsafe}}}).diagnostic.code,'INVALID_MAP_ITEM_APPEARANCE');
  assert.equal(calls,0);
});

test('real live glyphs and ribbon bodies reflect focus/selection while geometry and original measurements remain stable',t=>{
  const stateStyles={hover:{fill:'#c81824',radiusScale:1.25},selected:{fill:'#238116',stroke:'#110044',strokeWidth:2},inactive:{opacity:.2}};
  const {map,root,window}=setup(t,{itemAppearance:{inactiveOpacity:.4,kinds:{point:{states:stateStyles},bubble:{states:stateStyles},route:{states:stateStyles}}}});
  const focus=node=>node.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  const city=root.querySelector('[data-point="city"]'),bubble=root.querySelector('[data-point="bubble"]'),route=root.querySelector('[data-route="flow"]');
  assert.equal(city.getAttribute('data-map-item-paint'),'point');
  assert.equal(bubble.getAttribute('data-map-item-paint'),'bubble');
  assert(route.querySelector('[data-flow-fill][data-map-item-fill]'));
  assert(route.querySelector('[data-flow-stroke][data-map-item-stroke]'));
  const column=map.exportPointsCsv(),frame=map.getFrame(),path=route.querySelector('[data-flow-fill]').getAttribute('d');
  focus(bubble);
  assert.equal(bubble.getAttribute('data-map-item-state'),'hover');
  assert(root.hasAttribute('data-map-item-inactive'));
  assert.equal(parseHTML(map.exportSvg()).document.querySelector('[data-map-item-state="hover"]'),null);
  const selection=ok(createMapSelection(map,{mode:'multiple',selected:[{kind:'point',layerId:'points',id:'city'},{kind:'route',layerId:'flows',id:'flow'}]}));
  assert.equal(city.getAttribute('data-map-item-state'),'selected');
  assert.equal(route.getAttribute('data-map-item-state'),'selected');
  assert.equal(route.querySelector('[data-flow-fill]').getAttribute('d'),path);
  assert.equal(map.getFrame(),frame);
  assert.equal(map.exportPointsCsv(),column);
  const snapshot=parseHTML(map.exportSvg()).document;
  assert(snapshot.querySelector('[data-neural-map][data-map-item-inactive]'));
  assert.equal(snapshot.querySelector('[data-point="city"]').getAttribute('data-map-item-state'),'selected');
  assert.equal(snapshot.querySelector('[data-point="bubble"]').getAttribute('data-map-item-state'),null);
  assert.equal(snapshot.querySelector('[data-route="flow"] [data-flow-fill]').getAttribute('d'),path);
  selection.destroy();
  assert.equal(city.getAttribute('data-map-item-state'),null);
  ok(map.updateOptions({itemAppearance:undefined}));
  assert.equal(root.hasAttribute('data-map-item-inactive'),false);
  assert.equal(root.querySelector('[data-map-item-paint]'),null);
});

test('inset states use the owning view and respect tracking and current user selection policies',t=>{
  const {map,root,window}=setup(t,{insets:[{id:'islands',featureIds:['b'],viewport:{x:55,y:55,width:40,height:40}}],itemAppearance:{inactiveOpacity:.5,kinds:{point:{states:{hover:{fill:'#c81824'}}}}}});
  const inset=()=>root.querySelector('[data-map-inset="islands"] [data-point="island"]');
  const focus=()=>inset().dispatchEvent(new window.Event('focusin',{bubbles:true}));
  assert(inset());
  focus();
  assert.equal(inset().getAttribute('data-map-item-state'),'hover');
  ok(map.updateOptions({interaction:{layers:{points:{tracking:false}}}}));
  assert(inset().hasAttribute('data-map-item-passive'));
  focus();
  assert.equal(inset().getAttribute('data-map-item-state'),null);
  assert.equal(root.hasAttribute('data-map-item-inactive'),false);
});

test('scope-supplied classes style native markers, tile cells and generated cluster counts',t=>{
  const clusters=ok(preparePointLayer([{id:'first',coordinate:[.2,0]},{id:'second',coordinate:[.4,0]}],{id:'group',cluster:{enabled:true,cellSize:128}}));
  const tiles=ok(prepareTileLayer([{id:'tile',x:0,y:0,value:0}],{id:'tiles',source}));
  const {map,root,window}=setup(t,{tileLayers:[tiles],pointLayers:[clusters],markers:[{id:'marker',name:'Original marker',coordinate:[0,-2],value:0}],itemAppearance:{
    classes:{attention:{states:{selected:{fill:'#880077'}}}},
    markerClasses:{marker:'attention'},
    kinds:{cluster:{states:{hover:{fill:'#008855',labelColor:'#333333'}}}},
    layers:{tiles:{classNames:{tile:'attention'}}},
  }});
  const marker=root.querySelector('[data-marker="marker"]'),tile=root.querySelector('[data-tile="tile"]'),cluster=root.querySelector('[data-map-item-paint="cluster"]');
  for(const node of [marker,tile])assert(node.classList.contains('nm-style-attention'));
  assert(cluster.querySelector('[data-map-cluster-count][data-map-item-label]'));
  cluster.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  assert.equal(cluster.getAttribute('data-map-item-state'),'hover');
  assert.deepEqual([...map.getFrame().pointLayers[0].points[0].memberIds],['first','second']);
  const selection=ok(createMapSelection(map,{mode:'multiple',selected:[{kind:'marker',id:'marker'},{kind:'tile',layerId:'tiles',id:'tile'}]}));
  for(const node of [marker,tile])assert.equal(node.getAttribute('data-map-item-state'),'selected');
  selection.destroy();
});
