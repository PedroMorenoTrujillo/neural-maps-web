import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap} from '../dist/index.js';
import {createMapMotion} from '../dist/motion.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Original fixture',url:'local:',license:'Test',version:'1',attribution:'Authored shapes'};
const geo=(id='land')=>ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}},{type:'Feature',id:'island',properties:{name:'Island'},geometry:{type:'Polygon',coordinates:[[[45,-5],[55,-5],[55,5],[45,5],[45,-5]]]}}]},{source}));
function clock(){let time=0,sequence=0,requests=0,cancellations=0;const tasks=new Map();return {scheduler:{now:()=>time,request:callback=>{requests++;const id=++sequence;tasks.set(id,callback);return id;},cancel:id=>{cancellations++;tasks.delete(id);}},step(value){time=value;const pending=[...tasks];tasks.clear();for(const [,callback] of pending)callback(value);},get pending(){return tasks.size;},get requests(){return requests;},get cancellations(){return cancellations;}};}
function mount(options={},setup){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');setup?.(window);const host=document.getElementById('map'),data=geo(),map=ok(createMap(host,data,{projection:'equirectangular',...options}));return {map,data,host,root:map.getElement(),document,window};}
const target=(zoom=3,panX=100,panY=-40)=>({zoom,panX,panY});
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);

test('motion construction schedules nothing; camera ticks preserve original models, layout and coast paths',async()=>{
 const {map,data}=mount(),time=clock(),states=[],motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler,onState:state=>states.push(state)})),before=map.getFrame(),original=JSON.stringify(data);assert.equal(time.requests,0);assert.equal(states.length,0);assert.equal(motion.getState().status,'idle');const rawTarget=target(),finished=motion.animateCamera(rawTarget);rawTarget.zoom=50;assert.equal(time.pending,1);assert.equal(map.getFrame().camera.zoom,1);time.step(50);assert.deepEqual(map.getFrame().camera,{zoom:2,panX:50,panY:-20});assert.strictEqual(map.getFrame().layout,before.layout);assert.strictEqual(map.getFrame().baseFeatures,before.baseFeatures);assert.strictEqual(map.getData(),data);assert.equal(map.captureState().options.camera,undefined);time.step(100);const result=ok(await finished);assert.equal(result.status,'finished');assert.equal(result.progress,1);assert.equal(result.applied,true);assert.deepEqual(map.getFrame().camera,target());assert.equal(time.pending,0);assert.equal(JSON.stringify(data),original);assert(Object.isFrozen(states.at(-1)));assert(!Object.isFrozen(rawTarget));motion.destroy();map.destroy();
});

test('built-in/custom easing is bounded and final camera values are exact',async()=>{
 for(const [easing,half] of [['linear',2],['easeIn',1.5],['easeOut',2.5],['easeInOut',2],[p=>p*p,1.5]]){const {map}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,easing,scheduler:time.scheduler})),promise=motion.animateCamera(target());time.step(50);near(map.getFrame().camera.zoom,half);time.step(100);assert.equal(ok(await promise).status,'finished');assert.deepEqual(map.getFrame().camera,target());motion.destroy();map.destroy();}
 const {map}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler}));const promise=motion.animateCamera({zoom:3,panX:-1e308,panY:1e308});time.step(50);assert(Number.isFinite(map.getFrame().camera.panX));assert(Number.isFinite(map.getFrame().camera.panY));time.step(100);assert.equal(ok(await promise).status,'finished');map.destroy();
});

test('latest valid request wins, invalid replacement leaves the active request intact, and cancellation releases frames',async()=>{
 const {map}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler})),first=motion.animateCamera(target());time.step(20);assert.equal((await motion.animateCamera({zoom:NaN,panX:0,panY:0})).status,'invalid');assert.equal(motion.getState().status,'running');const second=motion.animateCamera(target(4,0,0));assert.equal(ok(await first).reason,'superseded');assert.equal(time.pending,1);time.step(120);assert.equal(ok(await second).status,'finished');assert.equal(map.getFrame().camera.zoom,4);
 const third=motion.animateCamera(target(6));time.step(150);const atCancel=map.getFrame().camera;motion.cancel();assert.equal(ok(await third).reason,'cancelled');assert.equal(time.pending,0);time.step(250);assert.deepEqual(map.getFrame().camera,atCancel);motion.destroy();assert.equal((await motion.animateCamera(target())).diagnostic.code,'MOTION_DESTROYED');map.destroy();
});

