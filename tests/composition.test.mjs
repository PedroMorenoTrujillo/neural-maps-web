import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareAreaLayer,prepareMap,preparePointLayer,prepareRouteLayer,prepareTileLayer,createMap,sourceCoordinateToPixel} from '../dist/index.js';
import {createMapComposition} from '../dist/composition.js';
import {createNeuralChartsComposition} from '../dist/charts-composition.js';
import {exportMapImage} from '../dist/image-export.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Original geography'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Original land',custom:'kept'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'island',properties:{name:'Original island'},geometry:{type:'Polygon',coordinates:[ring(40)]}}]},{source})),points=unwrap(preparePointLayer([{id:'city',coordinate:[0,0],value:0},{id:'island-city',coordinate:[45,0],value:3}],{id:'cities'}));
function setup(t,extra={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),map=unwrap(createMap(document.getElementById('map'),data,{projection:'equirectangular',pointLayers:[points],data:[{featureId:'land',value:0}],...extra})),mounts=[],updates=[],destroys=[];const mount=(host,context)=>{const child=document.createElement('span');child.textContent='<literal '+context.item.id+'>';host.append(child);mounts.push({host,context,child});return {update(next){updates.push(next);},destroy(){destroys.push(context.item.id);}};};t.after(()=>{if(!map.isDestroyed())map.destroy();});return {document,window,map,mount,mounts,updates,destroys};}
test('composition mounts source-based DOM without inventing map identities; mutable payload remains owned by caller',t=>{
 const s=setup(t),payload={a:1},anchor={type:'region',id:'land'},item={id:'mini',anchor,data:payload,label:'<Label>'},owner=unwrap(createMapComposition(s.map,[item,{id:'missing',anchor:{type:'region',id:'nonexistent'},data:null}],{mount:s.mount}));
 assert.equal(owner.getState().originalCount,2);assert.equal(owner.getState().visibleCount,1);assert.equal(owner.getState().items[1].status,'unresolved');const context=s.mounts[0].context;assert.equal(context.source.id,'land');assert.equal(context.source.value,0);assert.equal(context.source.availability,'value');assert.equal(context.source.properties.custom,'kept');assert.equal(context.source.entity,data.features[0]);assert.equal(context.data,payload);assert(!Object.isFrozen(payload));assert(!Object.isFrozen(anchor));anchor.id='mutated';payload.a=2;assert.equal(context.item.anchor.id,'land');assert.equal(context.data.a,2);assert.equal(s.map.getData().features.length,2);assert.equal(s.document.querySelectorAll('[data-feature]').length,2);assert.equal(s.document.querySelector('literal'),null);assert.equal(s.mounts[0].host.getAttribute('aria-label'),'<Label>');owner.destroy();assert.equal(s.destroys.length,1);
});
test('area, route and tile compositions carry the original value state and activate the exact source', t => {
  const areas = unwrap(prepareAreaLayer(data, { id: 'districts', data: [{ featureId: 'land', value: 0 }] }));
  const routes = unwrap(prepareRouteLayer([
    { id: 'road', coordinates: [[-4, 1], [4, 1]], value: null },
    { id: 'missing-value', coordinates: [[-4, 2], [4, 2]] },
  ], { id: 'roads' }));
  const tiles = unwrap(prepareTileLayer([{ id: 'cell', x: 0, y: 0, value: 0 }], { id: 'tiles', source }));
  const s = setup(t, { areaLayers: [areas], routeLayers: [routes], tileLayers: [tiles] });
  const cases = [
    [{ type: 'area', layerId: 'districts', id: 'land' }, 0, 'value'],
    [{ type: 'route', layerId: 'roads', id: 'road' }, null, 'null'],
    [{ type: 'route', layerId: 'roads', id: 'missing-value' }, undefined, 'absent'],
    [{ type: 'tile', layerId: 'tiles', id: 'cell' }, 0, 'value'],
  ];
  const items = cases.map(([anchor], index) => ({ id: 'composition-' + index, anchor, data: null }));
  const owner = unwrap(createMapComposition(s.map, items, { mount: s.mount }));
  assert.equal(owner.getState().visibleCount, 4);
  for (const [index, [anchor, value, availability]] of cases.entries()) {
    const context = s.mounts[index].context;
    assert.equal(context.source.id, anchor.id);
    assert.equal(context.source.kind, anchor.type);
    assert.equal(context.source.layerId, anchor.layerId);
    assert.equal(context.source.value, value);
    assert.equal(context.source.availability, availability);
    const activation = unwrap(context.activateSource());
    assert.equal(activation.id, anchor.id);
    assert.equal(activation.sourceValue, value);
  }
  unwrap(s.map.setLayerVisibility('roads', false));
  assert.equal(owner.getState().visibleCount, 2);
  assert.deepEqual(owner.getState().items.filter(item => item.status === 'unresolved').map(item => item.id),
    ['composition-1', 'composition-2']);
  unwrap(s.map.setLayerVisibility('roads', true));
  assert.equal(owner.getState().visibleCount, 4);
  owner.destroy();
  assert.equal(s.document.querySelectorAll('[data-map-composition]').length, 0);
});
test('camera/projection renders preserve foreignObject host/controller while coordinates follow Core',t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'city-chart',anchor:{type:'point',layerId:'cities',id:'city'},data:null,width:60,height:40}],{mount:s.mount})),node=s.document.querySelector('[data-map-composition]'),host=s.mounts[0].host,previous=Number(node.getAttribute('x'));
 unwrap(s.map.updateOptions({camera:{zoom:1,panX:25,panY:10}}));assert(s.document.querySelector('[data-map-composition]')===node);assert(s.mounts[0].host===host);assert.equal(s.mounts.length,1);assert.equal(Number(node.getAttribute('x'))-previous,25);assert(s.updates.length>0);assert.equal(s.updates.at(-1).source.value,0);
 unwrap(s.map.updateOptions({projection:'miller'}));assert(s.document.querySelector('[data-map-composition]')===node);assert.equal(s.mounts.length,1);assert.equal(owner.getState().visibleCount,1);assert.equal(s.map.getData(),data);
});
test('map previews carry geographic compositions while screen compositions stay fixed',t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'geo',anchor:{type:'coordinate',coordinate:[0,0]},data:null},{id:'fixed',anchor:{type:'pixel',x:50,y:50},data:null}],{mount:s.mount})),surface=s.document.querySelector('.nm-map-surface'),geo=s.document.querySelector('[data-map-composition="geo"]'),fixed=s.document.querySelector('[data-map-composition="fixed"]');assert(geo.closest('[data-map-overlay-geometry]'));assert.equal(fixed.closest('[data-map-overlay-geometry]'),null);
 const pointer=(target,type,x,y)=>{const event=new s.window.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{pointerId:1,pointerType:'touch',button:0,clientX:x,clientY:y});target.dispatchEvent(event);};pointer(surface,'pointerdown',100,100);pointer(s.window,'pointermove',130,100);assert(geo.closest('[data-map-overlay-geometry]').getAttribute('transform').includes('translate(30,0)'));pointer(s.window,'pointerup',130,100);assert.equal(geo.closest('[data-map-overlay-geometry]').getAttribute('transform'),null);assert.equal(owner.getState().visibleCount,2);
});
test('inset compositions use local dimensions, clipping and independent camera updates',t=>{
 const s=setup(t,{insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:55,width:40,height:40},shape:'ellipse'}]}),owner=unwrap(createMapComposition(s.map,[{id:'island-chart',anchor:{type:'point',layerId:'cities',id:'island-city'},data:null,width:50,height:50}],{mount:s.mount})),node=s.document.querySelector('[data-map-composition]'),rootCamera=s.map.getFrame().camera;
 assert.equal(owner.getState().items[0].viewId,'islands');assert.equal(node.closest('[data-map-inset]').getAttribute('data-map-inset'),'islands');assert.equal(node.closest('[data-map-inset]').style.clipPath,'ellipse(50% 50% at 50% 50%)');const inset=s.map.getFrame().insets[0];assert.equal(s.mounts[0].context.width,50/((inset.bounds.right-inset.bounds.left)/inset.frame.width));assert.equal(s.mounts[0].context.source.value,3);s.map.zoomBy(1.1,'islands');assert(s.map.getFrame().camera===rootCamera);assert(s.document.querySelector('[data-map-composition]')===node);assert.equal(s.mounts.length,1);
});
test('interactive chart events are isolated from map activation/navigation',t=>{
 let selects=0;const s=setup(t,{onSelect:()=>selects++}),owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{mount:s.mount})),camera=s.map.getFrame().camera;
 s.mounts[0].child.dispatchEvent(new s.window.Event('click',{bubbles:true}));const key=new s.window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(key,{key:'+'});s.mounts[0].child.dispatchEvent(key);assert.equal(selects,0);assert(s.map.getFrame().camera===camera);assert.equal(owner.getState().visibleCount,1);
});
test('invalid model updates are atomic; hidden/missing anchors preserve originals and chart ownership',t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'point',layerId:'cities',id:'city'},data:null}],{mount:s.mount,maxItems:2})),node=s.document.querySelector('[data-map-composition]');for(const rows of [[{id:'bad',anchor:{type:'coordinate',coordinate:[NaN,0]},data:null}],[{id:'bad',anchor:{type:'pixel',x:1,y:1},width:-1,data:null}],Array(3).fill({id:'a',anchor:{type:'pixel',x:1,y:1},data:null})])assert.equal(owner.setItems(rows).status,'invalid');assert.equal(owner.getState().originalCount,1);assert(s.document.querySelector('[data-map-composition]')===node);
 unwrap(s.map.setLayerVisibility('cities',false));assert.equal(owner.getState().visibleCount,0);assert.equal(node.getAttribute('display'),'none');assert.equal(s.map.captureState().options.pointLayers[0].points.length,2);unwrap(s.map.setLayerVisibility('cities',true));assert.equal(owner.getState().visibleCount,1);assert(s.document.querySelector('[data-map-composition]')===node);assert.equal(s.mounts.length,1);unwrap(owner.setItems([]));assert.equal(s.destroys.length,1);assert.equal(node.parentNode,null);
});
test('renderer failures are isolated and destruction releases every owned chart once',t=>{
 const s=setup(t),errors=[],owner=unwrap(createMapComposition(s.map,[{id:'bad',anchor:{type:'pixel',x:20,y:20},data:null},{id:'good',anchor:{type:'pixel',x:80,y:80},data:null}],{mount(host,context){if(context.item.id==='bad')throw Error('Cannot mount');return s.mount(host,context);},onError:e=>errors.push(e)}));assert.equal(owner.getState().visibleCount,1);assert.equal(owner.getState().items[0].status,'failed');assert.equal(errors[0].code,'COMPOSITION_RENDER_FAILED');s.map.destroy();assert(owner.getState().destroyed);assert.deepEqual(s.destroys,['good']);owner.destroy();assert.equal(s.destroys.length,1);
});
test('map destruction from a custom mount releases the just-created renderer and preserves destroyed state',t=>{
 const s=setup(t);let destroyed=0;const owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'pixel',x:20,y:20},data:null}],{mount(){s.map.destroy();return {update(){},destroy(){destroyed++;}};}}));assert.equal(destroyed,1);assert(owner.getState().destroyed);assert.equal(owner.getState().visibleCount,0);assert.equal(s.document.querySelector('[data-map-composition]'),null);owner.destroy();assert.equal(destroyed,1);
});
test('Neural Charts injection uses its real four-argument contract and skips chart replanning on camera-only changes',t=>{
 const s=setup(t),calls=[],updates=[],destroyed=[],payload={type:'pie',data:[{id:'a',label:'A',value:1}]};
 const createChart=(element,data,options,mount)=>{calls.push({element,data,options,mount});const card=s.document.createElement('section');card.setAttribute('data-nc-web','');card.style.padding='20px';element.append(card);return {status:'ok',value:{update(data,options){updates.push({data,options});return {status:'ok',value:1};},destroy(){destroyed.push(mount.instanceId);}}};};
 let resolved=0;const owner=unwrap(createNeuralChartsComposition(s.map,createChart,[{id:'mini',anchor:{type:'region',id:'land'},data:payload,width:90,height:70}],{resolve:context=>{resolved++;return {data:context.data,options:{legend:{visible:false}},mount:{instanceId:'mini-map-chart'}};}}));assert.equal(calls.length,1);assert(Math.abs(calls[0].options.width-90*160/70)<1e-10);assert.equal(calls[0].options.height,160);assert.equal(calls[0].element.style.transform,'scale(0.4375)');assert.equal(calls[0].element.querySelector('[data-nc-web]').style.padding,'0');assert.equal(calls[0].data,payload);
 unwrap(s.map.updateOptions({camera:{zoom:1,panX:5,panY:0}}));assert.equal(resolved,1);assert.equal(updates.length,0);unwrap(s.map.updateOptions({data:[{featureId:'land',value:5}]}));assert.equal(resolved,2);assert.equal(updates.length,1);unwrap(owner.setItems([{id:'mini',anchor:{type:'region',id:'land'},data:payload,label:'Changed'}]));assert.equal(resolved,3);s.map.destroy();assert.deepEqual(destroyed,['mini-map-chart']);
});
test('a composed chart forwards original activation and synchronizes its hovered source without echoing duplicate points', t => {
  const selections = [];
  const s = setup(t, { pointLayers: [], onSelect: feature => selections.push(feature?.id) });
  const chartEvents = [];
  const received = [];
  const emitted = [];
  let settings;
  let chartSync;
  let detachments = 0;
  const point = { seriesId: 'mini-series', pointId: 'land-value' };
  const external = { join() { return { emit: value => emitted.push(value), leave() { detachments += 1; } }; } };
  const onPointActivate = event => chartEvents.push(event);
  const createChart = (_element, _data, _options, mount) => {
    settings = mount;
    const channel = mount.synchronization.join(value => received.push(value));
    chartSync = channel;
    return { status: 'ok', value: {
      update() { return { status: 'ok', value: 1 }; },
      destroy() { channel.leave(); },
    } };
  };
  const owner = unwrap(createNeuralChartsComposition(s.map, createChart, [
    { id: 'mini', anchor: { type: 'region', id: 'land' }, data: null },
  ], {
    resolve: context => ({
      data: context.data, options: {}, mount: {
        instanceId: 'linked-mini', synchronization: external, onPointActivate,
      },
    }),
    sourceInteraction: { activate: true, activePoint: () => ({ ...point }) },
  }));
  const event = { id: point, source: 'pointer' };
  settings.onPointActivate(event);
  assert.deepEqual(selections, ['land']);
  assert.deepEqual(chartEvents, [event]);
  const active = { id: point, key: JSON.stringify(['mini-series', 'land-value']) };
  chartSync.emit(active);
  assert.deepEqual(emitted, [active]);
  const surface = s.document.querySelector('.nm-map-surface');
  const target = s.document.querySelector('[data-feature="land"]');
  const center = sourceCoordinateToPixel(s.map.getFrame(), [0, 0]);
  const pointer = (type, destination) => {
    const event = new s.window.Event(type, { bubbles: true });
    Object.assign(event, { pointerType: 'mouse', clientX: center.x, clientY: center.y });
    destination.dispatchEvent(event);
  };
  pointer('pointermove', target);
  pointer('pointermove', target);
  assert.deepEqual(received, [active]);
  pointer('pointerleave', surface);
  assert.deepEqual(received, [active, undefined]);
  owner.destroy();
  assert.equal(detachments, 1);
});
test('changed Charts mount callbacks remount their owner instead of silently keeping stale capabilities',t=>{
 const s=setup(t),calls=[],destroyed=[];let callback=()=>1;const first=callback,owner=unwrap(createNeuralChartsComposition(s.map,(element,data,options,mount)=>{calls.push(mount);return {status:'ok',value:{update(){return {status:'ok',value:1};},destroy(){destroyed.push(mount);}}};},[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{resolve:()=>({data:{type:'pie',data:[]},options:{},mount:{instanceId:'mini',onPointActivate:callback}})}));callback=()=>2;unwrap(s.map.updateOptions({data:[{featureId:'land',value:3}]}));assert.equal(calls.length,2);assert.equal(calls[0].onPointActivate,first);assert.equal(calls[1].onPointActivate,callback);assert.equal(destroyed.length,1);owner.destroy();assert.equal(destroyed.length,2);
});
test('the renderer can read controlled source selection and explicitly refresh shared presentation state',t=>{
 const s=setup(t),applied=[],item={id:'mini',anchor:{type:'region',id:'land'},data:null};
 let hidden=[];
 const owner=unwrap(createNeuralChartsComposition(s.map,(_host,_data,options)=>{
  applied.push(options);
  return {status:'ok',value:{update(_data,options){applied.push(options);return {status:'ok',value:1};},destroy(){}}};
 },[item],{resolve:context=>({data:context.data,options:{selectedPoints:context.selected?['category']:[],hiddenSeriesIds:hidden},mount:{instanceId:'shared'}})}));
 assert.deepEqual(applied.at(-1).selectedPoints,[]);
 s.map.select('land');
 assert.deepEqual(applied.at(-1).selectedPoints,['category']);
 unwrap(s.map.updateOptions({selectedId:'island'}));
 assert.deepEqual(applied.at(-1).selectedPoints,[]);
 hidden=['blue'];
 unwrap(owner.refresh());
 assert.deepEqual(applied.at(-1).hiddenSeriesIds,['blue']);
 assert.equal(s.document.querySelector('[data-map-composition]').getAttribute('data-composition-selected'),'false');
});
test('activating a composed original uses its visible view and respects map interaction policy',t=>{
 const selected=[],s=setup(t,{onPointSelect:point=>selected.push(point.id)});
 const item={id:'mini',anchor:{type:'point',layerId:'cities',id:'city'},data:null};
 const owner=unwrap(createMapComposition(s.map,[item],{mount:s.mount}));
 const activate=s.mounts[0].context.activateSource;
 assert.equal(unwrap(activate()).id,'city');
 assert.deepEqual(selected,['city']);
 unwrap(s.map.updateOptions({interaction:{layers:{cities:{selection:false}}}}));
 assert.equal(activate().status,'invalid');
 assert.deepEqual(selected,['city']);
 unwrap(s.map.setLayerVisibility('cities',false));
 assert.equal(activate().diagnostic.code,'COMPOSITION_SOURCE_UNAVAILABLE');
 unwrap(owner.setItems([{...item,anchor:{type:'coordinate',coordinate:[0,0]}}]));
 assert.equal(s.updates.at(-1).activateSource().diagnostic.code,'COMPOSITION_SOURCE_UNAVAILABLE');
 owner.destroy();
 assert.equal(activate().diagnostic.code,'COMPOSITION_SOURCE_UNAVAILABLE');
});
const vectorSvg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" role="img" aria-labelledby="title description"><title id="title">Original &lt;text&gt;</title><desc id="description">Source measurements</desc><defs><linearGradient id="paint"><stop offset="0" stop-color="#aabbcc"/><stop offset="1" stop-color="#112233"/></linearGradient><clipPath id="clip"><rect width="160" height="160"/></clipPath></defs><path id="shape" d="M0,0 L160,0 L80,160 Z" fill="url(#paint)" clip-path="url(#clip)"/><use href="#shape"/></svg>';
test('composed exports contain vector charts with unique IDs/local references and follow current anchor positions',t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'one',anchor:{type:'point',layerId:'cities',id:'city'},data:null,width:70,height:50},{id:'two',anchor:{type:'pixel',x:70,y:70},data:null}],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})})),before=unwrap(owner.exportSvg());assert(before.includes('data-map-composition-export="one"'));assert(!before.includes('foreignObject'));const parsed=parseHTML(before).document,ids=[...parsed.querySelectorAll('[id]')].map(node=>node.id);assert.equal(ids.length,new Set(ids).size);assert(!before.includes('href="#shape"'));assert(!before.includes('url(#paint)'));assert(before.includes('Original &lt;text&gt;'));const first=parsed.querySelector('[data-map-composition-export="one"] svg'),oldX=Number(first.getAttribute('x'));
 unwrap(s.map.updateOptions({camera:{zoom:1,panX:20,panY:0}}));const next=parseHTML(unwrap(owner.exportSvg())).document;assert.equal(Number(next.querySelector('[data-map-composition-export="one"] svg').getAttribute('x'))-oldX,20);assert.equal(next.querySelectorAll('[data-feature]').length,2);owner.destroy();assert(!s.map.exportSvg().includes('data-map-composition-export'));
});
test('composed vector exports clip root views, shaped insets and overlapping higher inset fields',t=>{
 const s=setup(t,{insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:55,width:40,height:40},shape:'ellipse'},{id:'higher',featureIds:['land'],viewport:{x:60,y:60,width:15,height:15},field:[{x:0,y:0},{x:100,y:0},{x:50,y:100}]}]}),owner=unwrap(createMapComposition(s.map,[{id:'root',anchor:{type:'pixel',x:200,y:200},data:null},{id:'island',anchor:{type:'pixel',viewId:'islands',x:160,y:92},data:null}],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})})),svg=unwrap(owner.exportSvg()),parsed=parseHTML(svg).document;assert(svg.includes('-exclude-0'));assert(svg.includes('-exclude-1'));assert(svg.includes('-field-0'));assert(svg.includes('clip-rule="evenodd"'));assert(parsed.querySelectorAll('[data-map-composition-export]').length>=1);const ellipse=parsed.querySelector('clipPath[id$="-field-0"] path').getAttribute('d').match(/A([\d.e+-]+),([\d.e+-]+)/);assert(Math.abs(Number(ellipse[1])-160)<1e-10);assert(Math.abs(Number(ellipse[2])-92)<1e-10);
});
test('visible custom owners without vector export fail explicitly; unresolved owners do not prevent export',t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'no-export',anchor:{type:'region',id:'land'},data:null}],{mount:s.mount}));assert.throws(()=>s.map.exportSvg(),/COMPOSITION_EXPORT_UNAVAILABLE/);assert.equal(owner.exportSvg().status,'invalid');unwrap(owner.setItems([{id:'missing',anchor:{type:'region',id:'unknown'},data:null}]));assert.equal(owner.exportSvg().status,'ok');
});
test('composed export rejects active markup, external resources, invalid references and oversized SVG',t=>{
 const s=setup(t);let svg=vectorSvg;const owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{mount:()=>({update(){},destroy(){},exportSvg:()=>svg})}));
 const unsafe=['<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>','<svg viewBox="0 0 1 1" onload="alert(1)"/>','<svg viewBox="0 0 1 1"><foreignObject><div>HTML</div></foreignObject></svg>','<svg viewBox="0 0 1 1"><image href="https://external.invalid"/></svg>','<svg viewBox="0 0 1 1"><path fill="url(https://external.invalid)"/></svg>','<svg viewBox="0 0 1 1"><path style="fill:u&#92;72l(https://external.invalid)"/></svg>','<svg viewBox="0 0 1 1" xml:base="https://external.invalid"><path id="a"/><use href="#a"/></svg>','<!DOCTYPE svg [<!ENTITY x SYSTEM "https://external.invalid">]><svg viewBox="0 0 1 1"/>','<svg viewBox="0 0 0 1"/>','<svg viewBox="0 0 1 1"><path id="same"/><path id="same"/></svg>','<svg viewBox="0 0 1 1"><use href="#missing"/></svg>','<svg viewBox="0 0 1 1"><path d="MNaN,0"/></svg>','<svg viewBox="0 0 1 1"><path d="M1e309,0"/></svg>','<svg viewBox="0 0 1 1"><rect width="-1" height="2"/></svg>','<svg viewBox="0 0 1 1"><g transform="matrix(1,0,0,1,Infinity,0)"/></svg>','<svg viewBox="0 0 1 1"/><script/>','x'.repeat(2_000_001)];
 for(svg of unsafe){const result=owner.exportSvg();assert.equal(result.status,'invalid');assert(result.diagnostic.message.includes('UNSAFE_COMPOSITION_SVG'));}svg=vectorSvg;assert.equal(owner.exportSvg().status,'ok');
});
test('image export consumes the same registered vector composition, never a foreignObject screenshot',async t=>{
 const s=setup(t),owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})})),create=s.document.createElement.bind(s.document),priorCreate=URL.createObjectURL,priorRevoke=URL.revokeObjectURL,priorView=s.document.defaultView;let encodedSvg;
 class Image {async decode(){}removeAttribute(){}}
 Object.defineProperty(s.document,'defaultView',{configurable:true,value:{Image,URL,DOMParser:s.window.DOMParser}});URL.createObjectURL=blob=>{encodedSvg=blob;return 'blob:composition-image';};URL.revokeObjectURL=()=>{};s.document.createElement=tag=>tag==='canvas'?{width:0,height:0,getContext:()=>({drawImage(){}}),toBlob(callback,type){callback(new Blob(['encoded'],{type}));}}:create(tag);
 try{const blob=unwrap(await exportMapImage(s.map));assert.equal(blob.type,'image/png');const svg=await encodedSvg.text();assert(svg.includes('data-map-composition-export="mini"'));assert(!svg.includes('foreignObject'));}finally{URL.createObjectURL=priorCreate;URL.revokeObjectURL=priorRevoke;Object.defineProperty(s.document,'defaultView',{configurable:true,value:priorView});owner.destroy();}
});
test('an earlier data subscriber exports fresh chart measurements before the composition render notification',t=>{
 const s=setup(t);let current=0,exported;const owner=unwrap(createNeuralChartsComposition(s.map,(_host,data)=>{current=data.value;return {status:'ok',value:{update(data){current=data.value;return {status:'ok',value:1};},destroy(){},exportSvg:()=>'<svg viewBox="0 0 160 160"><text>'+current+'</text></svg>'}};},[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{resolve:context=>({data:{value:context.source.value},options:{},mount:{instanceId:'fresh-data'}})}));
 unwrap(s.map.updateOptions({onEvent:event=>{if(event.type==='data')exported=s.map.exportSvg();}}));unwrap(s.map.updateOptions({data:[{featureId:'land',value:7}]}));assert.equal(current,7);assert(parseHTML(exported).document.querySelector('[data-map-composition-export="mini"] text').textContent==='7');owner.destroy();
});
test('export recursion and source mutation are rejected without returning mixed snapshots',t=>{
 const s=setup(t);let mutate=false,recursive=false,owner;owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{mount:()=>({update(){},destroy(){},exportSvg(){if(recursive)return s.map.exportSvg();if(mutate)owner.setItems([]);return vectorSvg;}})}));recursive=true;assert(owner.exportSvg().diagnostic.message.includes('COMPOSITION_EXPORT_REENTRANCY'));recursive=false;mutate=true;assert(owner.exportSvg().diagnostic.message.includes('COMPOSITION_EXPORT_MUTATED'));assert.equal(owner.getState().originalCount,0);assert.equal(owner.exportSvg().status,'ok');
});
test('registered compositions serialize below map legends while retaining vector output',t=>{
 const s=setup(t,{showLegend:true}),owner=unwrap(createMapComposition(s.map,[{id:'mini',anchor:{type:'region',id:'land'},data:null}],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})})),svg=unwrap(owner.exportSvg());assert(svg.indexOf('data-map-composition-export')<svg.indexOf('data-map-legend'));assert(!svg.includes('<!--neural-map-export-layers-->'));
});

