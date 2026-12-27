import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,prepareAreaLayer,prepareTileLayer,prepareRouteLayer,prepareAnnotationLayer,createMap} from '../dist/index.js';
import {planMap,getVisiblePointAt} from '@neural-maps/core';import {createMapAccessibility} from '../dist/accessibility.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},source={title:'<Original source>',url:'local:',license:'Test',version:'1',attribution:'Original attribution'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],raw={type:'FeatureCollection',features:[{type:'Feature',id:'a',properties:{name:'<Region A>'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'b',properties:{name:'Region B'},geometry:{type:'Polygon',coordinates:[ring(20)]}},{type:'Feature',id:'no-geometry',properties:{name:'No invented territory'},geometry:null}]},data=unwrap(prepareMap(raw,{source}));
class Clock {now=0;next=0;tasks=new Map();install(){this.set=globalThis.setTimeout;this.clear=globalThis.clearTimeout;this.date=Date.now;Date.now=()=>this.now;globalThis.setTimeout=(fn,ms)=>{const id=++this.next;this.tasks.set(id,{at:this.now+ms,fn});return id;};globalThis.clearTimeout=id=>this.tasks.delete(id);}tick(ms){const end=this.now+ms;while(true){const found=[...this.tasks.entries()].filter(([,task])=>task.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!found)break;this.now=found[1].at;this.tasks.delete(found[0]);found[1].fn();}this.now=end;}restore(){globalThis.setTimeout=this.set;globalThis.clearTimeout=this.clear;Date.now=this.date;}}
function focusShim(document,window){let active=document.body;const descriptor=Object.getOwnPropertyDescriptor(document,'activeElement'),focus=window.HTMLElement.prototype.focus;Object.defineProperty(document,'activeElement',{configurable:true,get:()=>active});window.HTMLElement.prototype.focus=function(){active=this;this.dispatchEvent(new window.Event('focusin',{bubbles:true}));};return ()=>{window.HTMLElement.prototype.focus=focus;if(descriptor)Object.defineProperty(document,'activeElement',descriptor);else delete document.activeElement;};}
function setup(t,options={}){const {document,window}=parseHTML('<html><body><input id="external"><div id="map"></div></body></html>'),restoreFocus=focusShim(document,window),map=unwrap(createMap(document.getElementById('map'),data,{projection:'equirectangular',data:[{featureId:'a',value:0},{featureId:'b',value:null}],...options})),clock=new Clock();clock.install();t.after(()=>{map.destroy();clock.restore();restoreFocus();});return {document,window,map,clock};}
function keyEvent(window,key,extra={}){const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key,...extra});return event;}
const activeButton=s=>s.document.activeElement;
test('English explorer localizes records, controls and paging while retaining original values',t=>{
 const {map,clock}=setup(t);
 assert.equal(createMapAccessibility(map,{locale:'xx'}).status,'invalid');
 const explorer=unwrap(createMapAccessibility(map,{locale:'en',table:{pageSize:1}}));
 const root=explorer.getElement();
 assert.match(root.querySelector('h2').textContent,/exploration and data/);
 assert.match(root.querySelector('[data-map-a11y-item]').textContent,/Region: <Region A>\. Value: 0/);
 assert.equal(root.querySelector('[data-map-a11y-item] .nm-a11y-name').textContent,'<Region A>');
 assert.equal(root.querySelector('[data-map-a11y-item] .nm-a11y-value').textContent,'0');
 assert.equal(root.querySelectorAll('.nm-a11y-actions').length,2);
 assert.equal(root.querySelector('caption').textContent,'Source data');
 assert.equal(root.querySelector('th').textContent,'Source ID');
 assert.equal(root.querySelector('[data-map-a11y-table-next]').textContent,'Next page');
 unwrap(explorer.setTablePage(1));
 clock.tick(200);
 assert.match(root.querySelector('[data-map-a11y-table-status]').textContent,/Page 2 of/);
 explorer.destroy();
});
test('description preserves source semantics and markup is text; ownership/describedby cleanup stays isolated',t=>{
 const points=unwrap(preparePointLayer([{id:'p0',coordinate:[0,0],value:0},{id:'p1',coordinate:[0,0],value:2}],{id:'points',cluster:{enabled:true}})),s=setup(t,{pointLayers:[points]}),native=s.map.getElement().querySelector('.nm-map-surface');native.setAttribute('aria-describedby','external-help');const owner=unwrap(createMapAccessibility(s.map,{description:'<img src=x onerror=bad()>',highContrast:true})),root=owner.getElement(),summary=root.querySelector('[id$="-summary"]');assert(summary.textContent.includes('3 elementos originales del mapa; 2 visibles'));assert(summary.textContent.includes('2 puntos originales; 2 originales representados por 1 símbolos'));assert(summary.textContent.includes('agrupación activada'));assert(summary.textContent.includes('<Original source>'));assert.equal(root.querySelector('img'),null);assert.equal(root.querySelector('script'),null);assert(native.getAttribute('aria-describedby').includes(summary.id));assert(s.map.getElement().getAttribute('aria-describedby').includes(summary.id));assert.equal(root.querySelector('[data-map-a11y-status]').textContent,'');assert(root.classList.contains('nm-map-accessibility-high-contrast'));assert(root.querySelector('style').textContent.includes('min-width:44px;min-height:44px'));assert(root.querySelector('style').textContent.includes('.nm-map-accessibility button:focus'));assert.equal(createMapAccessibility(s.map).diagnostic.code,'A11Y_ALREADY_OWNED');native.setAttribute('aria-describedby',native.getAttribute('aria-describedby')+' later-help');owner.destroy();assert.equal(native.getAttribute('aria-describedby'),'external-help later-help');assert.equal(s.map.getElement().hasAttribute('aria-describedby'),false);assert.equal(root.parentElement,null);assert.equal(s.clock.tasks.size,0);const next=unwrap(createMapAccessibility(s.map));assert.notEqual(next.getElement().id,root.id);next.destroy();
});
test('roving keyboard exploration uses bounded DOM, respects configured bindings and never intercepts editing or external input',t=>{
 const s=setup(t),activated=[],owner=unwrap(createMapAccessibility(s.map,{pageSize:1,keyboard:{previous:['p'],next:['n'],first:['h'],last:['e'],activate:['Enter']},onActivate:item=>activated.push(item)}));unwrap(owner.focusItem({kind:'region',id:'a'}));assert.equal(activeButton(s).getAttribute('data-map-a11y-id'),'a');assert.equal(owner.getElement().querySelectorAll('[data-map-a11y-item]').length,1);let event=keyEvent(s.window,'n');activeButton(s).dispatchEvent(event);assert(event.defaultPrevented);assert.equal(owner.getState().active.id,'b');assert.equal(activeButton(s).getAttribute('data-map-a11y-id'),'b');assert.equal(activeButton(s).getAttribute('tabindex'),'0');event=keyEvent(s.window,'Enter');activeButton(s).dispatchEvent(event);assert.equal(activated[0].id,'b');event=keyEvent(s.window,'h');activeButton(s).dispatchEvent(event);assert.equal(owner.getState().active.id,'a');
 const input=s.document.createElement('input');owner.getElement().querySelector('ol').append(input);input.focus();event=keyEvent(s.window,'n');input.dispatchEvent(event);assert.equal(event.defaultPrevented,false);assert.equal(owner.getState().active.id,'a');const editable=s.document.createElement('span');editable.setAttribute('contenteditable','true');owner.getElement().querySelector('ol').append(editable);event=keyEvent(s.window,'n');editable.dispatchEvent(event);assert.equal(event.defaultPrevented,false);const external=s.document.getElementById('external');external.focus();event=keyEvent(s.window,'n');external.dispatchEvent(event);assert.equal(event.defaultPrevented,false);assert.equal(s.document.activeElement,external);owner.destroy();
});
test('focus is restored by original identity after render/projection/compatible source changes without stealing external focus',t=>{
 const s=setup(t),owner=unwrap(createMapAccessibility(s.map,{pageSize:1}));unwrap(owner.focusItem({kind:'region',id:'b'}));const before=activeButton(s);s.map.select('b');assert.equal(activeButton(s),before);unwrap(s.map.updateOptions({projection:'mercator'}));assert.equal(owner.getState().active.id,'b');assert.notEqual(activeButton(s),before);assert.equal(activeButton(s).getAttribute('data-map-a11y-id'),'b');const replacement=unwrap(prepareMap({...raw,features:raw.features.map(feature=>feature.id==='b'?{...feature,properties:{name:'New original B'}}:feature)},{source}));unwrap(s.map.update(replacement,{projection:'equirectangular'}));assert.equal(owner.getState().active.id,'b');assert(activeButton(s).textContent.includes('New original B'));const external=s.document.getElementById('external');external.focus();unwrap(s.map.updateOptions({projection:'mercator'}));assert.equal(s.document.activeElement,external);unwrap(owner.focusItem({kind:'region',id:'b'}));const incompatible=unwrap(prepareMap({...raw,features:[{...raw.features[0],id:'different'}]},{source}));unwrap(s.map.update(incompatible,{}));assert.equal(owner.getState().active,undefined);assert.equal(s.document.activeElement.getAttribute('role'),'group');assert.equal(owner.focusItem({kind:'region',id:'b'}).diagnostic.code,'A11Y_ITEM_UNAVAILABLE');owner.destroy();
});
test('all item kinds use typed existing identities, original labels and inset view ownership',t=>{
 const points=unwrap(preparePointLayer([{id:'point0',name:'Original point zero',coordinate:[0,0],value:0}],{id:'points'})),bubbles=unwrap(preparePointLayer([{id:'bubble0',coordinate:[0,0],value:2}],{id:'bubbles',type:'bubble'})),clusters=unwrap(preparePointLayer([{id:'one',coordinate:[0,0],value:1},{id:'two',coordinate:[0,0],value:2}],{id:'clusters',cluster:{enabled:true}})),areas=unwrap(prepareAreaLayer(data,{id:'areas'})),tiles=unwrap(prepareTileLayer([{id:'tile0',x:0,y:0,value:0}],{id:'tiles',source})),routes=unwrap(prepareRouteLayer([{id:'route0',coordinates:[[0,0],[5,1]],value:0}],{id:'routes'})),annotations=unwrap(prepareAnnotationLayer([{id:'note0',name:'Original note',kind:'label',anchor:{type:'pixel',x:20,y:20},text:'<literal>'}],{id:'notes'})),s=setup(t,{pointLayers:[points,bubbles,clusters],areaLayers:[areas],tileLayers:[tiles],routeLayers:[routes],markers:[{id:'marker0',name:'Original marker',coordinate:[0,0],value:0}],annotationLayers:[annotations]}),owner=unwrap(createMapAccessibility(s.map)),cluster=getVisiblePointAt(s.map.getFrame().pointLayers.find(layer=>layer.id==='clusters'),0);
 for(const identity of [{kind:'region',id:'a'},{kind:'area',layerId:'areas',id:'a'},{kind:'point',layerId:'points',id:'point0'},{kind:'bubble',layerId:'bubbles',id:'bubble0'},{kind:'cluster',layerId:'clusters',id:cluster.id},{kind:'tile',layerId:'tiles',id:'tile0'},{kind:'route',layerId:'routes',id:'route0'},{kind:'marker',id:'marker0'},{kind:'annotation',layerId:'notes',id:'note0'}]){const focused=unwrap(owner.focusItem(identity));assert.equal(focused.id,identity.id);assert.equal(owner.getState().active.kind,identity.kind);assert.equal(activeButton(s).getAttribute('data-map-a11y-id'),identity.id);}
 unwrap(owner.focusItem({kind:'cluster',layerId:'clusters',id:cluster.id}));assert(activeButton(s).textContent.includes('Agrupación de 2 originales'));unwrap(owner.focusItem({kind:'point',layerId:'points',id:'point0'}));assert(activeButton(s).textContent.includes('Valor: 0'));unwrap(s.map.setLayerVisibility('points',false));assert.equal(owner.focusItem({kind:'point',layerId:'points',id:'point0'}).diagnostic.code,'A11Y_ITEM_UNAVAILABLE');assert.equal(owner.focusItem({kind:'region',id:'no-geometry'}).diagnostic.code,'A11Y_ITEM_UNAVAILABLE');assert.equal(owner.focusItem({kind:'point',layerId:'bubbles',id:'bubble0'}).status,'invalid');assert.equal(owner.focusItem({kind:'annotation',layerId:'notes',id:'invented'}).status,'invalid');owner.destroy();
 const insetOwner=unwrap(createMapAccessibility(s.map));unwrap(s.map.updateOptions({insets:[{id:'islands',featureIds:['b'],viewport:{x:55,y:55,width:40,height:40}}]}));assert.equal(insetOwner.focusItem({kind:'region',id:'b',viewId:'main'}).status,'invalid');unwrap(insetOwner.focusItem({kind:'region',id:'b',viewId:'islands'}));assert.equal(insetOwner.getState().active.viewId,'islands');insetOwner.destroy();
});
test('announcements debounce/rate-limit source and visibility changes, never native selection',t=>{
 const points=unwrap(preparePointLayer([{id:'p',coordinate:[0,0]}],{id:'points'})),s=setup(t,{pointLayers:[points]}),owner=unwrap(createMapAccessibility(s.map,{announcements:{debounceMs:100,minIntervalMs:1000,maxCharacters:1000}})),status=owner.getElement().querySelector('[data-map-a11y-status]');s.map.select('a');s.clock.tick(2000);assert.equal(status.textContent,'');unwrap(s.map.updateOptions({data:[{featureId:'a',value:1}]}));s.clock.tick(99);assert.equal(status.textContent,'');s.clock.tick(1);const first=status.textContent;assert(first.includes('Datos originales actualizados'));unwrap(s.map.updateOptions({data:[{featureId:'a',value:2}]}));unwrap(s.map.setLayerVisibility('points',false));s.clock.tick(999);assert.equal(status.textContent,first);s.clock.tick(1);assert(status.textContent.includes('Visibilidad de capas actualizada'));assert(status.textContent.includes('Datos originales actualizados'));assert.notEqual(status.textContent,first);const second=status.textContent;s.map.select('b');s.clock.tick(2000);assert.equal(status.textContent,second);owner.destroy();assert.equal(s.clock.tasks.size,0);
});
test('optional original data table paginates safely and preserves zero/null/absent/unmatched rows',t=>{
 const s=setup(t,{data:[{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'unmatched',value:7}]}),owner=unwrap(createMapAccessibility(s.map,{table:{pageSize:2,title:'<Original table>'}})),root=owner.getElement();assert.equal(owner.getState().tableRowCount,4);assert.equal(owner.getState().tablePageCount,2);assert.equal(root.querySelectorAll('tbody tr').length,2);assert.equal(root.querySelector('caption').textContent,'<Original table>');assert.equal(root.querySelector('img'),null);const firstRows=[...root.querySelectorAll('tbody tr')].map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent));assert.equal(firstRows[0][2],'0');assert.equal(firstRows[0][3],'value');assert.equal(firstRows[1][2],'null');assert.equal(firstRows[1][3],'null');unwrap(owner.setTablePage(1));const lastRows=[...root.querySelectorAll('tbody tr')].map(row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent));assert.equal(lastRows[0][0],'no-geometry');assert.equal(lastRows[0][3],'absent');assert.equal(lastRows[1][0],'unmatched');assert.equal(lastRows[1][4],'unmatched-measurement');assert.equal(owner.setTablePage(2).diagnostic.code,'INVALID_A11Y_TABLE_PAGE');owner.destroy();assert.equal(createMapAccessibility(s.map,{table:{maxRows:1}}).diagnostic.code,'DATA_EXPORT_LIMIT');
});
test('table retains hidden clustered originals and reports later budget errors without partial rows',t=>{
 const first=unwrap(preparePointLayer([{id:'original0',coordinate:[0,0],value:0},{id:'original1',coordinate:[0,0],value:null}],{id:'points',cluster:{enabled:true}})),s=setup(t,{pointLayers:[first]}),errors=[],owner=unwrap(createMapAccessibility(s.map,{table:{source:{type:'points',layerId:'points'},pageSize:1,maxRows:2},onError:error=>{errors.push(error);throw Error('observer');}}));assert.equal(owner.getState().tableRowCount,2);assert.equal(owner.getElement().querySelectorAll('tbody tr').length,1);unwrap(s.map.setLayerVisibility('points',false));assert.equal(owner.getState().tableRowCount,2);const visibleColumn=[...owner.getElement().querySelectorAll('thead th')].findIndex(cell=>cell.textContent==='Capa habilitada');assert.equal(owner.getElement().querySelectorAll('tbody td')[visibleColumn].textContent,'false');const larger=unwrap(preparePointLayer([...first.points,{id:'original2',coordinate:[0,0],value:3}],{id:'points',cluster:{enabled:true}}));unwrap(s.map.updateOptions({pointLayers:[larger]}));assert.equal(owner.getState().tableRowCount,0);assert.equal(owner.getElement().querySelectorAll('tbody tr').length,0);assert.equal(errors.at(-1).code,'DATA_EXPORT_LIMIT');owner.destroy();
});
test('dense point exploration uses indexed random access with bounded owned DOM and adjacent direct-ID navigation',t=>{
 const {document,window}=parseHTML('<html><body><div id="root"><div class="nm-map-surface" tabindex="0"></div></div></body></html>'),restoreFocus=focusShim(document,window),layer=unwrap(preparePointLayer(Array.from({length:20000},(_,index)=>({id:'original-'+index,coordinate:[0,0],value:index})),{id:'dense'})),frame=unwrap(planMap(data,{width:800,height:500,projection:'equirectangular',pointLayers:[layer]})),root=document.getElementById('root'),events=new Set(),destroyers=new Set();let dead=false;const map={isDestroyed:()=>dead,getElement:()=>root,getData:()=>data,getFrame:()=>frame,captureState:()=>({data,options:{pointLayers:[layer]}}),subscribe:fn=>{events.add(fn);return ()=>events.delete(fn);},onDestroy:fn=>{destroyers.add(fn);return ()=>destroyers.delete(fn);}};t.after(()=>{for(const fn of destroyers)fn();dead=true;restoreFocus();});const owner=unwrap(createMapAccessibility(map,{pageSize:5}));assert.equal(owner.getState().itemCount,20002);unwrap(owner.focusItem({kind:'point',layerId:'dense',id:'original-19000'}));assert.equal(owner.getState().active.id,'original-19000');assert(owner.getElement().querySelectorAll('[data-map-a11y-item]').length<=5);unwrap(owner.next());assert.equal(owner.getState().active.id,'original-19001');unwrap(owner.previous());assert.equal(owner.getState().active.id,'original-19000');assert(owner.getElement().querySelectorAll('*').length<70);owner.destroy();assert.equal(events.size,0);assert.equal(destroyers.size,0);
});
test('invalid configuration and destroyed owners leave no listeners, timers or duplicate DOM',t=>{
 const s=setup(t);for(const options of [{pageSize:0},{pageSize:51},{description:4},{keyboard:{next:['Tab']}},{keyboard:{next:['x','x']}},{keyboard:{previous:['x'],next:['x']}},{keyboard:{wrap:1}},{announcements:{debounceMs:0}},{announcements:{maxCharacters:5000}},{announcements:{data:'yes'}},{table:{pageSize:101}},{onActivate:true}])assert.equal(createMapAccessibility(s.map,options).status,'invalid');assert.equal(s.map.getElement().querySelector('.nm-map-accessibility'),null);const owner=unwrap(createMapAccessibility(s.map,{keyboard:false,announcements:false}));unwrap(owner.focusItem({kind:'region',id:'a'}));const event=keyEvent(s.window,'ArrowRight');activeButton(s).dispatchEvent(event);assert.equal(event.defaultPrevented,false);assert.equal(owner.getState().active.id,'a');unwrap(s.map.updateOptions({data:[{featureId:'a',value:4}]}));assert.equal(s.clock.tasks.size,0);s.map.destroy();assert(owner.getState().destroyed);assert.equal(owner.getElement().parentElement,null);assert.equal(owner.refresh().diagnostic.code,'A11Y_DESTROYED');assert.equal(owner.next().diagnostic.code,'A11Y_DESTROYED');assert.equal(owner.focusItem({kind:'region',id:'a'}).diagnostic.code,'A11Y_DESTROYED');owner.destroy();assert.equal(s.clock.tasks.size,0);
});

