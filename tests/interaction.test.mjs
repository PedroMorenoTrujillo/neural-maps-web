import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,prepareAreaLayer,prepareTileLayer,prepareRouteLayer,prepareAnnotationLayer,createMap,createMapSelection,createMapAccessibility,createPointEditor} from '../dist/index.js';
import {queryMapItems,sourceCoordinateToPixel,getMapPoint} from '@neural-maps/core';
import {resolveMapInteraction,queryInteractionItems,interactionCursor} from '../dist/interaction.js';
import {querySharedTooltip} from '../dist/shared-tooltip.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Original fixture',url:'local:',license:'Test',version:'1',attribution:'Authored geometry'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Original land'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'island',properties:{name:'Original island'},geometry:{type:'Polygon',coordinates:[ring(40)]}}]},{source}));
const points=id=>ok(preparePointLayer([{id:id+'-point',name:id+' original',coordinate:[0,0],value:0}],{id}));
function mount(options={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=ok(createMap(host,data,{width:800,height:500,projection:'equirectangular',pointRenderer:'svg',...options}));return {map,host,document,window,get surface(){return host.querySelector('.nm-map-surface');},get tooltip(){return host.querySelector('[role="tooltip"]');}};}
function fire(s,target,type,extra={}){const e=new s.window.Event(type,{bubbles:true,cancelable:true});Object.assign(e,extra);target.dispatchEvent(e);return e;}
const item=(s,selector)=>{const element=s.host.querySelector(selector);assert(element,'Missing '+selector);return element;};
const move=(s,target,p)=>fire(s,target,'pointermove',{pointerType:'mouse',clientX:p.x,clientY:p.y});
const click=(s,target,p)=>fire(s,target,'click',p?{clientX:p.x,clientY:p.y}:{});
const key=(s,target,value)=>fire(s,target,'keydown',{key:value});

test('interaction defaults and restrictive inheritance retain independent capabilities and safe cursor overrides',()=>{
  assert.deepEqual(ok(resolveMapInteraction(undefined)),{tracking:true,tooltip:true,hover:true,selection:true,cursor:undefined});
  const config={selection:false,cursor:'grab',regions:{hover:false,cursor:'crosshair'},layers:{points:{selection:true,cursor:'cell'}}};
  assert.equal(ok(resolveMapInteraction(config,{kind:'point',layerId:'points'})).selection,false);assert.equal(ok(resolveMapInteraction(config,{kind:'point',layerId:'points'})).cursor,'cell');assert.equal(ok(resolveMapInteraction(config,{kind:'region'})).hover,false);assert.equal(ok(resolveMapInteraction(config,{kind:'region'})).tooltip,true);
  const disabled=ok(resolveMapInteraction({tracking:false,layers:{points:{tracking:true,tooltip:true,selection:true}}},{kind:'point',layerId:'points'}));assert.equal(disabled.tracking,false);assert.equal(disabled.tooltip,false);assert.equal(disabled.selection,false);
  const literal=JSON.parse('{"layers":{"__proto__":{"tracking":false},"constructor":{"selection":false}}}');assert.equal(ok(resolveMapInteraction(literal,{kind:'point',layerId:'__proto__'})).tracking,false);assert.equal(ok(resolveMapInteraction(literal,{kind:'route',layerId:'constructor'})).selection,false);assert.equal(ok(resolveMapInteraction({layers:{}},{kind:'point',layerId:'toString'})).tracking,true);
});

test('invalid policies fail before accepting source, options or any replacement scene',()=>{
  const s=mount(),before=s.map.getFrame(),coast=item(s,'[data-feature="land"]');
  for(const interaction of [{tracking:'false'},{cursor:'url(https://example.test/cursor)'},{cursor:'pointer;display:none'},{regions:false},{layers:{x:{unknown:true}}},{layers:{'':{tracking:false}}},{extra:true},{onClick:()=>{}},{layers:Object.fromEntries(Array.from({length:1001},(_,i)=>['layer'+i,{}]))}]){const result=s.map.updateOptions({interaction});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'INVALID_MAP_INTERACTION');assert.strictEqual(s.map.getFrame(),before);assert.strictEqual(item(s,'[data-feature="land"]'),coast);}
  let calls=0;const interaction={};Object.defineProperty(interaction,'tracking',{enumerable:true,get(){calls++;throw Error('No accessor');}});assert.equal(s.map.updateOptions({interaction}).status,'invalid');assert.equal(calls,0);s.map.destroy();
});

