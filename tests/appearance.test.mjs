import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,prepareAreaLayer,prepareRasterLayer,createMap,planWebMap,renderMapSvg,resolveMapAppearance,resolveRegionStyle,mapCreditItems,getFrameMapAppearance,getMapLabels,getColorLegends,getBubbleLegends} from '../dist/index.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},source={title:'Original map',url:'https://example.org/source',license:'Fixture',version:'1',attribution:'Original source attribution'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'a',properties:{name:'Area A'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'b',properties:{name:'Area B'},geometry:{type:'Polygon',coordinates:[ring(40)]}},{type:'Feature',id:'line',properties:{name:'Open source line'},geometry:{type:'LineString',coordinates:[[-5,0],[5,0]]}}]},{source})),measurements=[{featureId:'a',value:0},{featureId:'b',value:100}];
function setup(options={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data,{data:measurements,...options}));return {document,window,host,map};}
function pointer(window,target,type,pixel={x:100,y:100}){const event=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{clientX:pixel.x,clientY:pixel.y,pointerType:'mouse'});target.dispatchEvent(event);}

test('polygon-only maps keep formatted titles and restore normal styles after clearing a selection',()=>{
 const polygons=unwrap(prepareMap({type:'Feature',id:'a',properties:{name:'Area A'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{source}));
 const {document}=parseHTML('<html><body><div id="map"></div></body></html>');
 const host=document.getElementById('map');
 const map=unwrap(createMap(host,polygons,{data:[{featureId:'a',value:12345.678}]}));
 const region=host.querySelector('[data-feature="a"]');
 const formatted=new Intl.NumberFormat('es',{maximumFractionDigits:2}).format(12345.678);
 assert.equal(region.querySelector('title').textContent,'Area A · '+formatted);
 map.select('a');
 assert.equal(region.getAttribute('data-region-state'),'selected');
 assert.ok(host.querySelector('[data-map-selected-outline]'));
 map.select(null);
 unwrap(map.setCamera({panX:4,panY:6,zoom:1.2}));
 assert.equal(host.querySelector('[data-feature="a"]'),region);
 assert.equal(region.getAttribute('data-region-state'),'normal');
 assert.equal(region.querySelector('title').textContent,'Area A · '+formatted);
 assert.equal(host.querySelector('[data-map-selected-outline]'),null);
 map.destroy();
});

test('Neural themes and partial skins are own immutable values independent of source colors and caller metadata',()=>{
 const light=unwrap(resolveMapAppearance()),dark=unwrap(resolveMapAppearance({theme:'dark'})),contrast=unwrap(resolveMapAppearance({theme:'high-contrast'}));assert.equal(light.background,'#f5f8fc');assert.equal(dark.background,'#0b1220');assert.equal(contrast.textColor,'#ffffff');assert.equal(contrast.background,'#000000');assert.equal(unwrap(resolveMapAppearance({theme:'dark'})),dark);
 const input={theme:{base:'dark',surface:'#112233',fontFamily:'"Source Sans",system-ui',extra:{mutable:true}},appearance:{border:{width:3,radius:8},regions:{opacity:.6,dash:[4,2]},regionStyles:{a:{fill:'#abcdef',states:{selected:{stroke:'#fedcba'}}}}}},before=unwrap(resolveMapAppearance(input));assert.equal(before.surface,'#112233');assert.equal(before.fontFamily,'"Source Sans",system-ui');assert.equal(before.borderWidth,3);assert(Object.isFrozen(before));assert(Object.isFrozen(before.regionStyles.a));assert(Object.isFrozen(before.regions.dash));assert(!Object.isFrozen(input));assert(!Object.isFrozen(input.theme));assert(!Object.isFrozen(input.theme.extra));assert(!Object.isFrozen(input.appearance.regions.dash));input.appearance.regions.dash[0]=8;const after=unwrap(resolveMapAppearance(input));assert.deepEqual(before.regions.dash,[4,2]);assert.deepEqual(after.regions.dash,[8,2]);
});
test('normal/selected/hover/inactive states merge by source identity and distinguish open lines from areas and points',()=>{
 const theme=unwrap(resolveMapAppearance({theme:'dark',appearance:{regions:{stroke:'#123456',opacity:.8,states:{hover:{strokeWidth:4},inactive:{opacity:.25}}},regionStyles:{a:{fill:'none',dash:[3,1],states:{selected:{stroke:'#abcdef',strokeWidth:5}}}}}})),feature={id:'a',color:'#556677'};assert.equal(resolveRegionStyle(feature,theme).fill,'none');assert.equal(resolveRegionStyle(feature,theme,'selected').stroke,'#abcdef');assert.equal(resolveRegionStyle(feature,theme,'selected').strokeWidth,5);assert.equal(resolveRegionStyle(feature,theme,'hover').strokeWidth,4);assert.equal(resolveRegionStyle(feature,theme,'inactive').opacity,.25);assert.deepEqual(resolveRegionStyle(feature,theme).dash,[3,1]);assert.equal(feature.color,'#556677');const defaults=unwrap(resolveMapAppearance());assert.equal(resolveRegionStyle(feature,defaults,'normal','line').stroke,feature.color);assert.equal(resolveRegionStyle(feature,defaults,'normal','line').strokeWidth,1.5);assert.equal(resolveRegionStyle(feature,defaults,'normal','point').stroke,'none');assert.equal(resolveRegionStyle(feature,defaults,'normal','area').stroke,'#ffffff');
});
test('SVG themes, fonts, borders, source styles and explicit fill overrides preserve original measurements',()=>{
 const bubbles=unwrap(preparePointLayer([{id:'city',coordinate:[0,0],value:0}],{id:'bubbles',type:'bubble'})),options={data:measurements,showLegend:true,showLabels:true,pointLayers:[bubbles],theme:{base:'dark',fontFamily:'"Test Font",system-ui'},selectedId:'a',appearance:{spacing:20,border:{width:3,radius:9},regionStyles:{a:{states:{selected:{stroke:'#ff00ff',strokeWidth:5}}},b:{fill:'none',stroke:'#aabbcc',opacity:.4,dash:[4,2]}}}},frame=unwrap(planWebMap(data,options)),svg=unwrap(renderMapSvg(data,options)),{document}=parseHTML(svg);assert.equal(document.querySelector('[data-map-background]').getAttribute('fill'),'#0b1220');assert.equal(document.querySelector('[data-map-border]').getAttribute('stroke-width'),'3');assert.equal(document.querySelector('[data-feature="a"]').getAttribute('stroke'),'#ff00ff');assert.equal(document.querySelector('[data-feature="a"]').getAttribute('stroke-width'),'5');assert.equal(document.querySelector('[data-feature="b"]').getAttribute('fill'),'none');assert.equal(document.querySelector('[data-feature="b"]').getAttribute('data-region-geometry'),'area');assert.equal(document.querySelector('[data-feature="b"]').getAttribute('stroke-dasharray'),'4 2');assert.equal(document.querySelector('[data-feature="line"]').getAttribute('fill'),'none');assert.equal(frame.baseFeatures[0].value,0);assert.equal(frame.baseFeatures[1].value,100);assert.notEqual(frame.baseFeatures[1].color,'none');assert.equal(getFrameMapAppearance(frame).borderRadius,9);assert(getMapLabels(frame,options).value.labels.every(label=>label.fontFamily==='"Test Font",system-ui'));assert.equal(unwrap(getColorLegends(frame,options)).fontFamily,'"Test Font",system-ui');assert.equal(unwrap(getBubbleLegends(frame,options)).fontFamily,'"Test Font",system-ui');assert(svg.includes('&quot;Test Font&quot;'));assert.deepEqual(data.features.map(feature=>feature.id),['a','b','line']);
});
test('incremental theme/style changes retain coastline nodes and remove stale border, dash and fill-none state',()=>{
 const {host,map}=setup({appearance:{border:{width:4},regionStyles:{b:{fill:'none',stroke:'#aabbcc',dash:[5,2]}}}}),a=host.querySelector('[data-feature="a"]'),b=host.querySelector('[data-feature="b"]'),path=a.getAttribute('d'),csv=map.exportCsv();assert.equal(b.getAttribute('data-region-geometry'),'area');assert(host.querySelector('[data-map-border]'));unwrap(map.updateOptions({theme:'dark',appearance:{regionStyles:{b:{fill:'#336699'}}}}));assert(host.querySelector('[data-feature="a"]')===a);assert(host.querySelector('[data-feature="b"]')===b);assert.equal(a.getAttribute('d'),path);assert.equal(b.getAttribute('fill'),'#336699');assert.equal(b.getAttribute('stroke'),'#1e293b');assert.equal(b.getAttribute('stroke-dasharray'),null);assert.equal(host.querySelector('[data-map-border]'),null);assert.equal(host.querySelector('[data-map-background]').getAttribute('fill'),'#0b1220');assert.equal(map.getElement().style.getPropertyValue('--nm-map-surface'),'#111c2f');assert.equal(host.querySelector('button').style.background,'#111c2f');assert.equal(map.exportCsv(),csv);map.destroy();
});
test('hover and inactive styles are domain events, preserve selected states, and restore exact custom attributes',()=>{
 const hover=[],{host,map,window}=setup({appearance:{regions:{states:{hover:{stroke:'#ff0000',strokeWidth:4},inactive:{opacity:.2}}},regionStyles:{a:{stroke:'#112233',dash:[2,1]}}},onHover:context=>hover.push(context)}),a=host.querySelector('[data-feature="a"]'),b=host.querySelector('[data-feature="b"]'),line=host.querySelector('[data-feature="line"]');map.select('a');pointer(window,b,'pointermove',map.getFrame().features.find(feature=>feature.id==='b').anchor);assert.equal(b.getAttribute('data-region-state'),'hover');assert.equal(b.getAttribute('stroke'),'#ff0000');assert.equal(a.getAttribute('data-region-state'),'selected');assert.equal(line.getAttribute('opacity'),'0.2');assert.equal(line.getAttribute('fill'),'none');assert.equal(hover.at(-1).id,'b');assert.equal(hover.at(-1).value,100);pointer(window,host.querySelector('.nm-map-surface'),'pointerleave');assert.equal(b.getAttribute('data-region-state'),'normal');assert.equal(line.getAttribute('opacity'),'1');assert.equal(hover.at(-1),undefined);map.select(null);assert.equal(a.getAttribute('stroke'),'#112233');assert.equal(a.getAttribute('stroke-dasharray'),'2 1');assert.equal(map.getFrame().baseFeatures[1].value,100);map.destroy();
});
test('source credits are configurable and escaped while provider attribution remains present',()=>{
 const {host,map}=setup({theme:'dark',appearance:{credits:{text:'Credit <literal>',href:'https://example.org/credits?x=1&y=2',fontSize:14}}});assert(!host.querySelector('.nm-raster-credits').hidden);assert.equal(host.querySelector('.nm-raster-credits a').textContent,'Credit <literal>');assert.equal(host.querySelector('.nm-raster-credits').style.fontSize,'14px');const svg=map.exportSvg();assert(svg.includes('Credit &lt;literal&gt;'));assert(svg.includes('https://example.org/credits?x=1&amp;y=2'));assert(svg.includes(source.attribution));unwrap(map.updateOptions({appearance:{credits:false}}));assert(host.querySelector('.nm-raster-credits').hidden);map.destroy();
 const raster=unwrap(prepareRasterLayer({id:'provider',urlTemplate:'https://example.org/{z}/{x}/{y}.png',source:{...source,title:'Provider',attribution:'Required provider attribution'}})),frame=unwrap(planWebMap(data,{projection:'mercator',rasterLayers:[raster],appearance:{credits:false}}));assert.deepEqual(mapCreditItems(frame).map(item=>item.text),['Required provider attribution']);
});
test('insets inherit theme defaults and retain original coast nodes through skin changes',()=>{
 const {host,map}=setup({insets:[{id:'island-view',featureIds:['b'],viewport:{x:55,y:55,width:40,height:40}}]}),inset=host.querySelector('[data-map-inset]'),coast=inset.querySelector('[data-feature="b"]');unwrap(map.updateOptions({theme:'dark'}));assert(host.querySelector('[data-map-inset]')===inset);assert(inset.querySelector('[data-feature="b"]')===coast);assert.equal(inset.querySelector('[data-inset-background]').getAttribute('fill'),'#111c2f');assert.equal(coast.getAttribute('stroke'),'#1e293b');assert.equal(map.getFrame().insets[0].frame.source.attribution,source.attribution);assert.deepEqual(map.getData().features.map(feature=>feature.id),['a','b','line']);map.destroy();
});
test('invalid appearance updates roll back frames, CSS resources and original data without invoking getters',()=>{
 const {host,map}=setup(),frame=map.getFrame(),coast=host.querySelector('[data-feature="a"]'),before=map.exportCsv(),background=host.querySelector('[data-map-background]').getAttribute('fill');for(const change of [{theme:'__proto__'},{theme:{fontFamily:'bad; background:url(x)'}},{theme:{surface:'url(x)'}},{appearance:{border:{width:-1}}},{appearance:{spacing:Infinity}},{appearance:{regionStyles:{a:{fill:'red'}}}},{appearance:{regions:{opacity:NaN}}},{appearance:{regions:{dash:[0,0]}}},{appearance:{credits:{href:'javascript:bad'}}},{appearance:{credits:{href:'https://user:password@example.org'}}}]){assert.equal(map.updateOptions(change).status,'invalid');assert.equal(map.getFrame(),frame);assert(host.querySelector('[data-feature="a"]')===coast);assert.equal(host.querySelector('[data-map-background]').getAttribute('fill'),background);}assert.equal(map.exportCsv(),before);let called=false;const theme={};Object.defineProperty(theme,'surface',{enumerable:true,get(){called=true;return '#000000';}});assert.equal(resolveMapAppearance({theme}).status,'invalid');assert(!called);map.destroy();
});
test('area selections restore their custom region strokes and keep scalar models unchanged',()=>{
 const areas=unwrap(prepareAreaLayer(data,{id:'areas',data:measurements,style:{stroke:'#556677',strokeWidth:2}})),{host,map}=setup({areaLayers:[areas],appearance:{regionStyles:{a:{stroke:'#123456',states:{selected:{stroke:'#ff00ff',strokeWidth:6}}}}}}),node=host.querySelector('[data-area="a"]');map.selectArea('areas','a');assert.equal(node.getAttribute('stroke'),'#ff00ff');assert.equal(node.getAttribute('stroke-width'),'6');map.selectArea('areas',null);assert.equal(node.getAttribute('stroke'),'#123456');assert.equal(node.getAttribute('stroke-width'),'2');assert.equal(areas.values[0].value,0);assert.equal(map.getFrame().areaLayers[0].features[0].value,0);map.destroy();
});

test('point hover keeps the accepted bubble radius and clears with tracking, camera or layer changes',()=>{
  const bubbles=unwrap(preparePointLayer([{id:'city',coordinate:[0,0],value:10}],{id:'bubbles',type:'bubble'}));
  const {host,map,window}=setup({pointLayers:[bubbles],appearance:{pointHover:{padding:2,stroke:'#123456'}}});
  const point=()=>host.querySelector('[data-point="city"]');
  const outline=()=>host.querySelector('[data-point-hover="city"]');
  const focus=()=>point().dispatchEvent(new window.Event('focusin',{bubbles:true}));
  const before=map.getFrame(),csv=map.exportPointsCsv();
  focus();
  const first=outline();
  assert(first);
  assert.equal(first.getAttribute('pointer-events'),'none');
  const radius=Number(point().querySelector('circle').getAttribute('r'));
  assert.equal(Number(first.querySelector('circle').getAttribute('r')),radius+2);
  assert.equal(first.querySelector('circle').getAttribute('stroke'),'#123456');
  assert.equal(map.getFrame(),before);
  assert.equal(map.exportPointsCsv(),csv);
  assert(!map.exportSvg().includes('data-point-hover'));
  focus();
  assert(outline()===first);

  let reads=0;
  const invalid={get stroke(){reads++;return '#123456';}};
  assert.equal(map.updateOptions({appearance:{pointHover:invalid}}).status,'invalid');
  assert.equal(reads,0);
  assert(outline()===first);

  map.zoomBy(1.2);
  assert(!outline());
  focus();
  assert(outline());
  unwrap(map.setLayerVisibility('bubbles',false));
  assert(!outline());
  unwrap(map.setLayerVisibility('bubbles',true));
  unwrap(map.updateOptions({interaction:{layers:{bubbles:{hover:false}}}}));
  focus();
  assert(!outline());
  map.destroy();
  assert.equal(host.children.length,0);
});

test('region shadow options follow normal and hover states, stay out of split coast strokes, and export with geometry',()=>{
 const {host,map,window}=setup({appearance:{
  regions:{shadow:{color:'#123456',opacity:.5,offsetX:0,offsetY:2,blur:4},states:{hover:{shadow:false}}},
 }});
 const region=host.querySelector('[data-feature="a"]');
 assert.equal(region.style.getPropertyValue('filter'),'drop-shadow(0px 2px 4px #12345680)');
 assert(map.exportSvg().includes('filter:drop-shadow(0px 2px 4px #12345680)'));
 region.dispatchEvent(new window.Event('focusin',{bubbles:true}));
 assert.equal(region.getAttribute('data-region-state'),'hover');
 assert(!region.style.getPropertyValue('filter'));
 region.dispatchEvent(new window.Event('focusout',{bubbles:true}));
 assert.equal(region.style.getPropertyValue('filter'),'drop-shadow(0px 2px 4px #12345680)');
 const frame=map.getFrame();
 assert.equal(map.updateOptions({appearance:{regions:{shadow:{color:'url(https://invalid.test)'}}}}).status,'invalid');
 assert.equal(map.getFrame(),frame);
 for(const node of host.querySelectorAll('[data-region-boundary]'))assert(!node.style.getPropertyValue('filter'));
 map.destroy();
});

test('keyboard traces symbol geometry and bracket navigation without enabling pointer hover',()=>{
  const points=unwrap(preparePointLayer([{id:'focus',coordinate:[0,0],value:10,symbol:'diamond'}],{id:'sites',type:'point'}));
  const {host,map,window}=setup({pointLayers:[points],appearance:{pointHover:false}});
  const target=host.querySelector('[data-point="focus"]');
  target.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  const ring=target.querySelector('[data-map-shape-focus]');
  assert.equal(ring.localName,'path');
  assert.equal(ring.getAttribute('d'),target.querySelector('[data-point-symbol]').getAttribute('d'));
  assert.equal(ring.getAttribute('pointer-events'),'none');
  assert.doesNotMatch(map.exportSvg(),/data-map-shape-focus/);
  target.dispatchEvent(new window.Event('focusout',{bubbles:true}));
  assert.equal(target.querySelector('[data-map-shape-focus]'),null);
  const surface=host.querySelector('.nm-map-surface');
  surface.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key:']'}));
  assert.equal(host.querySelector('[data-point-hover] path').getAttribute('d'),ring.getAttribute('d'));
  surface.dispatchEvent(new window.Event('focusout',{bubbles:true}));
  assert.equal(host.querySelector('[data-point-hover]'),null);
  map.destroy();
});