test('destruction from a table error callback cannot schedule announcements after teardown',t=>{
 const first=unwrap(preparePointLayer([{id:'first',coordinate:[0,0],value:0}],{id:'points'})),s=setup(t,{pointLayers:[first]});let owner;owner=unwrap(createMapAccessibility(s.map,{table:{source:{type:'points',layerId:'points'},maxRows:1},onError:()=>owner.destroy()}));const larger=unwrap(preparePointLayer([...first.points,{id:'second',coordinate:[0,0],value:2}],{id:'points'}));unwrap(s.map.updateOptions({pointLayers:[larger]}));assert.equal(owner.getState().destroyed,true);assert.equal(owner.getElement().parentElement,null);assert.equal(s.clock.tasks.size,0);assert.equal(s.map.getElement().querySelector('.nm-map-accessibility'),null);const next=unwrap(createMapAccessibility(s.map));next.destroy();
});

test('the explorer exposes an owned heading and ordered source-aware item descriptions',t=>{
 const points=unwrap(preparePointLayer([
   {id:'zero',name:'<Marker>',coordinate:[0,0],value:0},
   {id:'absent',name:'Absent',coordinate:[1,1]},
   {id:'nil',name:'Null',coordinate:[2,2],value:null},
 ],{id:'points'}));
 const s=setup(t,{pointLayers:[points],title:'<Original title>',description:'Original map description'});
 const owner=unwrap(createMapAccessibility(s.map,{
   itemFormat:'{name} · {kind} · {availability}: {value} · {viewId}',
   keyboard:{order:['points','regions']},table:{pageSize:1},
 }));
 const root=owner.getElement(),heading=root.querySelector('h2');
 assert.equal(root.getAttribute('aria-labelledby'),heading.id);
 assert.equal(heading.textContent,'<Original title> · exploración y datos');
 assert(root.querySelector('[id$="-summary"]').textContent.startsWith('Original map description'));
 const buttons=[...root.querySelectorAll('[data-map-a11y-item]')];
 assert.deepEqual(buttons.slice(0,3).map(button=>button.textContent),[
   '<Marker> · point · value: 0 · main',
   'Absent · point · absent: sin medición · main',
   'Null · point · null: nulo · main',
 ]);
 assert(!root.querySelector('marker'));
 unwrap(owner.focusItem({kind:'point',layerId:'points',id:'absent'}));
 owner.destroy();
 assert.equal(s.document.activeElement,s.map.getElement().querySelector('.nm-map-surface'));
 const pointOnly=unwrap(createMapAccessibility(s.map,{keyboard:{order:['points']}}));
 assert.equal(pointOnly.getState().itemCount,3);
 assert.equal(pointOnly.focusItem({kind:'region',id:'a'}).diagnostic.code,'A11Y_ITEM_UNAVAILABLE');
 pointOnly.destroy();
 assert.equal(createMapAccessibility(s.map,{keyboard:{order:['points','points']}}).status,'invalid');
});