test('tracking false suppresses object mouse, keyboard, hover and tooltip while pure Core picking remains available',()=>{
  const selections=[],hovers=[],events=[],s=mount({interaction:{tracking:false},onSelect:feature=>selections.push(feature?.id),onHover:context=>hovers.push(context),onEvent:event=>events.push(event)}),coast=item(s,'[data-feature="land"]'),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]);
  const original=JSON.stringify(s.map.getData()),before=s.map.getFrame().baseFeatures.find(f=>f.id==='land');move(s,coast,p);click(s,coast,p);key(s,coast,'Enter');key(s,coast,' ');key(s,s.surface,'Home');key(s,s.surface,'Enter');
  assert.deepEqual(selections,[]);assert.deepEqual(hovers,[]);assert.equal(s.tooltip.style.display,'none');assert(events.filter(e=>e.type==='pointer').every(e=>e.item===undefined));assert.equal(events.filter(e=>e.type==='selection').length,0);
  assert.equal(ok(queryMapItems(s.map.getFrame(),p.x,p.y,{kinds:['region']})).items[0].id,'land');assert.equal(JSON.stringify(s.map.getData()),original);assert.equal(s.map.getFrame().baseFeatures.find(f=>f.id==='land').color,before.color);s.map.select('land');assert.deepEqual(selections,['land']);s.map.destroy();
});

test('an untracked top point layer passes pointer input to the actual eligible layer underneath',()=>{
  const selected=[],events=[],s=mount({pointLayers:[points('under'),points('over')],interaction:{layers:{over:{tracking:false}}},onPointSelect:point=>selected.push(point.id),onEvent:event=>events.push(event)}),over=item(s,'[data-layer="over"][data-point]'),p=getMapPoint(s.map.getFrame(),'over','over-point');move(s,over,p);click(s,over,p);
  assert.deepEqual(selected,['under-point']);assert.equal(events.filter(e=>e.type==='pointer').at(-1).item.id,'under-point');assert.equal(s.tooltip.textContent,'under original · 0');assert.equal(ok(queryMapItems(s.map.getFrame(),p.x,p.y,{kinds:['point'],maxItems:1})).items[0].id,'over-point');
  ok(s.map.setLayerVisibility('under',false));click(s,item(s,'[data-layer="over"][data-point]'),p);assert.deepEqual(selected,['under-point']);assert(s.host.querySelector('[data-layer="over"][data-point]'));s.map.destroy();
});

test('selection false retains hover, tooltip and actual pointer context without native selection events',()=>{
  const selected=[],hover=[],events=[],s=mount({interaction:{selection:false},onSelect:feature=>selected.push(feature?.id),onHover:item=>hover.push(item?.id),onEvent:event=>events.push(event)}),coast=item(s,'[data-feature="land"]'),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]);move(s,coast,p);click(s,coast,p);key(s,coast,'Enter');assert.deepEqual(selected,[]);assert.deepEqual(hover,['land']);assert.notEqual(s.tooltip.style.display,'none');assert.equal(events.filter(e=>e.type==='selection').length,0);assert.equal(events.filter(e=>e.type==='pointer').at(-1).item.id,'land');s.map.select('land');assert.deepEqual(selected,['land']);s.map.destroy();
});

test('hover and tooltip switches are independent from selection and clear prior visual hover safely',()=>{
  const hovers=[],selected=[],s=mount({appearance:{regions:{states:{hover:{fill:'#112233'}}}},onHover:item=>hovers.push(item?.id),onSelect:feature=>selected.push(feature?.id)}),coast=item(s,'[data-feature="land"]'),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]);move(s,coast,p);assert.equal(coast.getAttribute('fill'),'#112233');ok(s.map.updateOptions({interaction:{regions:{hover:false,tooltip:false}}}));assert.notEqual(item(s,'[data-feature="land"]').getAttribute('fill'),'#112233');move(s,item(s,'[data-feature="land"]'),p);click(s,item(s,'[data-feature="land"]'),p);assert.deepEqual(hovers,['land',undefined]);assert.deepEqual(selected,['land']);assert.equal(s.tooltip.style.display,'none');s.map.destroy();
});