test('an offset connector stops at the chart edge, follows the anchor, and stays under miniatures',t=>{
 const s=setup(t);
 const item={id:'offset-mini',anchor:{type:'point',layerId:'cities',id:'city'},data:null,
   width:40,height:30,offset:{x:65,y:-20},connector:{stroke:'#345678',strokeWidth:2,opacity:.6,dash:[3,2]}};
 const owner=unwrap(createMapComposition(s.map,[item],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})}));
 const connector=()=>s.document.querySelector('[data-map-composition-connector="offset-mini"]');
 const miniature=s.document.querySelector('[data-map-composition="offset-mini"]');
 const line=connector();
 const root=s.document.querySelector('[data-map-composition-owner]');
 assert(root.firstElementChild.contains(line));
 assert.equal(root.lastElementChild,miniature);
 assert.equal(line.getAttribute('pointer-events'),'none');
 assert.equal(line.getAttribute('aria-hidden'),'true');
 assert.equal(line.getAttribute('stroke-dasharray'),'3 2');
 assert.equal(line.getAttribute('stroke'),'#345678');
 assert.equal(line.getAttribute('opacity'),'0.6');
 assert.equal(Number(line.getAttribute('x2')),Number(miniature.getAttribute('x')));
 const originalX=Number(line.getAttribute('x1'));
 unwrap(s.map.updateOptions({camera:{zoom:1,panX:25,panY:10}}));
 assert.equal(connector(),line);
 assert.equal(Number(line.getAttribute('x1')),originalX+25);

 const svg=unwrap(owner.exportSvg()),parsed=parseHTML(svg).document;
 const exported=parsed.querySelector('[data-map-composition-connector="offset-mini"]');
 for(const name of ['x1','y1','x2','y2','stroke','stroke-width','stroke-dasharray','opacity']){
  assert.equal(exported.getAttribute(name),line.getAttribute(name),name);
 }
 assert(svg.indexOf('data-map-composition-connector')<svg.indexOf('data-map-composition-export'));

 unwrap(s.map.setLayerVisibility('cities',false));
 assert.equal(connector(),null);
 assert(!unwrap(owner.exportSvg()).includes('data-map-composition-connector'));
 unwrap(s.map.setLayerVisibility('cities',true));
 assert.equal(connector(),line);
 unwrap(owner.setItems([{...item,offset:{x:10,y:0}}]));
 assert.equal(connector(),null);
 assert.equal(s.document.querySelector('[data-map-composition="offset-mini"]'),miniature);
 owner.destroy();
 assert.equal(connector(),null);
});

