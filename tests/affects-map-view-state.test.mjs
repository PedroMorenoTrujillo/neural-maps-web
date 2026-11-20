import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,patchPointLayer,prepareFlowLayer,prepareAreaLayer,createMap,createMapSelection} from '../dist/index.js';
import {getPreparedPointAvailability,getPreparedRouteAvailability} from '@neural-maps/core';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},source={title:'Original source',url:'local:',license:'Test',version:'1',attribution:'Original geography'},square=size=>[[-size,-size],[size,-size],[size,size],[-size,size],[-size,-size]],raw={type:'FeatureCollection',features:[{type:'Feature',id:'base',properties:{name:'Original base'},geometry:{type:'Polygon',coordinates:[square(10)]}}]},data=unwrap(prepareMap(raw,{source}));
function setup(t,options,sourceData=data){const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),map=unwrap(createMap(document.getElementById('map'),sourceData,{projection:'equirectangular',...options}));t.after(()=>map.destroy());return {map,document,root:map.getElement()};}
test('projection and source-layer fitting updates preserve subscriptions, callbacks and external selection identities',t=>{
 const points=unwrap(preparePointLayer([{id:'from',coordinate:[0,0]},{id:'to',coordinate:[100,20],value:0}],{id:'nodes',affectsMapView:true})),flow=unwrap(prepareFlowLayer([{id:'link',from:{layerId:'nodes',id:'from'},to:{layerId:'nodes',id:'to'}}],{id:'flows',pointLayers:[points],affectsMapView:true})),calls=[],onSelect=feature=>calls.push(feature?.id),s=setup(t,{pointLayers:[points],routeLayers:[flow],selectedId:null,selectedArea:null,onSelect}),events=[],unsubscribe=s.map.subscribe(event=>events.push(event)),owner=unwrap(createMapSelection(s.map,{mode:'multiple',selected:[{kind:'region',id:'base'},{kind:'point',layerId:'nodes',id:'from'}]}));s.map.select('base');assert.deepEqual(calls,['base']);s.map.zoomBy(1.5);const before=s.map.captureState(),ids=owner.getState().selected.map(item=>item.id);unwrap(s.map.updateOptions({projection:'mercator',camera:before.camera}));assert.deepEqual(s.map.captureState().camera,before.camera);assert.deepEqual(owner.getState().selected.map(item=>item.id),ids);assert.equal(owner.getState().missingCount,0);assert.equal(s.map.getData(),data);assert.equal(s.map.captureState().options.onSelect,onSelect);assert.equal(s.map.captureState().options.pointLayers[0],points);assert.equal(s.map.captureState().options.routeLayers[0],flow);
 const patched=unwrap(patchPointLayer(points,[{id:'from',value:null}]));unwrap(s.map.updateOptions({pointLayers:[patched]}));assert.equal(patched.affectsMapView,true);assert.equal(getPreparedPointAvailability(points,'from'),'absent');assert.equal(getPreparedPointAvailability(patched,'from'),'null');assert.equal(getPreparedRouteAvailability(flow,'link'),'absent');assert.equal(s.map.captureState().options.routeLayers[0].affectsMapView,true);assert.deepEqual(owner.getState().selected.map(item=>item.id),ids);assert(events.some(event=>event.type==='data'&&event.changed.includes('points')));
 const replacement=unwrap(prepareMap({...raw,features:raw.features.map(feature=>({...feature,properties:{name:'Updated original base'},geometry:{type:'Polygon',coordinates:[square(12)]}}))},{source:{...source,version:'2'}})),snapshot=s.map.captureState();unwrap(s.map.update(replacement,{...snapshot.options,camera:snapshot.camera}));assert.deepEqual(owner.getState().selected.map(item=>item.id),ids);assert.equal(owner.getState().missingCount,0);assert.equal(s.map.getData(),replacement);assert.deepEqual(s.map.captureState().camera,snapshot.camera);assert(events.some(event=>event.type==='data'&&event.sourceChanged));assert(events.every((event,index)=>index===0||event.sequence>events[index-1].sequence));s.map.select('base');assert.deepEqual(calls,['base','base']);const count=events.length;unsubscribe();s.map.select('base');assert.equal(events.length,count);assert.deepEqual(calls,['base','base','base']);owner.destroy();
});
test('native compatible selection survives projection changes and rejected updates preserve frame and DOM',t=>{
 const points=unwrap(preparePointLayer([{id:'remote',coordinate:[100,20],value:0}],{id:'points',affectsMapView:true})),areas=unwrap(prepareAreaLayer(data,{id:'areas',affectsMapView:true})),selected=[],s=setup(t,{pointLayers:[points],areaLayers:[areas],onSelect:feature=>selected.push(feature?.id)}),events=[],unsubscribe=s.map.subscribe(event=>events.push(event));s.map.select('base');s.map.selectArea('areas','base');s.map.zoomBy(1.5);const before=s.map.captureState();unwrap(s.map.updateOptions({projection:'miller'}));const after=s.map.captureState();assert.equal(after.selectedId,'base');assert.deepEqual(after.selectedArea,{layerId:'areas',featureId:'base'});assert.deepEqual(after.camera,{zoom:1,panX:0,panY:0});assert.notDeepEqual(after.camera,before.camera);unwrap(s.map.updateOptions({camera:before.camera}));assert.deepEqual(s.map.captureState().camera,before.camera);assert.equal(after.options.pointLayers[0],points);assert.equal(after.options.areaLayers[0],areas);assert.equal(after.options.onSelect,before.options.onSelect);const frame=s.map.getFrame(),coast=s.root.querySelector('[data-feature="base"]'),count=events.length;
 assert.equal(s.map.updateOptions({projection:'not-a-projection'}).status,'invalid');assert.equal(s.map.update(data,{...after.options,pointLayers:[{...points}]}).status,'invalid');assert.equal(s.map.getFrame(),frame);assert.equal(s.root.querySelector('[data-feature="base"]'),coast);assert.equal(s.map.getData(),data);assert.equal(s.map.captureState().selectedId,'base');assert.deepEqual(s.map.captureState().selectedArea,{layerId:'areas',featureId:'base'});assert.equal(events.length,count);s.map.select('base');assert.deepEqual(selected,['base','base']);assert(events.length>count);unsubscribe();
});

