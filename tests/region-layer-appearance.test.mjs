import {prepareGeoHeatmapLayer} from '@neural-maps/core';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,prepareAreaLayer,createMap,renderMapSvg,resolveMapAppearance,resolveRegionStyle} from '../dist/index.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const ring=x=>[[x,-4],[x+8,-4],[x+8,4],[x,4],[x,-4]],source={title:'Owned identity fixture',url:'https://example.org/original',license:'Fixture',version:'1',attribution:'Original coordinates'};
const mapData=ok(prepareMap({type:'FeatureCollection',features:['a','b'].map((id,i)=>({type:'Feature',id,properties:{name:'Original '+id},geometry:{type:'Polygon',coordinates:[ring(i*30)]}}))},{source}));
const values=[{featureId:'a',value:0},{featureId:'b',value:null}],areas=['left','right'].map(id=>ok(prepareAreaLayer(mapData,{id,data:values,style:{stroke:'#123456',strokeWidth:2}})));
const appearance={regions:{opacity:.9,states:{inactive:{opacity:.2}}},regionStyles:{a:{stroke:'#111111',states:{selected:{strokeWidth:3}}}},source:{regionStyles:{a:{fill:'#224466',states:{selected:{stroke:'#223344'}}}}},areaLayers:{left:{regions:{fill:'#aa0000',states:{hover:{stroke:'#ff0000'}}},regionStyles:{a:{opacity:0,states:{selected:{stroke:'#ff00ff'}}}}},right:{regions:{fill:'#0000aa',states:{inactive:{opacity:.4}}},regionStyles:{a:{stroke:'#00ffff'}}}}};
function setup(extra={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');const host=document.getElementById('map'),map=ok(createMap(host,mapData,{projection:'equirectangular',data:values,areaLayers:areas,appearance,...extra}));return {host,map,document,window};}
const area=(host,layer,id='a')=>host.querySelector('[data-area-layer="'+layer+'"] [data-area="'+id+'"]');
function pointer(window,target,type,pixel){const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{clientX:pixel?.x??0,clientY:pixel?.y??0,pointerType:'mouse'});target.dispatchEvent(event);}

test('layer lookup keeps source and two same-ID area encodings and all state precedence independent',()=>{
 const resolved=ok(resolveMapAppearance({appearance})),feature={id:'a',color:'#888888'};
 const forLayer=(id,state='normal')=>resolveRegionStyle(feature,resolved,state,'area',undefined,id);
 assert.equal(forLayer(undefined).fill,'#224466');assert.equal(forLayer('left').fill,'#aa0000');assert.equal(forLayer('right').fill,'#0000aa');assert.equal(forLayer('left').opacity,0);assert.equal(forLayer('right').opacity,.9);
 assert.equal(forLayer('left','selected').stroke,'#ff00ff');assert.equal(forLayer('right','selected').stroke,resolved.selectionColor);assert.equal(forLayer(undefined,'selected').stroke,'#223344');assert.equal(forLayer('left','selected').strokeWidth,3);assert.equal(forLayer('right','inactive').opacity,.4);assert.equal(forLayer('left','hover').stroke,'#ff0000');assert.equal(forLayer('missing').fill,feature.color);
 assert(resolved.hasHoverStates);assert(resolved.hasInactiveStates);assert.equal(feature.color,'#888888');
});
test('scoped styles are copied immutably with null-prototype ID maps and bounded shared budgets',()=>{
 const input={source:{regions:{dash:[2,1]}},areaLayers:{left:{regionStyles:{a:{states:{hover:{opacity:.5}}}}}}},resolved=ok(resolveMapAppearance({appearance:input}));
 assert(Object.isFrozen(resolved.areaLayers.left.regionStyles.a.states.hover));assert.equal(Object.getPrototypeOf(resolved.areaLayers),null);assert(!Object.isFrozen(input.source.regions.dash));input.source.regions.dash[0]=9;assert.deepEqual(resolved.source.regions.dash,[2,1]);
 const ids=Object.create(null);ids.__proto__={regions:{fill:'#123456'}};const special=ok(resolveMapAppearance({appearance:{areaLayers:ids}}));assert.equal(Object.getPrototypeOf(special.areaLayers),null);
});
test('live/export/inset selection and removal preserve original geometry and measurements',()=>{
 const {host,map}=setup({insets:[{id:'island',featureIds:['b'],viewport:{x:55,y:55,width:40,height:40}}]}),sourceNode=host.querySelector('[data-feature="a"]'),left=area(host,'left'),right=area(host,'right'),path=sourceNode.getAttribute('d'),csv=map.exportCsv();
 assert.equal(sourceNode.getAttribute('fill'),'#224466');assert.equal(left.getAttribute('fill'),'#aa0000');assert.equal(right.getAttribute('fill'),'#0000aa');assert.equal(left.getAttribute('opacity'),'0');
 map.selectArea('left','a');assert.equal(left.getAttribute('stroke'),'#ff00ff');assert.equal(right.getAttribute('stroke'),'#00ffff');assert.equal(sourceNode.getAttribute('stroke'),'#111111');
 map.select('a');assert.equal(sourceNode.getAttribute('stroke'),'#223344');
 const {document}=parseHTML(map.exportSvg());assert.equal(area(document,'left').getAttribute('fill'),'#aa0000');assert.equal(area(document,'right').getAttribute('fill'),'#0000aa');const inset=document.querySelector('[data-map-inset="island"]');assert.equal(area(inset,'left','b').getAttribute('fill'),'#aa0000');assert.equal(area(inset,'right','b').getAttribute('fill'),'#0000aa');
 ok(map.updateOptions({appearance:{regionStyles:appearance.regionStyles}}));assert(host.querySelector('[data-feature="a"]')===sourceNode);assert.equal(sourceNode.getAttribute('d'),path);assert.equal(area(host,'left').getAttribute('opacity'),'1');assert.notEqual(area(host,'left').getAttribute('fill'),'#aa0000');assert.equal(map.exportCsv(),csv);assert(map.getData()===mapData);assert.deepEqual(areas[0].values.map(({featureId,value})=>({featureId,value})),values);map.destroy();
});
test('hover/inactive scopes are selected by domain layer even when IDs and paths coincide',()=>{
 const {host,map,window}=setup(),left=area(host,'left'),right=area(host,'right'),feature=map.getFrame().areaLayers[0].features.find(f=>f.id==='a'),pixel=map.getFrame().baseFeatures[0].anchor;
 // Reorder puts the left layer on top, so coordinate picking matches the target.
 ok(map.updateOptions({layerOrder:[{target:{kind:'area',layerId:'left'},zIndex:10}]}));const liveLeft=area(host,'left'),liveRight=area(host,'right');pointer(window,liveLeft,'pointermove',pixel);
 assert.equal(liveLeft.getAttribute('data-region-state'),'hover');assert.equal(liveLeft.getAttribute('stroke'),'#ff0000');assert.equal(liveRight.getAttribute('data-region-state'),'inactive');assert.equal(liveRight.getAttribute('opacity'),'0.4');assert.equal(feature.value,0);
 pointer(window,host.querySelector('.nm-map-surface'),'pointerleave');assert.equal(liveRight.getAttribute('opacity'),'0.9');assert.equal(liveLeft.getAttribute('opacity'),'0');map.destroy();
});
test('source hover and selection outlines keep their own paint and preserve source hit order',()=>{
 const {host,map,window}=setup({areaLayers:[],appearance:{regions:{states:{hover:{stroke:'#aa5522',strokeWidth:2},selected:{stroke:'#224466',strokeWidth:3}}}}});
 const first=host.querySelector('[data-feature="a"]'),second=host.querySelector('[data-feature="b"]');
 const regions=[...host.querySelectorAll('[data-feature]')],hover='[data-map-hover-outline]',selected='[data-map-selected-outline]';
 first.setAttribute('stroke-opacity','.7');
 pointer(window,first,'pointermove',map.getFrame().baseFeatures[0].anchor);
 map.select('b');
 const hoverOutline=host.querySelector(hover),selectedOutline=host.querySelector(selected);
 for(const [node,outline,stroke,width] of [[first,hoverOutline,'#aa5522','2'],[second,selectedOutline,'#224466','3']]){
  assert.equal(outline.parentElement,node.parentElement);
  assert.equal(outline.getAttribute('d'),node.getAttribute('d'));
  assert.equal(outline.getAttribute('stroke'),stroke);
  assert.equal(outline.getAttribute('stroke-width'),width);
  assert.equal(outline.getAttribute('vector-effect'),'non-scaling-stroke');
  assert.equal(outline.getAttribute('pointer-events'),'none');
  assert.equal(node.getAttribute('stroke-opacity'),'0');
 }
 assert.deepEqual([...host.querySelectorAll('[data-feature]')],regions);
 assert.equal(hoverOutline.getAttribute('stroke-opacity'),'.7');
 pointer(window,host.querySelector('.nm-map-surface'),'pointerleave');
 assert.equal(host.querySelector(hover),null);
 assert.equal(first.getAttribute('stroke-opacity'),'.7');
 assert(host.querySelector(selected));
 map.select(null);
 assert.equal(host.querySelector(selected),null);
 assert.equal(second.getAttribute('stroke-opacity'),null);
 map.destroy();
});
test('visible SDK region tooltips replace the native title while preserving the accessible name',()=>{
 const {host,map,window}=setup({areaLayers:[]});
 const node=host.querySelector('[data-feature="a"]'),title=node.querySelector('title'),name=title.textContent;
 const hover=()=>pointer(window,node,'pointermove',map.getFrame().baseFeatures[0].anchor);
 hover();
 assert.equal(node.querySelector('title'),null);
 assert.equal(node.getAttribute('aria-label'),name);
 assert.match(node.getAttribute('aria-describedby'),/-tooltip$/);
 assert.match(map.exportSvg(),/<title>Original a · 0<\/title>/);
 pointer(window,host.querySelector('.nm-map-surface'),'pointerleave');
 assert.equal(node.querySelector('title'),title);
 assert.equal(node.getAttribute('aria-label'),null);
 ok(map.updateOptions({tooltip:{enabled:false}}));
 hover();
 assert.equal(node.querySelector('title'),title);
 assert.equal(node.getAttribute('aria-describedby'),null);
 map.destroy();
});
test('invalid scoped updates are atomic and nested getters are never invoked',()=>{
 const {host,map}=setup(),frame=map.getFrame(),node=host.querySelector('[data-feature="a"]'),before=map.exportSvg();let getterCalls=0;const nested={};Object.defineProperty(nested,'a',{enumerable:true,get(){getterCalls++;throw Error('must not execute');}});
 const invalid=[{source:{regionStyles:nested}},{areaLayers:{left:{regions:{fill:'red'}}}},{areaLayers:{left:{regions:{states:{hover:{opacity:NaN}}}}}},{areaLayers:{left:{regionStyles:{'':{}}}}},{areaLayers:{left:{unknown:{}}}},{areaLayers:Object.fromEntries(Array.from({length:1025},(_,i)=>['layer-'+i,{}]))}];
 for(const appearance of invalid){assert.equal(map.updateOptions({appearance}).status,'invalid');assert(map.getFrame()===frame);assert(host.querySelector('[data-feature="a"]')===node);assert.equal(map.exportSvg().replace(/nm-map-\d+/g,'owner'),before.replace(/nm-map-\d+/g,'owner'));}assert.equal(getterCalls,0);
 const huge=Object.fromEntries(Array.from({length:50001},(_,i)=>['id-'+i,{}]));assert.equal(resolveMapAppearance({appearance:{regionStyles:huge,source:{regionStyles:huge}}}).status,'invalid');map.destroy();
});

test('semantic region classes resolve in state order and materialize in live and exported SVG',()=>{
 const classification={
   regionClasses:{coast:{fill:'#2c7a7b',states:{selected:{strokeWidth:4}}},priority:{stroke:'#31465a',states:{selected:{stroke:'#bb2211'}}}},
   regionClassNames:{a:['coast','priority'],b:'coast'},
   areaLayers:{left:{regionClassNames:{a:[]}}}
 };
 const {map,host}=setup({appearance:classification});
 const node=host.querySelector('[data-feature="a"]'),layer=area(host,'left');
 assert(node.classList.contains('nm-style-coast'));assert(node.classList.contains('nm-style-priority'));
 assert.equal(node.getAttribute('fill'),'#2c7a7b');assert.equal(node.getAttribute('stroke'),'#31465a');
 assert(!layer.classList.contains('nm-style-coast'));
 map.select('a');
 assert.equal(node.getAttribute('stroke'),'#bb2211');assert.equal(node.getAttribute('stroke-width'),'4');
 const exported=parseHTML(map.exportSvg()).document.querySelector('[data-feature="a"]');
 assert.equal(exported.getAttribute('data-region-style'),'nm-style-coast nm-style-priority');assert.equal(exported.getAttribute('stroke'),'#bb2211');
 const frame=map.getFrame();
 assert.equal(map.updateOptions({appearance:{...classification,regionClassNames:{a:'bad\" class'}}}).status,'invalid');
 assert.equal(map.getFrame(),frame);assert.strictEqual(host.querySelector('[data-feature="a"]'),node);
 ok(map.updateOptions({appearance:{...classification,regionClassNames:{a:'priority'}}}));
 assert.equal(node.classList.contains('nm-style-coast'),false);assert(node.classList.contains('nm-style-priority'));
 assert.equal(map.getData(),mapData);
 map.destroy();
});


for(const projection of ['equalEarth','mercator','orthographic']){
 test('projected cell contours keep true boundaries for focus, hover, selection and export: '+projection,()=>{
  const measurements=ok(prepareGeoHeatmapLayer([
   {id:'edge',coordinate:[85,55],value:10},{id:'west',coordinate:[65,55],value:20}
  ],{id:'heat',source,colSize:20,rowSize:12,affectsMapView:true}));
  const {host,map,window}=setup({projection,areaLayers:[measurements],
   appearance:{areaLayers:{heat:{regions:{states:{hover:{stroke:'#994411',strokeWidth:2},selected:{stroke:'#145566',strokeWidth:3,dash:[4,2]}}}}}}});
  const get=()=>area(host,'heat','edge');
  const feature=map.getFrame().areaLayers[0].features.find(f=>f.id==='edge');
  const path=feature.boundaryPath??feature.path;
  assert.ok(path);
  if(projection==='orthographic')assert.match(feature.path,/A/);
  const check=(outline,color,width)=>{
   assert.ok(outline);
   assert.equal(outline.getAttribute('d'),path);
   assert.equal(outline.getAttribute('vector-effect'),'non-scaling-stroke');
   assert.equal(outline.getAttribute('pointer-events'),'none');
   assert.equal(outline.getAttribute('aria-hidden'),'true');
   if(color)assert.equal(outline.getAttribute('stroke'),color);
   assert.equal(outline.getAttribute('stroke-width'),width);
  };
  const emit=type=>get().dispatchEvent(new window.Event(type,{bubbles:true}));
  emit('focusin');
  check(host.querySelector('[data-map-shape-focus]'),null,'3');
  check(host.querySelector('[data-map-hover-outline]'),'#994411','2');
  emit('focusout');
  assert.equal(host.querySelector('[data-map-shape-focus]'),null);
  map.selectArea('heat','edge');
  const selection=()=>host.querySelector('[data-map-selected-outline]');
  check(selection(),'#145566','3');
  assert.equal(selection().getAttribute('stroke-dasharray'),'4 2');
  assert.equal(get().parentElement.lastElementChild,selection());
  const exported=parseHTML(map.exportSvg()).document;
  check(exported.querySelector('[data-static-area-outline]'),'#145566','3');
  assert.equal(exported.querySelector('[data-map-shape-focus]'),null);
  map.zoomBy(1.2);
  assert.equal(host.querySelectorAll('[data-map-selected-outline]').length,1);
  assert.equal(host.querySelector('[data-static-area-outline]'),null);
  ok(map.updateOptions({appearance:{regions:{states:{selected:{strokeWidth:0}}}}}));
  assert.equal(selection(),null);
  assert.doesNotMatch(map.exportSvg(),/data-static-area-outline/);
  map.destroy();
 });
}