test('navigation announcements observe accepted cameras and share the data announcement budget',t=>{
 const s=setup(t),owner=unwrap(createMapAccessibility(s.map,{announcements:{navigation:true,debounceMs:50,minIntervalMs:250}}));
 const status=owner.getElement().querySelector('[data-map-a11y-status]');
 unwrap(s.map.setCamera({zoom:1.2,panX:0,panY:0}));
 unwrap(s.map.updateOptions({data:[{featureId:'a',value:0}]}));
 s.clock.tick(49);
 assert.equal(status.textContent,'');
 s.clock.tick(1);
 assert.match(status.textContent,/Datos originales actualizados/);
 assert.match(status.textContent,/Vista del mapa actualizada/);
 owner.destroy();
 assert.equal(s.clock.tasks.size,0);
});

test('default explorer activation uses native item events and respects layer restrictions',t=>{
 const points=unwrap(preparePointLayer([{id:'p',coordinate:[0,0],value:0}],{id:'points'}));
 const routes=unwrap(prepareRouteLayer([{id:'r',coordinates:[[0,0],[5,1]],value:null}],{id:'routes'}));
 const activations=[];
 const s=setup(t,{
   pointLayers:[points],routeLayers:[routes],
   onPointSelect:point=>activations.push(['point',point.id,point.value]),
   onRouteSelect:route=>activations.push(['route',route.id,route.value]),
 });
 const owner=unwrap(createMapAccessibility(s.map));
 unwrap(owner.focusItem({kind:'point',layerId:'points',id:'p'}));
 activeButton(s).dispatchEvent(keyEvent(s.window,'Enter'));
 unwrap(owner.focusItem({kind:'route',layerId:'routes',id:'r'}));
 activeButton(s).dispatchEvent(keyEvent(s.window,' '));
 assert.deepEqual(activations,[['point','p',0],['route','r',null]]);
 unwrap(s.map.updateOptions({interaction:{layers:{points:{selection:false}}}}));
 unwrap(owner.focusItem({kind:'point',layerId:'points',id:'p'}));
 activeButton(s).dispatchEvent(keyEvent(s.window,'Enter'));
 assert.equal(activations.length,2);
 owner.destroy();
});