test('inset animation changes only the owning view and preserves uncontrolled snapshot options',async()=>{
 const {map}=mount({insets:[{id:'islands',featureIds:['island'],viewport:{x:65,y:60,width:30,height:30}}]}),time=clock(),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler})),before=map.getFrame(),promise=motion.animateCamera(target(),{viewId:'islands'});time.step(50);assert.deepEqual(map.getFrame().camera,before.camera);assert.equal(map.getFrame().insets[0].frame.camera.zoom,2);assert.strictEqual(map.getFrame().baseFeatures,before.baseFeatures);assert.strictEqual(map.getFrame().insets[0].frame.baseFeatures,before.insets[0].frame.baseFeatures);time.step(100);assert.equal(ok(await promise).status,'finished');assert.equal(map.captureState().options.insets[0].camera,undefined);assert.equal(map.getFrame().insets[0].frame.camera.zoom,3);motion.destroy();map.destroy();
});

test('controlled cameras reject by default; explicit proposal mode reports whether the app applied values',async()=>{
 const proposals=[],{map}=mount({camera:{zoom:1,panX:0,panY:0},onCameraChange:camera=>proposals.push(camera)}),time=clock(),reject=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler}));assert.equal((await reject.animateCamera(target())).diagnostic.code,'MOTION_CONTROLLED_CAMERA');assert.equal(proposals.length,0);assert.equal(time.requests,0);reject.destroy();const motion=ok(createMapMotion(map,{duration:100,easing:'linear',controlled:'propose',scheduler:time.scheduler})),promise=motion.animateCamera(target());time.step(50);assert.equal(proposals.at(-1).zoom,2);assert.equal(map.getFrame().camera.zoom,1);time.step(100);assert.equal(ok(await promise).applied,false);assert.equal(map.getFrame().camera.zoom,1);assert.equal(proposals.at(-1).zoom,3);assert(!Object.isFrozen(proposals.at(-1)));motion.destroy();map.destroy();
 let controlled;const fixture=mount({camera:{zoom:1,panX:0,panY:0},onCameraChange:camera=>{ok(controlled.updateOptions({camera}));camera.panX=99999;}});controlled=fixture.map;const secondClock=clock(),owner=ok(createMapMotion(controlled,{duration:100,easing:'linear',controlled:'propose',scheduler:secondClock.scheduler})),done=owner.animateCamera(target());secondClock.step(50);assert.equal(controlled.getFrame().camera.zoom,2);assert.equal(controlled.getFrame().camera.panX,50);secondClock.step(100);assert.equal(ok(await done).applied,true);assert.deepEqual(controlled.getFrame().camera,target());owner.destroy();controlled.destroy();
});

test('source, measurement, projection, resize and external camera changes cancel stale jobs',async()=>{
 for(const [action,reason] of [[map=>map.update(geo('replacement'),{}),'source-changed'],[map=>map.updateOptions({data:[{featureId:'land',value:0}]}),'data-changed'],[map=>map.updateOptions({projection:'mercator'}),'projection-changed'],[map=>map.updateOptions({width:400}),'resize'],[map=>map.setCamera(target(4)),'external-camera']]){const {map}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler})),done=motion.animateCamera(target());time.step(25);action(map);assert.equal(ok(await done).reason,reason);assert.equal(time.pending,0);motion.destroy();map.destroy();}
});

test('pointer, wheel and keyboard navigation take ownership before animation commits another frame',async()=>{
 for(const type of ['pointerdown','wheel','keydown']){const {map,root,window}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler})),done=motion.animateCamera(target()),event=new window.Event(type,{bubbles:true});if(type==='keydown')Object.assign(event,{key:'ArrowLeft'});root.dispatchEvent(event);assert.equal(ok(await done).reason,'input');assert.equal(time.pending,0);assert.equal(map.getFrame().camera.zoom,1);motion.destroy();map.destroy();}
});

test('a descendant losing focus during repaint keeps the camera animation running',async()=>{
 const {map,root,window}=mount(),time=clock();
 const motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler}));
 const done=motion.animateCamera(target());
 time.step(25);
 root.querySelector('.nm-map-surface').dispatchEvent(new window.Event('blur',{bubbles:true}));
 assert.equal(motion.getState().status,'running');
 time.step(100);
 assert.equal(ok(await done).status,'finished');
 assert.deepEqual(map.getFrame().camera,target());
 motion.destroy();
 map.destroy();
});