test('the inset connector and exported vector share owning-view coordinates and shaped clips',t=>{
 const s=setup(t,{insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:55,width:40,height:40},shape:'ellipse'}]});
 const item={id:'inset-mini',anchor:{type:'point',layerId:'cities',id:'island-city'},data:null,
   width:38,height:32,offset:{x:49,y:12},connector:{}};
 const owner=unwrap(createMapComposition(s.map,[item],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})}));
 const line=s.document.querySelector('[data-map-composition-connector]');
 assert.equal(line.closest('[data-map-inset]').getAttribute('data-map-inset'),'islands');
 assert.equal(line.closest('[data-map-inset]').style.clipPath,'ellipse(50% 50% at 50% 50%)');
 const inset=s.map.getFrame().insets[0],ratio=(inset.bounds.right-inset.bounds.left)/inset.frame.width;
 const parsed=parseHTML(unwrap(owner.exportSvg())).document,vector=parsed.querySelector('[data-map-composition-connector]');
 assert(vector.parentElement.getAttribute('clip-path').includes('-field-0)'));
 for(const [dimension,edge] of [['x','left'],['y','top']])for(const end of [1,2]){
  const field=dimension+end,rootValue=inset.bounds[edge]+Number(line.getAttribute(field))*ratio;
  assert(Math.abs(rootValue-Number(vector.getAttribute(field)))<1e-8,field);
 }
 const mainCamera=s.map.getFrame().camera;
 s.map.zoomBy(1.2,'islands');
 assert.equal(s.map.getFrame().camera,mainCamera);
 assert.equal(s.document.querySelector('[data-map-composition-connector]'),line);
});