test('shared tooltips exclude disabled layers before maxItems and leave public pure queries independent',()=>{
  const layers=Array.from({length:20},(_,i)=>points('layer'+i)),policies=Object.fromEntries(layers.slice(1).map(layer=>[layer.id,{tooltip:false}])),contexts=[],s=mount({pointLayers:layers,interaction:{regions:{tooltip:false},layers:policies},tooltip:{shared:{kinds:['point'],maxItems:1},sharedFormatter:context=>{contexts.push(context);return context.items.map(item=>item.id).join(',');}}}),p=getMapPoint(s.map.getFrame(),'layer19','layer19-point');move(s,item(s,'[data-layer="layer19"][data-point]'),p);assert.equal(s.tooltip.textContent,'layer0-point');assert.deepEqual(contexts.at(-1).items.map(item=>item.id),['layer0-point']);assert.equal(contexts.at(-1).truncated,false);assert.equal(ok(querySharedTooltip(s.map.getFrame(),p.x,p.y,{kinds:['point'],maxItems:1})).items[0].id,'layer19-point');
  ok(s.map.updateOptions({interaction:{regions:{tooltip:false},layers:{layer0:{tooltip:false}}},tooltip:{shared:{kinds:['point'],maxItems:1,excludeLayers:['layer19']},sharedFormatter:context=>context.items[0].id}}));move(s,item(s,'[data-layer="layer19"][data-point]'),p);assert.equal(s.tooltip.textContent,'layer18-point');s.map.destroy();
});

test('all source families respect layer/group selection policy for native Enter, Space and clicks',()=>{
  const selected=[],area=ok(prepareAreaLayer(data,{id:'areas'})),tile=ok(prepareTileLayer([{id:'tile',x:0,y:0,value:0}],{id:'tiles',source})),route=ok(prepareRouteLayer([{id:'route',coordinates:[[-2,0],[2,0]],value:0}],{id:'routes'})),s=mount({pointLayers:[points('points')],areaLayers:[area],tileLayers:[tile],routeLayers:[route],markers:[{id:'marker',name:'Marker',coordinate:[0,0]}],interaction:{selection:false},onSelect:()=>selected.push('region'),onAreaSelect:()=>selected.push('area'),onTileSelect:()=>selected.push('tile'),onRouteSelect:()=>selected.push('route'),onPointSelect:()=>selected.push('point'),onMarkerSelect:()=>selected.push('marker')});
  const selectors=['[data-feature="land"]','[data-area="land"]','[data-tile="tile"]','[data-route="route"]','[data-point="points-point"]','[data-marker="marker"]'];for(const selector of selectors){const element=item(s,selector);key(s,element,'Enter');key(s,element,' ');click(s,element);}assert.deepEqual(selected,[]);ok(s.map.updateOptions({interaction:undefined}));for(const selector of selectors)key(s,item(s,selector),'Enter');assert.deepEqual(selected,['region','area','tile','route','point','marker']);s.map.destroy();
});

test('native point keyboard traversal skips untracked layers while camera keyboard navigation remains available',()=>{
  const selected=[],s=mount({pointLayers:[points('under'),points('over')],interaction:{regions:{selection:false},layers:{over:{tracking:false}}},onPointSelect:point=>selected.push(point.id)});key(s,s.surface,']');assert(s.tooltip.textContent.includes('under original'));key(s,s.surface,'Enter');assert.deepEqual(selected,['under-point']);const initial=s.map.getFrame().camera.zoom;key(s,s.surface,'+');assert(s.map.getFrame().camera.zoom>initial);key(s,s.surface,'Home');assert.equal(s.map.captureState().selectedId,null);s.map.destroy();
});