test('respecting reduced motion snaps immediately and a live preference change finishes safely',async()=>{
 const {map}=mount(),time=clock(),listeners=new Set(),query={matches:false,addEventListener(type,listener){listeners.add(listener);},removeEventListener(type,listener){listeners.delete(listener);}},states=[],motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler,getMedia:()=>query,onState:state=>states.push(state)}));assert.equal(time.requests,0);assert.equal(listeners.size,1);const first=motion.animateCamera(target());time.step(50);assert.equal(map.getFrame().camera.zoom,2);query.matches=true;for(const listener of listeners)listener({matches:true});const result=ok(await first);assert.equal(result.status,'finished');assert.equal(result.reduced,true);assert.deepEqual(map.getFrame().camera,target());assert.equal(time.pending,0);const prior=time.requests;assert.equal(ok(await motion.animateCamera(target(4))).reduced,true);assert.equal(time.requests,prior);assert.equal(map.getFrame().camera.zoom,4);motion.destroy();assert.equal(listeners.size,0);map.destroy();
 const second=mount(),always=ok(createMapMotion(second.map,{reducedMotion:'always'}));assert.equal(ok(await always.animateCamera(target())).status,'finished');assert.deepEqual(second.map.getFrame().camera,target());always.destroy();second.map.destroy();
});

test('fade owns only opacity and restores its exact inline value/priority without camera or source replacement',async()=>{
 const {map,root}=mount(),time=clock(),nativeStyle=root.style;let priority='important';const style={getPropertyValue:name=>nativeStyle.getPropertyValue(name),getPropertyPriority:()=>priority,setProperty(name,value,nextPriority=''){if(name==='opacity')priority=nextPriority;nativeStyle.setProperty(name,value);},removeProperty(name){if(name==='opacity')priority='';return nativeStyle.removeProperty(name);}};Object.defineProperty(root,'style',{value:style,configurable:true});style.setProperty('opacity','.4','important');style.setProperty('background-color','red');const before=map.getFrame(),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler})),done=motion.fadeIn();assert.equal(style.getPropertyValue('opacity'),'0');assert.equal(priority,'important');time.step(50);near(Number(style.getPropertyValue('opacity')),.2);assert.strictEqual(map.getFrame(),before);time.step(100);assert.equal(ok(await done).status,'finished');assert.equal(style.getPropertyValue('opacity'),'.4');assert.equal(priority,'important');assert.equal(style.getPropertyValue('background-color'),'red');assert.strictEqual(map.getFrame(),before);motion.destroy();map.destroy();
});

test('fade cancellation restores only its own value and leaves an external opacity change intact',async()=>{
 const {map,root}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler}));root.style.setProperty('opacity','.6');const first=motion.fadeIn();time.step(25);motion.cancel();assert.equal(ok(await first).reason,'cancelled');assert.equal(root.style.getPropertyValue('opacity'),'.6');const second=motion.fadeIn();time.step(50);root.style.setProperty('opacity','.9');time.step(75);assert.equal(ok(await second).reason,'style-changed');assert.equal(root.style.getPropertyValue('opacity'),'.9');assert.equal(time.pending,0);motion.destroy();map.destroy();
});

test('reduced fades never flash opacity zero and multiple owners cannot overwrite an active opacity lease',async()=>{
 const {map,root}=mount(),time=clock(),first=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler})),second=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler}));const fade=first.fadeIn();assert.equal((await second.fadeIn()).diagnostic.code,'MOTION_OPACITY_OWNED');first.cancel();await fade;const next=second.fadeIn();time.step(100);assert.equal(ok(await next).status,'finished');first.destroy();second.destroy();
 root.style.setProperty('opacity','.7');let writes=0;const nativeSet=root.style.setProperty.bind(root.style);Object.defineProperty(root.style,'setProperty',{value:(...args)=>{writes++;return nativeSet(...args);},configurable:true});const reduced=ok(createMapMotion(map,{reducedMotion:'always'}));assert.equal(writes,0);assert.equal(ok(await reduced.fadeIn()).status,'finished');assert.equal(writes,0);assert.equal(root.style.getPropertyValue('opacity'),'.7');reduced.destroy();map.destroy();
});