test('connector styles are bounded snapshots and invalid replacements leave the accepted chart unchanged',t=>{
 const s=setup(t),dash=[4,2],style={stroke:'#556677',dash};
 const item={id:'link',anchor:{type:'pixel',x:90,y:80},width:25,height:25,offset:{x:40,y:0},data:null,connector:style};
 const owner=unwrap(createMapComposition(s.map,[item],{mount:s.mount}));
 const line=s.document.querySelector('[data-map-composition-connector]');
 assert(line.closest('[data-map-screen-annotations]'));
 dash[0]=100;
 style.stroke='#112233';
 unwrap(owner.refresh());
 assert.equal(line.getAttribute('stroke-dasharray'),'4 2');
 assert.equal(line.getAttribute('stroke'),'#556677');
 let reads=0;
 const unsafe={get stroke(){reads++;return '#000000';}};
 for(const connector of [unsafe,true,{stroke:'url(https://example.invalid)'},{strokeWidth:Infinity},{dash:[,2]},{opacity:2}]){
  assert.equal(owner.setItems([{...item,connector}]).diagnostic.code,'INVALID_COMPOSITION_CONNECTOR');
  assert.equal(s.document.querySelector('[data-map-composition-connector]'),line);
 }
 assert.equal(reads,0);
 unwrap(owner.setItems([{...item,connector:false}]));
 assert.equal(s.document.querySelector('[data-map-composition-connector]'),null);
});