test('opt-in updates keep source-space centers and clamp independent views across data and projection changes',async t=>{
 const {pixelToSourceCoordinate,cameraForView}=await import('@neural-maps/core');
 const feature=(id,x,size)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[square(size).map(([lon,lat])=>[lon+x,lat])]}});
 const world=(size,version)=>unwrap(prepareMap({type:'FeatureCollection',features:[feature('base',0,size),feature('island',40,3)]},{source:{...source,version}}));
 const inset={id:'island',featureIds:['island'],viewport:{x:65,y:64,width:32,height:32}};
 const {map,root}=setup(t,{preserveViewOnUpdate:true,zoomLimits:[1,8],insets:[inset]},world(10,'1'));
 const first=map.getFrame();
 unwrap(map.setCamera(unwrap(cameraForView(first,[5,3],4))));
 unwrap(map.setInsetCamera('island',unwrap(cameraForView(first.insets[0].frame,[41,1],3))));
 map.select('base');
 const events=[];map.subscribe(event=>events.push(event));
 const second=unwrap(map.update(world(18,'2'),{...map.captureState().options,width:912,projection:'mercator',zoomLimits:[1,2]}));
 const center=frame=>pixelToSourceCoordinate(frame,frame.width/2,frame.height/2,'main');
 const near=(got,want)=>got.forEach((coordinate,i)=>assert(Math.abs(coordinate-want[i])<1e-6,`${got} vs ${want}`));
 near(center(second),[5,3]);near(center(second.insets[0].frame),[41,1]);
 assert.equal(second.camera.zoom,2);assert.equal(second.insets[0].frame.camera.zoom,2);
 assert.equal(map.captureState().selectedId,'base');
 assert.equal(events.filter(event=>event.type==='camera').length,2);
 const current=root.querySelector('[data-feature="base"]');
 const invalid=map.updateOptions({projection:'not-a-projection'});
 assert.equal(invalid.status,'invalid');assert.equal(map.getFrame(),second);assert.equal(root.querySelector('[data-feature="base"]'),current);
 const controlled={zoom:1.5,panX:18,panY:-21};
 const third=unwrap(map.updateOptions({camera:controlled,insets:[{...inset,featureIds:['base']}]}));
 assert.deepEqual(third.camera,controlled);assert.deepEqual(third.insets[0].frame.camera,{zoom:1,panX:0,panY:0});
 const planar=unwrap(prepareMap({type:'FeatureCollection',features:[feature('base',0,5)]},{source,coordinateSpace:'planar'}));
 const fourth=unwrap(map.update(planar,{preserveViewOnUpdate:true}));assert.deepEqual(fourth.camera,{zoom:1,panX:0,panY:0});assert.equal(map.captureState().selectedId,null);
});

test('next hemisphere outside the retained center fits the new view',async t=>{
 const {cameraForView}=await import('@neural-maps/core');
 const {map}=setup(t,{preserveViewOnUpdate:true});
 unwrap(map.setCamera(unwrap(cameraForView(map.getFrame(),[160,15],4))));
 const changed=unwrap(map.updateOptions({projection:'orthographic'}));
 assert.deepEqual(changed.camera,{zoom:1,panX:0,panY:0});
 const outside={zoom:3,panX:2300,panY:870};
 unwrap(map.setCamera(outside));
 const restyled=unwrap(map.updateOptions({theme:'dark'}));
 assert.deepEqual(restyled.camera,outside,'Style does not reset a deliberately panned view outside the globe.');
});