test('selection owner does not bypass native policy but explicit owner and map APIs retain application authority',async()=>{
  const s=mount({pointLayers:[points('points')],selectedId:null,selectedArea:null,interaction:{selection:false}}),owner=ok(createMapSelection(s.map,{mode:'multiple'}));click(s,item(s,'[data-point="points-point"]'));key(s,item(s,'[data-feature="land"]'),'Enter');assert.deepEqual(owner.getState().selected,[]);ok(owner.select({kind:'point',layerId:'points',id:'points-point'}));assert.equal(owner.getState().selected[0].id,'points-point');await Promise.resolve();s.map.select('land');assert.deepEqual(owner.getState().selected.map(item=>item.id),['points-point','land']);owner.destroy();s.map.destroy();
});

test('annotation shortcuts and native callbacks obey tracking without changing explicit annotation selection',()=>{
  const annotation=ok(prepareAnnotationLayer([{id:'note',kind:'label',anchor:{type:'pixel',x:30,y:30},text:'Note',interactive:true}],{id:'notes'})),calls=[],s=mount({selectedId:null,selectedArea:null,annotationLayers:[annotation],interaction:{layers:{notes:{tracking:false}}},onAnnotationSelect:item=>calls.push(item.id)}),owner=ok(createMapSelection(s.map,{mode:'multiple'}));click(s,item(s,'[data-annotation="note"]'));key(s,item(s,'[data-annotation="note"]'),'Enter');assert.deepEqual(calls,[]);assert.deepEqual(owner.getState().selected,[]);ok(owner.select({kind:'annotation',layerId:'notes',id:'note'}));assert.equal(owner.getState().selected[0].id,'note');owner.destroy();s.map.destroy();
});

test('accessible explorer keeps source information and focus while gating user activation including custom callbacks',()=>{
  const calls=[],s=mount({interaction:{tracking:false}}),owner=ok(createMapAccessibility(s.map,{onActivate:item=>calls.push(item.id)}));ok(owner.focusItem({kind:'region',id:'land'}));const button=owner.getElement().querySelector('[data-map-a11y-id="land"]');assert(button.textContent.includes('Original land'));click(s,button);key(s,button,'Enter');assert.deepEqual(calls,[]);assert.equal(owner.getState().active.id,'land');ok(s.map.updateOptions({interaction:undefined}));const next=owner.getElement().querySelector('[data-map-a11y-id="land"]');click(s,next);assert.deepEqual(calls,['land']);owner.destroy();s.map.destroy();
});

test('inset pointer hit, keyboard and policy filtering retain the original owning view',()=>{
  const under=ok(preparePointLayer([{id:'under-island',coordinate:[45,0],value:0}],{id:'under'})),over=ok(preparePointLayer([{id:'over-island',coordinate:[45,0],value:0}],{id:'over'})),calls=[],events=[],s=mount({pointLayers:[under,over],interaction:{layers:{over:{tracking:false}}},insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:45,width:40,height:40}}],onPointSelect:point=>calls.push([point.id,point.viewId]),onEvent:event=>events.push(event)}),p=getMapPoint(s.map.getFrame(),'over','over-island','islands'),target=item(s,'[data-map-inset="islands"] [data-layer="over"][data-point]');move(s,target,p);click(s,target,p);assert.deepEqual(calls,[['under-island','islands']]);assert.equal(events.filter(event=>event.type==='pointer').at(-1).viewId,'islands');assert.equal(events.filter(event=>event.type==='pointer').at(-1).item.viewId,'islands');key(s,target,'Enter');assert.equal(calls.length,1);s.map.destroy();
});