test('stable chart order does not detach focusable hosts during a redraw',t=>{
  const s=setup(t);
  const items=['land','island'].map(id=>({id,anchor:{type:'region',id},data:null}));
  const owner=unwrap(createMapComposition(s.map,items,{mount:s.mount}));
  const group=s.document.querySelector('[data-map-composition-owner]');
  const append=group.append.bind(group);
  let moves=0;
  group.append=(...nodes)=>{moves+=nodes.length;append(...nodes);};
  unwrap(owner.setItems(items));
  assert.equal(moves,0);
  unwrap(owner.setItems([...items].reverse()));
  assert.deepEqual([...group.querySelectorAll('[data-map-composition]')].map(n=>n.getAttribute('data-map-composition')),['island','land']);
  assert.equal(s.mounts.length,2);
});

test('opt-in margins constrain the rectangle and exported leader without pinning hidden anchors',t=>{
 const s=setup(t),{width}=s.map.getFrame();
 const item={id:'constrained',anchor:{type:'pixel',x:width-140,y:65},width:80,height:70,
   offset:{x:140,y:-55},edgePadding:12,data:null,connector:{}};
 const owner=unwrap(createMapComposition(s.map,[item],{mount:()=>({update(){},destroy(){},exportSvg:()=>vectorSvg})}));
 const node=s.document.querySelector('[data-map-composition]'),line=s.document.querySelector('[data-map-composition-connector]');
 assert.equal(+node.getAttribute('x'),width-92);
 assert.equal(+node.getAttribute('y'),12);
 assert.equal(+line.getAttribute('x2'),width-92);
 assert.equal(parseHTML(unwrap(owner.exportSvg())).document.querySelector('[data-map-composition-connector]').getAttribute('y2'),line.getAttribute('y2'));
 for(const edgePadding of [-1,Infinity,NaN])assert.equal(owner.setItems([{...item,edgePadding}]).status,'invalid');
 unwrap(owner.setItems([{...item,anchor:{...item.anchor,x:width+10}}]));
 assert.equal(owner.getState().visibleCount,0);
 assert.equal(node.getAttribute('display'),'none');
 assert(!unwrap(owner.exportSvg()).includes('data-map-composition-export'));
 unwrap(owner.setItems([{...item,edgePadding:undefined}]));
 assert.equal(+node.getAttribute('y'),-25);
 assert.equal(node.getAttribute('display'),null);
});
test('compact square radial charts fit the centered SVG, preserving full card mode',t=>{
 const s=setup(t),items=[{id:'plot',anchor:{type:'pixel',x:60,y:60},data:{type:'donut'},width:70,height:70}];
 let surface,legend=false;
 const createChart=(element,data,options)=>{
   surface=element;
   assert.equal(options.width,320);
   const card=s.document.createElement('section'),plot=s.document.createElementNS('http://www.w3.org/2000/svg','svg');
   card.setAttribute('data-nc-web','');
   plot.setAttribute('viewBox','0 0 280 280');
   Object.defineProperty(plot,'viewBox',{value:{baseVal:{width:280,height:280}}});
   plot.style.width='280px';
   card.append(plot);element.append(card);
   return {status:'ok',value:{update:()=>({status:'ok'}),destroy(){}}};
 };
 const owner=unwrap(createNeuralChartsComposition(s.map,createChart,items,{resolve:context=>({data:context.data,options:{legend:{visible:legend}},mount:{instanceId:'test'}})}));
 assert.equal(surface.style.transform,'scale(0.25)');
 assert.equal(surface.style.left,'-5px');
 assert.equal(surface.style.top,'0px');
 legend=true;unwrap(owner.setItems(items));
 assert.equal(surface.style.transform,'scale(0.4375)');
});

