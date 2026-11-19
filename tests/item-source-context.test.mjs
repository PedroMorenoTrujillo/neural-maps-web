import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {createMap,prepareMap,preparePointLayer,prepareAreaLayer,prepareTileLayer,prepareFlowLayer,planWebMap,querySharedTooltip} from '../dist/index.js';
import {getMapPoint,getVisiblePointAt,queryMapItems,sourceCoordinateToPixel} from '@neural-maps/core';
import {pointItem,regionItem,tileItem,markerItem,routeItem,originalItemContext} from '../dist/items.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Authored synthetic context fixture',url:'local:',license:'Test',version:'1',attribution:'Synthetic only'},feature=(id,x)=>({type:'Feature',id,properties:{name:id,value:999},geometry:{type:'Polygon',coordinates:[[[x-10,-10],[x+10,-10],[x+10,10],[x-10,10],[x-10,-10]]]}}),data=ok(prepareMap({type:'FeatureCollection',features:[feature('land',0),feature('island',50)]},{source}));
const cases=[['zero',0,'value'],['null',null,'null'],['absent',undefined,'absent']],rows=()=>cases.flatMap(([id,value])=>[{id,coordinate:[0,0],...(value===undefined?{}:{value})},{id:'inset-'+id,coordinate:[50,0],...(value===undefined?{}:{value})}]);
function mount(t,options={}){const {document,window}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host'),hover=[],formatted=[],map=ok(createMap(host,data,{width:800,height:460,projection:'equirectangular',onHover:c=>hover.push(c),tooltip:{formatter:c=>{formatted.push(c);return c.name;}},...options}));t.after(()=>map.destroy());return {document,window,host,map,hover,formatted,surface:host.querySelector('.nm-map-surface'),tip:host.querySelector('[role="tooltip"]')};}
function fire(s,target,type,p,extra={}){const e=new s.window.Event(type,{bubbles:true,cancelable:true});Object.assign(e,p?{clientX:p.x,clientY:p.y,pointerType:'mouse',...extra}:extra);target.dispatchEvent(e);}
function contract(c,value,availability,aggregate=false){assert(c);assert.equal(c.value,value??null);assert.equal(c.sourceValue,aggregate?undefined:value);assert.equal(c.availability,availability);assert.equal(c.aggregate,aggregate);for(const key of ['value','sourceValue','availability','aggregate'])assert(Object.hasOwn(c,key),key);assert(Object.isFrozen(c));}

test('point and bubble focus, pointer, tap and onHover expose identical authoritative states in root and inset',t=>{
 for(const type of ['point','bubble'])for(const [state,value,availability]of cases){const layer=ok(preparePointLayer(rows().filter(row=>row.id===state||row.id==='inset-'+state),{id:type,type,radius:18,minRadius:18,maxRadius:18})),s=mount(t,{pointLayers:[layer],pointRenderer:'svg',insets:[{id:'detail',featureIds:['island'],viewport:{x:55,y:55,width:40,height:40}}]});
  for(const viewId of ['main','detail']){const id=viewId==='main'?state:'inset-'+state,p=getMapPoint(s.map.getFrame(),type,id,viewId),target=s.host.querySelector('[data-point="'+id+'"]');if(!target){assert.equal(type,'bubble');assert.notEqual(availability,'value');contract(pointItem(p,type,viewId,s.map.captureState().options),value,availability);fire(s,viewId==='main'?s.surface:s.host.querySelector('[data-map-inset="detail"]'),'keydown',undefined,{key:']'});contract(s.formatted.at(-1),value,availability);contract(s.hover.at(-1),value,availability);continue;}fire(s,target,'focusin');contract(s.formatted.at(-1),value,availability);contract(s.hover.at(-1),value,availability);assert.equal(s.formatted.at(-1).kind,type);assert.equal(s.formatted.at(-1).viewId,viewId);fire(s,target,'focusout');fire(s,s.surface,'pointermove',p);contract(s.formatted.at(-1),value,availability);contract(s.hover.at(-1),value,availability);fire(s,s.surface,'pointerleave');fire(s,target,'click',p,{pointerType:'touch'});contract(s.formatted.at(-1),value,availability);contract(s.hover.at(-1),value,availability);}
  assert.equal(Object.hasOwn(layer.points.find(row=>row.id===state),'value'),true);if(state==='absent')assert.equal(layer.points.find(row=>row.id===state).value,null);
 }
});
test('keyboard cursor publishes source-aware onHover and formatter contexts; programmatic source snapshots replace same IDs without stale flags',t=>{
 const old=ok(preparePointLayer(cases.map(([id,value])=>({id,coordinate:[0,0],...(value===undefined?{}:{value})})),{id:'points'})),s=mount(t,{pointLayers:[old]}),snapshot=s.map.captureState();
 for(const [,value,availability]of cases){fire(s,s.surface,'keydown',undefined,{key:']'});contract(s.formatted.at(-1),value,availability);contract(s.hover.at(-1),value,availability);}
 const next=ok(preparePointLayer([{id:'zero',coordinate:[0,0]}],{id:'points'}));ok(s.map.updateOptions({pointLayers:[next]}));fire(s,s.host.querySelector('[data-point="zero"]'),'focusin');contract(s.formatted.at(-1),undefined,'absent');contract(s.hover.at(-1),undefined,'absent');ok(s.map.restoreState(snapshot));fire(s,s.host.querySelector('[data-point="zero"]'),'focusin');contract(s.formatted.at(-1),0,'value');contract(s.hover.at(-1),0,'value');assert.equal(s.map.captureState().options.pointLayers[0],old);
});
test('source features and areas use applied measurements, never arbitrary properties.value',t=>{
 for(const [,value,availability]of cases){const measurements=value===undefined?[]:[{featureId:'land',value}],area=ok(prepareAreaLayer(data,{id:'area',data:measurements})),s=mount(t,{data:measurements,areaLayers:[area]});for(const selector of ['[data-feature="land"]','[data-area="land"]']){fire(s,s.host.querySelector(selector),'focusin');contract(s.formatted.at(-1),value,availability);assert.equal(s.formatted.at(-1).feature.properties.value,999);}contract(regionItem(s.map.getFrame().baseFeatures.find(f=>f.id==='land')),value,availability);}
});
test('tiles retain supported zero/null states, markers zero/absence and routes never claim their visual fallback as a source',t=>{
 const tile=ok(prepareTileLayer([{id:'zero',x:0,y:0,value:0},{id:'null',x:1,y:0,value:null}],{id:'tiles',shape:'square',source})),flow=ok(prepareFlowLayer([{id:'absent',from:[-5,0],to:[5,0]},{id:'zero',from:[-5,5],to:[5,5],weight:0}],{id:'routes'})),s=mount(t,{tileLayers:[tile],routeLayers:[flow],markers:[{id:'missing',name:'Missing',coordinate:[0,0]},{id:'zero',name:'Zero',coordinate:[2,0],value:0}]});
 for(const [id,value,availability]of cases.slice(0,2)){fire(s,s.host.querySelector('[data-tile="'+id+'"]'),'focusin');contract(s.formatted.at(-1),value,availability);contract(tileItem(s.map.getFrame().tileLayers[0].points.find(p=>p.id===id)),value,availability);}
 for(const [id,value,availability]of [['missing',undefined,'absent'],['zero',0,'value']]){fire(s,s.host.querySelector('[data-marker="'+id+'"]'),'focusin');contract(s.formatted.at(-1),value,availability);contract(markerItem(s.map.getFrame().markers.find(p=>p.id===id)),value,availability);}
 fire(s,s.host.querySelector('[data-route="absent"]'),'focusin');contract(s.formatted.at(-1),undefined,'absent');assert.equal(s.formatted.at(-1).route.value,1);contract(routeItem(s.map.getFrame().routeLayers[0].routes.find(r=>r.id==='zero'),'main',s.map.captureState().options),0,'value');
});
test('single default text distinguishes zero/null/absence for all applicable families',t=>{
 for(const [id,value,availability]of cases){const layer=ok(preparePointLayer([{id,coordinate:[0,0],...(value===undefined?{}:{value})}],{id:'point'})),measurements=value===undefined?[]:[{featureId:'land',value}],s=mount(t,{pointLayers:[layer],data:measurements,tooltip:{}}),expected=availability==='absent'?'Sin valor':availability==='null'?'Sin datos (null)':' · 0';for(const selector of ['[data-point]','[data-feature="land"]']){fire(s,s.host.querySelector(selector),'focusin');assert(s.tip.textContent.includes(expected),s.tip.textContent);}}
});
test('clusters are explicit aggregates with no original scalar in single/shared Web contexts; Core raw queries retain their own contract',t=>{
 const layer=ok(preparePointLayer([{id:'a',coordinate:[0,0],value:0},{id:'b',coordinate:[0,0],value:4},{id:'c',coordinate:[0,0]}],{id:'dense',cluster:{enabled:true,cellSize:64}})),frame=ok(planWebMap(data,{pointLayers:[layer],projection:'equirectangular'})),p=getVisiblePointAt(frame.pointLayers[0],0),single=pointItem(p,'point','main',{pointLayers:Object.freeze([layer])});assert(p.count>1);contract(single,p.value,p.value===null?'null':'value',true);assert.equal(single.value,p.value);const shared=ok(querySharedTooltip(frame,p.x,p.y,{kinds:['cluster']})).primary;assert(shared.aggregate);assert.equal(shared.sourceValue,undefined);assert.equal(shared.value,p.value);assert.equal(ok(queryMapItems(frame,p.x,p.y,{kinds:['cluster']})).items[0].sourceValue,p.value);
 const memberTrap=Object.freeze({...p,get memberIds(){throw Error('No cluster member scan');}});assert.doesNotThrow(()=>pointItem(memberTrap,'point','main',{pointLayers:[layer]}));const s=mount(t,{pointLayers:[layer],tooltip:{}});fire(s,s.host.querySelector('[data-point]'),'focusin');assert(s.tip.textContent.includes('Agregado'));
});
test('immutable layer lookup is cached, mutable layer replacements remain current, and normalization is idempotent without dense point scans',()=>{
 const a=ok(preparePointLayer([{id:'same',coordinate:[0,0]}],{id:'p'})),b=ok(preparePointLayer([{id:'same',coordinate:[0,0],value:0}],{id:'p'})),frame=ok(planWebMap(data,{pointLayers:[a]})),p=getVisiblePointAt(frame.pointLayers[0],0),layers=Object.freeze([a]),options={pointLayers:layers};pointItem(p,'point','main',options);const originalMap=Array.prototype.map,originalFind=Array.prototype.find;try{Array.prototype.map=function(...args){assert.notEqual(this,layers,'layer index rebuilt');assert.notEqual(this,a.points,'dense source copied');return originalMap.apply(this,args);};Array.prototype.find=function(...args){assert.notEqual(this,a.points,'dense source scanned');assert.notEqual(this,layers,'immutable layers scanned');return originalFind.apply(this,args);};for(let i=0;i<100;i++){const c=pointItem(p,'point','main',options);contract(c,undefined,'absent');assert.equal(originalItemContext(c,options),c);}}finally{Array.prototype.map=originalMap;Array.prototype.find=originalFind;}
 const mutable=[a];contract(pointItem(p,'point','main',{pointLayers:mutable}),undefined,'absent');mutable[0]=b;contract(pointItem(p,'point','main',{pointLayers:mutable}),0,'value');
});
test('tap and keyboard onHover reentry cannot render stale tooltips or revive destroyed ARIA owners',t=>{
 for(const action of ['tap','keyboard']){const layer=ok(preparePointLayer([{id:'missing',coordinate:[0,0]}],{id:'p'})),s=mount(t,{pointLayers:[layer]});ok(s.map.updateOptions({onHover:c=>{if(c)s.map.destroy();}}));const target=s.host.querySelector('[data-point]');if(action==='tap')fire(s,target,'click',getMapPoint(s.map.getFrame(),'p','missing'),{pointerType:'touch'});else fire(s,s.surface,'keydown',undefined,{key:']'});assert.equal(s.host.children.length,0);assert.equal(target.getAttribute('aria-describedby'),null);assert.equal(s.formatted.length,0);}
});

test('applied source, area, tile, marker and route observations agree between focus, pointer and tap formatter/onHover',t=>{
 const measurements=[{featureId:'land',value:0}],areas=ok(prepareAreaLayer(data,{id:'areas',data:[{featureId:'land',value:null}]})),tiles=ok(prepareTileLayer([{id:'cell',x:0,y:0,value:null}],{id:'tiles',shape:'square',source})),routes=ok(prepareFlowLayer([{id:'flow',from:[-5,0],to:[5,0]}],{id:'routes',curvature:0}));
 for(const fixture of [
  {options:{data:measurements},selector:'[data-feature="land"]',kind:'region',value:0,availability:'value'},
  {options:{areaLayers:[areas]},selector:'[data-area="land"]',kind:'area',value:null,availability:'null'},
  {options:{tileLayers:[tiles]},selector:'[data-tile="cell"]',kind:'tile',value:null,availability:'null',anchor:s=>s.map.getFrame().tileLayers[0].points[0]},
  {options:{markers:[{id:'marker',name:'Marker',coordinate:[0,0]}]},selector:'[data-marker="marker"]',kind:'marker',value:undefined,availability:'absent',anchor:s=>s.map.getFrame().markers[0]},
  {options:{routeLayers:[routes]},selector:'[data-route="flow"]',kind:'route',value:undefined,availability:'absent',anchor:s=>{const c=s.map.getFrame().routeLayers[0].routes[0].curves[0];return {x:(c.start.x+2*c.control.x+c.end.x)/4,y:(c.start.y+2*c.control.y+c.end.y)/4};}}
 ]){const s=mount(t,fixture.options),target=s.host.querySelector(fixture.selector),anchor=fixture.anchor?.(s)??sourceCoordinateToPixel(s.map.getFrame(),[0,0]);for(const channel of ['focus','pointer','tap']){fire(s,s.surface,'pointerleave');if(channel==='focus')fire(s,target,'focusin');else fire(s,target,channel==='pointer'?'pointermove':'click',anchor,{pointerType:channel==='tap'?'touch':'mouse'});assert.equal(s.formatted.at(-1).kind,fixture.kind,channel);contract(s.formatted.at(-1),fixture.value,fixture.availability);assert(s.hover.at(-1),fixture.kind+':'+channel);contract(s.hover.at(-1),fixture.value,fixture.availability);}}
});
test('point label formatters use the candidate prepared source, while mutable caller arrays cannot mutate an accepted snapshot',t=>{
 const a=ok(preparePointLayer([{id:'same',coordinate:[0,0],value:0}],{id:'p'})),b=ok(preparePointLayer([{id:'same',coordinate:[0,0]}],{id:'p'})),mutable=[a],contexts=[],s=mount(t,{pointLayers:mutable,labels:{enabled:true,allowOverlap:true,kinds:{region:false,point:true},formatter:c=>{contexts.push(c);return c.name;}}});contract(contexts.at(-1),0,'value');mutable[0]=b;fire(s,s.host.querySelector('[data-point="same"]'),'focusin');contract(s.formatted.at(-1),0,'value');ok(s.map.updateOptions({pointLayers:mutable}));contract(contexts.at(-1),undefined,'absent');fire(s,s.host.querySelector('[data-point="same"]'),'focusin');contract(s.formatted.at(-1),undefined,'absent');contract(s.hover.at(-1),undefined,'absent');
});

test('selection callbacks that replace a point layer cannot revive a removed item tooltip after the replacement cleared ARIA',t=>{
 const layer=ok(preparePointLayer([{id:'old',coordinate:[0,0]}],{id:'p'})),s=mount(t,{pointLayers:[layer]});fire(s,s.host.querySelector('[data-point="old"]'),'focusin');assert.equal(s.tip.style.display,'block');const prior=s.host.querySelector('[data-point="old"]'),events=[];s.map.subscribe(event=>events.push(event));ok(s.map.updateOptions({onPointSelect:()=>ok(s.map.updateOptions({pointLayers:[]}))}));fire(s,s.host.querySelector('[data-point="old"]'),'click',getMapPoint(s.map.getFrame(),'p','old'),{pointerType:'touch'});assert.equal(s.tip.style.display,'none');assert.equal(prior.getAttribute('aria-describedby'),null);assert.equal(s.host.querySelector('[data-point="old"]'),null);assert.equal(events.filter(event=>event.type==='selection').length,0);
});

test('selection reentry never mixes old payloads with replacement source flags for any source family',t=>{
 const point=value=>ok(preparePointLayer([{id:'same',coordinate:[0,0],...(value===undefined?{}:{value})}],{id:'p'})),tile=value=>ok(prepareTileLayer([{id:'same',x:0,y:0,value}],{id:'t',shape:'square',source})),route=value=>ok(prepareFlowLayer([{id:'same',from:[-5,0],to:[5,0],...(value===undefined?{}:{weight:value})}],{id:'r',curvature:0})),area=value=>ok(prepareAreaLayer(data,{id:'a',data:[{featureId:'land',value}]}));
 for(const f of [
 {initial:{pointLayers:[point(0)]},replacement:{pointLayers:[point(undefined)]},callback:'onPointSelect',selector:'[data-point="same"]',anchor:s=>getMapPoint(s.map.getFrame(),'p','same')},
 {initial:{tileLayers:[tile(null)]},replacement:{tileLayers:[tile(0)]},callback:'onTileSelect',selector:'[data-tile="same"]',anchor:s=>s.map.getFrame().tileLayers[0].points[0]},
 {initial:{routeLayers:[route(undefined)]},replacement:{routeLayers:[route(1)]},callback:'onRouteSelect',selector:'[data-route="same"]'},
 {initial:{markers:[{id:'same',name:'Marker',coordinate:[0,0],value:0}]},replacement:{markers:[{id:'same',name:'Marker',coordinate:[0,0]}]},callback:'onMarkerSelect',selector:'[data-marker="same"]'},
 {initial:{areaLayers:[area(null)]},replacement:{areaLayers:[area(0)]},callback:'onAreaSelect',selector:'[data-area="land"]'},
 {initial:{data:[{featureId:'land',value:0}]},replacement:{data:[{featureId:'land',value:null}]},callback:'onSelect',selector:'[data-feature="land"]'}
 ]){const s=mount(t,f.initial),events=[];s.map.subscribe(event=>events.push(event));let callbacks=0;ok(s.map.updateOptions({[f.callback]:()=>{callbacks++;ok(s.map.updateOptions(f.replacement));}}));const target=s.host.querySelector(f.selector),anchor=f.anchor?.(s)??sourceCoordinateToPixel(s.map.getFrame(),[0,0]);fire(s,target,'focusin');const before=s.formatted.length;fire(s,target,'click',anchor,{pointerType:'touch'});assert.equal(callbacks,1,f.callback);assert.equal(events.filter(event=>event.type==='selection').length,0,f.callback);assert.equal(s.formatted.length,before,f.callback+' stale formatter');assert.equal(s.tip.style.display,'none',f.callback);assert.equal(target.getAttribute('aria-describedby'),null,f.callback);}
});

test('single tooltips can format a layer, kind and explicit null independently',t=>{
 const points=ok(preparePointLayer(cases.map(([id,value])=>({id,coordinate:[0,0],...(value===undefined?{}:{value})})),{id:'observations'}));
 const flow=ok(prepareFlowLayer([{id:'flow',from:[-5,0],to:[5,0],weight:0}],{id:'routes'}));
 const clusters=ok(preparePointLayer([{id:'a',coordinate:[3,3],value:1},{id:'b',coordinate:[3,3],value:3}],{id:'group',cluster:{enabled:true,cellSize:64}}));
 const layers={observations:{formatter:context=>'Layer '+context.id}};
 const s=mount(t,{pointLayers:[points,clusters],routeLayers:[flow],tooltip:{
  formatter:context=>'Default '+context.id,
  kinds:{
   point:{formatter:context=>'Point '+context.id,nullFormatter:context=>'Explicit null '+context.id},
   route:{formatter:context=>'Flow '+String(context.sourceValue)},
   cluster:{formatter:context=>context.aggregate?'Count '+context.point.count:false},
  },layers,
 }});
 const focus=(selector,text)=>{const target=s.host.querySelector(selector);assert(target,selector);fire(s,target,'focusin');assert.equal(s.tip.textContent,text);};
 layers.observations.formatter=()=> 'Unaccepted caller change';
 focus('[data-point="zero"]','Layer zero');
 focus('[data-point="null"]','Explicit null null');
 focus('[data-point="absent"]','Layer absent');
 focus('[data-route="flow"]','Flow 0');
 focus('[data-point][data-layer="group"]','Count 2');
 const before=s.map.getFrame();let reads=0;
 const rule={get formatter(){reads++;return ()=> 'Unexpected';}};
 assert.equal(s.map.updateOptions({tooltip:{layers:{observations:rule}}}).status,'invalid');
 assert.equal(s.map.getFrame(),before);
 assert.equal(reads,0);
});