test('cursor leases preserve external values and priorities on policy removal, source replacement and destroy',()=>{
  const s=mount(),surface=s.surface,native=surface.style;let priority='';const wrapper={getPropertyValue:key=>native.getPropertyValue(key),getPropertyPriority:key=>key==='cursor'?priority:'',setProperty(key,value,next=''){if(key==='cursor')priority=next;native.setProperty(key,value);},removeProperty(key){if(key==='cursor')priority='';return native.removeProperty(key);}};Object.defineProperty(surface,'style',{configurable:true,value:wrapper});wrapper.setProperty('cursor','help','important');
  ok(s.map.updateOptions({interaction:{cursor:'crosshair'}}));assert.equal(native.getPropertyValue('cursor'),'crosshair');assert.equal(priority,'important');wrapper.setProperty('cursor','wait','important');ok(s.map.updateOptions({title:'External render'}));assert.equal(native.getPropertyValue('cursor'),'crosshair');ok(s.map.updateOptions({interaction:undefined}));assert.equal(native.getPropertyValue('cursor'),'wait');assert.equal(priority,'important');ok(s.map.updateOptions({interaction:{cursor:'cell'}}));const replacement=ok(prepareMap({type:'FeatureCollection',features:[]},{source}));ok(s.map.update(replacement,{interaction:{cursor:'grab'}}));assert.equal(native.getPropertyValue('cursor'),'grab');s.map.destroy();assert.equal(native.getPropertyValue('cursor'),'wait');assert.equal(priority,'important');
});

test('direct cursor lease never restores over a later external change',()=>{
  const {document}=parseHTML('<html><body><div></div></body></html>'),element=document.querySelector('div'),lease=interactionCursor(element);element.style.cursor='help';lease.set('crosshair');element.style.cursor='wait';lease.release();assert.equal(element.style.cursor,'wait');lease.set('grab');lease.release();assert.equal(element.style.cursor,'wait');
});

test('pointer observers that replace policy or source cannot activate stale source identities',()=>{
  const calls=[],events=[];let s,replace=true;s=mount({onSelect:feature=>calls.push(feature?.id),onEvent:event=>{events.push(event);if(replace&&event.type==='pointer'&&event.action==='activate'){replace=false;ok(s.map.updateOptions({interaction:{tracking:false}}));}}});click(s,item(s,'[data-feature="land"]'));assert.deepEqual(calls,[]);assert.equal(events.filter(e=>e.type==='selection').length,0);ok(s.map.updateOptions({interaction:undefined,onEvent:event=>{if(event.type==='pointer'&&event.action==='activate')ok(s.map.update(ok(prepareMap({type:'FeatureCollection',features:[]},{source})),{}));}}));click(s,item(s,'[data-feature="land"]'));assert.deepEqual(calls,[]);assert.equal(s.map.getData().features.length,0);s.map.destroy();
});

test('interaction callback exceptions report safely and subsequent input still paints and emits real selection events',()=>{
  const errors=[],events=[],s=mount({onHover(){throw Error('Hover');},onSelect(){throw Error('Select');},onEvent:event=>events.push(event),onEventError:error=>errors.push(error)}),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]),coast=item(s,'[data-feature="land"]');assert.doesNotThrow(()=>move(s,coast,p));assert.equal(s.surface.style.cursor,'pointer');assert.doesNotThrow(()=>click(s,coast,p));assert.equal(s.map.captureState().selectedId,'land');assert.equal(events.filter(e=>e.type==='selection').at(-1).item.id,'land');assert.equal(errors.length,2);assert(errors.every(e=>e.code==='EVENT_LISTENER_FAILED'));s.map.destroy();
});

test('tracking false leaves touch pan and pinch on the map active',()=>{
  const s=mount({interaction:{tracking:false}}),surface=s.surface;surface.setPointerCapture=()=>{};surface.hasPointerCapture=()=>false;const pointer=(target,type,id,x,y)=>fire(s,target,type,{pointerId:id,pointerType:'touch',button:0,clientX:x,clientY:y});pointer(surface,'pointerdown',1,200,200);pointer(s.window,'pointermove',1,230,220);pointer(s.window,'pointerup',1,230,220);assert.equal(s.map.getFrame().camera.panX,30);assert.equal(s.map.getFrame().camera.panY,20);pointer(surface,'pointerdown',2,200,200);pointer(surface,'pointerdown',3,300,200);pointer(s.window,'pointermove',3,400,200);pointer(s.window,'pointerup',2,200,200);pointer(s.window,'pointerup',3,400,200);assert.equal(s.map.getFrame().camera.zoom,2);s.map.destroy();
});