test('radial leaders meet the painted circumference in the live map and SVG, including a clamped position',t=>{
 const s=setup(t),{width}=s.map.getFrame(),item={id:'circle',data:null,anchor:{type:'pixel',x:width-140,y:150},
   width:96,height:96,edgePadding:8,offset:{x:130,y:-80},connector:{}};
 let radius=39;
 const owner=unwrap(createMapComposition(s.map,[item],{mount:()=>({get connectorRadius(){return radius;},update(){},destroy(){},exportSvg:()=>vectorSvg})}));
 const verify=()=>{
   const node=s.document.querySelector('[data-map-composition]'),cx=+node.getAttribute('x')+48,cy=+node.getAttribute('y')+48;
   for(const doc of [s.document,parseHTML(unwrap(owner.exportSvg())).document]){
     const line=doc.querySelector('[data-map-composition-connector]');
     assert.equal(+line.getAttribute('x1'),item.anchor.x);
     assert.equal(+line.getAttribute('y1'),item.anchor.y);
     const dx=+line.getAttribute('x2')-cx,dy=+line.getAttribute('y2')-cy;
     assert(Math.abs(Math.hypot(dx,dy)-radius)<1e-8);
     assert(Math.abs(dx*(item.anchor.y-cy)-dy*(item.anchor.x-cx))<1e-8);
   }
 };
 verify();radius=26;unwrap(owner.refresh());verify();
 unwrap(owner.setItems([{...item,offset:{x:10,y:15}}]));
 assert.equal(s.document.querySelector('[data-map-composition-connector]'),null);
});