test('scheduler/easing failures, stalled clocks and frame budgets always settle and release active work',async()=>{
 for(const curve of [()=>NaN,()=>2,()=>{throw Error('bad curve');}]){const {map}=mount(),time=clock(),errors=[],motion=ok(createMapMotion(map,{duration:100,easing:curve,scheduler:time.scheduler,onError:error=>errors.push(error)})),done=motion.animateCamera(target());time.step(50);assert.equal((await done).status,'invalid');assert.equal(motion.getState().status,'cancelled');assert.equal(time.pending,0);assert.equal(errors.length,1);motion.destroy();map.destroy();}
 for(const scheduler of [{now:()=>0,request:()=>{throw Error('request failed');},cancel(){}},{now:()=>NaN,request:()=>1,cancel(){}},{now:()=>0,request:callback=>{callback(0);return 1;},cancel(){}}]){const {map}=mount(),motion=ok(createMapMotion(map,{scheduler}));assert.equal((await motion.animateCamera(target())).status,'invalid');assert.equal(motion.getState().status,'cancelled');motion.destroy();map.destroy();}
 const {map}=mount(),time=clock(),motion=ok(createMapMotion(map,{duration:100,maxFrames:2,scheduler:time.scheduler})),done=motion.animateCamera(target());time.step(0);time.step(0);time.step(0);assert.equal((await done).diagnostic.code,'MOTION_FRAME_BUDGET');assert.equal(time.pending,0);const next=motion.animateCamera(target());time.step(50);time.step(40);assert.equal((await next).diagnostic.code,'MOTION_CLOCK_INVALID');motion.destroy();map.destroy();
});

test('state observer failures are isolated; camera callback failures stop without replacing source geometry',async()=>{
 const fixture=mount(),time=clock(),errors=[],motion=ok(createMapMotion(fixture.map,{duration:100,scheduler:time.scheduler,onState(){throw Error('observer');},onError:diagnostic=>errors.push(diagnostic)})),done=motion.animateCamera(target());time.step(50);time.step(100);assert.equal(ok(await done).status,'finished');assert(errors.some(error=>error.code==='MOTION_OBSERVER_FAILED'));assert.equal(time.pending,0);motion.destroy();fixture.map.destroy();
 const {map,data}=mount({onCameraChange(){throw Error('app callback');}}),secondClock=clock(),owner=ok(createMapMotion(map,{duration:100,scheduler:secondClock.scheduler})),failed=owner.animateCamera(target());secondClock.step(50);assert.equal((await failed).diagnostic.code,'MOTION_CAMERA_FAILED');assert.strictEqual(map.getData(),data);assert.equal(secondClock.pending,0);owner.destroy();map.destroy();
});

test('destroy settles active jobs, cancels frames and removes media listeners before later callbacks',async()=>{
 const {map,root}=mount(),time=clock(),listeners=new Set(),query={matches:false,addEventListener(type,listener){listeners.add(listener);},removeEventListener(type,listener){listeners.delete(listener);}},motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler,getMedia:()=>query}));root.style.setProperty('opacity','.5');const done=motion.fadeIn();time.step(20);map.destroy();assert.equal(ok(await done).status,'destroyed');assert.equal(root.style.getPropertyValue('opacity'),'.5');assert.equal(time.pending,0);assert.equal(listeners.size,0);assert.equal(motion.getState().status,'destroyed');assert.equal((await motion.fadeIn()).status,'invalid');motion.destroy();assert.equal(createMapMotion(map).diagnostic.code,'MAP_DESTROYED');
});

test('reentrant replacement during state callbacks keeps the latest valid request alive',async()=>{
 const {map}=mount(),time=clock();let motion,replacement;motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler,onState:state=>{if(state.status==='running'&&state.requestId===1)replacement=motion.animateCamera(target(4));}}));const first=motion.animateCamera(target());assert.equal(ok(await first).reason,'superseded');assert.equal(time.pending,1);time.step(100);assert.equal(ok(await replacement).status,'finished');assert.equal(map.getFrame().camera.zoom,4);motion.destroy();map.destroy();
});

test('duration/settings budgets and missing scheduler never begin unauthorized animation work',async()=>{
 const {map}=mount();for(const options of [{duration:-1},{duration:10001},{maxDuration:60001},{maxFrames:0},{maxFrames:1.5},{easing:'noise'},{reducedMotion:'sometimes'},{controlled:'auto'},{scheduler:{}},{extra:true}])assert.equal(createMapMotion(map,options).status,'invalid');const motion=ok(createMapMotion(map,{duration:100,maxDuration:200}));assert.equal((await motion.animateCamera(target(),{duration:201})).status,'invalid');assert.equal((await motion.animateCamera(target(),{viewId:'absent'})).diagnostic.code,'MOTION_VIEW_NOT_FOUND');assert.equal((await motion.fadeIn({viewId:'main'})).status,'invalid');assert.equal((await motion.animateCamera(target())).diagnostic.code,'MOTION_SCHEDULER_UNAVAILABLE');assert.equal(map.getFrame().camera.zoom,1);assert.equal(ok(await motion.animateCamera(target(),{duration:0})).status,'finished');assert.equal(map.getFrame().camera.zoom,3);motion.destroy();map.destroy();
});