test('point editor honors tracking false while selection false still permits explicit opt-in editing',()=>{
  for(const interaction of [{tracking:false},{selection:false}]){
    const committed=[],s=mount({pointLayers:[points('points')],interaction}),editor=ok(createPointEditor(s.map,{onCommit:proposal=>committed.push(proposal)})),p=getMapPoint(s.map.getFrame(),'points','points-point'),target=s.map.getElement();
    const pointer=(node,type,x,y)=>fire(s,node,type,{pointerId:1,pointerType:'mouse',button:0,clientX:x,clientY:y});pointer(target,'pointerdown',p.x,p.y);pointer(s.window,'pointermove',p.x+12,p.y+8);pointer(s.window,'pointerup',p.x+12,p.y+8);assert.equal(committed.length,interaction.tracking===false?0:1);editor.destroy();s.map.destroy();
  }
});

test('an untracked annotation passes coordinate pointer input to real underlying geography without selecting the annotation',()=>{
  const annotation=ok(prepareAnnotationLayer([{id:'note',kind:'label',anchor:{type:'coordinate',coordinate:[0,0]},text:'Note',interactive:true}],{id:'notes'})),notes=[],regions=[],s=mount({selectedId:null,selectedArea:null,annotationLayers:[annotation],interaction:{layers:{notes:{tracking:false}}},onAnnotationSelect:item=>notes.push(item.id),onSelect:feature=>regions.push(feature?.id)}),owner=ok(createMapSelection(s.map,{mode:'multiple'})),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]);click(s,item(s,'[data-annotation="note"]'),p);assert.deepEqual(notes,[]);assert.deepEqual(regions,['land']);assert.deepEqual(owner.getState().selected.map(item=>[item.kind,item.id]),[['region','land']]);owner.destroy();s.map.destroy();
});

test('hover-disabled regions do not receive inactive styling from a different tracked source',()=>{
  const area=ok(prepareAreaLayer(data,{id:'areas'})),s=mount({areaLayers:[area],interaction:{regions:{hover:false}},appearance:{regions:{states:{hover:{fill:'#123456'},inactive:{opacity:.2}}}}}),p=sourceCoordinateToPixel(s.map.getFrame(),[0,0]);move(s,item(s,'[data-area="land"]'),p);assert.equal(item(s,'[data-area="land"]').getAttribute('data-region-state'),'hover');assert.equal(item(s,'[data-feature="land"]').getAttribute('data-region-state'),'normal');assert.equal(item(s,'[data-feature="land"]').getAttribute('opacity'),'1');s.map.destroy();
});

test('combined shared-tooltip exclusion budgets are rejected before a replacement scene is accepted',()=>{
  const s=mount(),frame=s.map.getFrame(),coast=item(s,'[data-feature="land"]'),layers=Object.fromEntries(Array.from({length:1000},(_,i)=>['disabled-'+i,{tooltip:false}]));
  const result=s.map.updateOptions({interaction:{layers},tooltip:{shared:{excludeLayers:['additional']}}});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'INVALID_MAP_INTERACTION');assert.strictEqual(s.map.getFrame(),frame);assert.strictEqual(item(s,'[data-feature="land"]'),coast);s.map.destroy();
});

test('source replacement inside a selection callback cannot emit a selection for the old geometry',()=>{
  const replacement=ok(prepareMap({type:'FeatureCollection',features:[]},{source})),events=[];let s;s=mount({onSelect(){ok(s.map.update(replacement,{}));}});s.map.subscribe(event=>events.push(event));click(s,item(s,'[data-feature="land"]'));assert.strictEqual(s.map.getData(),replacement);assert.equal(events.filter(event=>event.type==='selection').length,0);assert.equal(s.map.captureState().selectedId,null);s.map.destroy();
});

test('a callback that disables its layer before native selection dispatch cannot accidentally select through another owner',()=>{
  let s;const events=[];s=mount({selectedId:null,selectedArea:null,pointLayers:[points('points')],onPointSelect(){ok(s.map.updateOptions({interaction:{layers:{points:{selection:false}}}}));}});s.map.subscribe(event=>events.push(event));const owner=ok(createMapSelection(s.map,{mode:'multiple'}));click(s,item(s,'[data-point="points-point"]'));assert.deepEqual(owner.getState().selected,[]);assert.equal(events.filter(event=>event.type==='selection').length,0);owner.destroy();s.map.destroy();
});