test('a broken cancel scheduler leaves only stale guarded callbacks and cannot move a cancelled camera',async()=>{
 const {map}=mount(),time=clock(),errors=[],scheduler={...time.scheduler,cancel(){throw Error('cancel unavailable');}},motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler,onError:error=>errors.push(error)})),first=motion.animateCamera(target());motion.cancel();assert.equal(ok(await first).reason,'cancelled');assert.equal(errors[0].code,'MOTION_CANCEL_FAILED');assert.equal(map.getFrame().camera.zoom,1);const second=motion.animateCamera(target(4));time.step(100);assert.equal(ok(await second).status,'finished');assert.equal(map.getFrame().camera.zoom,4);assert.equal(time.pending,0);motion.destroy();map.destroy();
});

test('media resource errors settle active promises and never escape the preference listener',async()=>{
 const {map}=mount(),time=clock(),listeners=new Set();let broken=false;const query={get matches(){if(broken)throw Error('media failed');return false;},addEventListener(type,listener){listeners.add(listener);},removeEventListener(type,listener){listeners.delete(listener);}},motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler,getMedia:()=>query})),done=motion.animateCamera(target());broken=true;assert.doesNotThrow(()=>{for(const listener of listeners)listener({});});assert.equal((await done).diagnostic.code,'MOTION_MEDIA_FAILED');assert.equal(time.pending,0);motion.destroy();assert.equal(listeners.size,0);map.destroy();
});

test('a motion started during data dispatch ignores the already accepted transaction that created its starting frame',async()=>{
 let motion,done;const {map}=mount({onEvent:event=>{if(event.type==='data')done=motion.animateCamera(target());}}),time=clock();motion=ok(createMapMotion(map,{duration:100,scheduler:time.scheduler}));ok(map.updateOptions({data:[{featureId:'land',value:0}]}));assert.equal(motion.getState().status,'running');assert.equal(time.pending,1);time.step(100);assert.equal(ok(await done).status,'finished');assert.equal(map.getFrame().camera.zoom,3);motion.destroy();map.destroy();
});

test('reentrant replacement inside a camera callback survives queued events from the previous request',async()=>{
 let owner,replacement,changed=false;const {map}=mount({onCameraChange:()=>{if(!changed){changed=true;replacement=owner.animateCamera(target(4));}}}),time=clock();owner=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler}));const first=owner.animateCamera(target());time.step(50);assert.equal(ok(await first).reason,'superseded');assert.equal(owner.getState().status,'running');assert.equal(time.pending,1);time.step(150);assert.equal(ok(await replacement).status,'finished');assert.equal(map.getFrame().camera.zoom,4);owner.destroy();map.destroy();
});


test('default scheduling uses the owning window clock even when a frame timestamp predates the start',async()=>{
 const {map,document,window}=mount(),time=clock(),globalRequest=globalThis.requestAnimationFrame,ownWindow={requestAnimationFrame:callback=>time.scheduler.request(()=>callback(-1)),cancelAnimationFrame:handle=>time.scheduler.cancel(handle),performance:{now:()=>time.scheduler.now()},addEventListener:(...args)=>window.addEventListener(...args),removeEventListener:(...args)=>window.removeEventListener(...args)};Object.defineProperty(document,'defaultView',{value:ownWindow,configurable:true});const motion=ok(createMapMotion(map,{duration:100,easing:'linear',reducedMotion:'never',getMedia(){throw Error('Opt-out must not consult media');}}));assert.equal(time.requests,0);const done=motion.animateCamera(target());time.step(50);assert.equal(map.getFrame().camera.zoom,2);time.step(100);assert.equal(ok(await done).status,'finished');assert.strictEqual(globalThis.requestAnimationFrame,globalRequest);motion.destroy();map.destroy();
});

test('setup failure leaves the map usable and a finished fade removes only its temporary opacity property',async()=>{
 const {map,root}=mount(),time=clock();let updates=0;assert.equal(createMapMotion(map,{scheduler:time.scheduler,getMedia(){throw Error('Unavailable media');},onState(){updates++;}}).diagnostic.code,'MOTION_SETUP_FAILED');assert.equal(updates,0);assert.equal(time.requests,0);const position=root.style.getPropertyValue('position'),motion=ok(createMapMotion(map,{duration:100,easing:'linear',scheduler:time.scheduler})),done=motion.fadeIn();time.step(100);assert.equal(ok(await done).status,'finished');assert.equal(root.style.getPropertyValue('opacity')??'','');assert.equal(root.style.getPropertyValue('position'),position);motion.destroy();map.destroy();
});
