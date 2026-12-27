import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,prepareAreaLayer,prepareTileLayer,prepareRouteLayer,createMap} from '../dist/index.js';
import {createSonification,createSonificationComposition} from '../dist/sonification.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Original source'};
const data=unwrap(prepareMap({type:'FeatureCollection',features:['zero','missing','ten'].map(id=>({type:'Feature',id,properties:{name:'Original '+id},geometry:null}))},{source})),measurements=[{featureId:'zero',value:0},{featureId:'missing',value:null},{featureId:'ten',value:10},{featureId:'unknown-source-key',value:99}];
class Clock {
 now=0;next=0;tasks=new Map();
 install(){this.set=globalThis.setTimeout;this.clear=globalThis.clearTimeout;globalThis.setTimeout=(fn,delay=0,...args)=>{const id=++this.next;this.tasks.set(id,{at:this.now+Math.max(0,delay),fn:()=>fn(...args)});return id;};globalThis.clearTimeout=id=>this.tasks.delete(id);}
 tick(ms){const end=this.now+ms;let turns=0;while(true){const first=[...this.tasks.entries()].filter(([,task])=>task.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];if(!first)break;if(++turns>100000)throw Error('Timer did not settle');this.now=first[1].at;this.tasks.delete(first[0]);first[1].fn();}this.now=end;}
 restore(){globalThis.setTimeout=this.set;globalThis.clearTimeout=this.clear;}
}
class Param {calls=[];setValueAtTime(value,time){this.calls.push({kind:'set',value,time});}linearRampToValueAtTime(value,time){this.calls.push({kind:'ramp',value,time});}}
class Node {connections=[];disconnected=false;connect(other){this.connections.push(other);return other;}disconnect(){this.connections=[];this.disconnected=true;}}
class Audio {
 state='suspended';offset=0;origin=0;closeCalls=0;resumeCalls=0;oscillators=[];gains=[];panners=[];waves=[];destination={};
 constructor(clock){this.clock=clock;}
 get currentTime(){return this.offset+(this.state==='running'?(this.clock.now-this.origin)/1000:0);}
 running(){if(this.state!=='running'&&this.state!=='closed'){this.origin=this.clock.now;this.state='running';}}
 async resume(){this.resumeCalls++;this.running();}
 async close(){this.offset=this.currentTime;this.state='closed';this.closeCalls++;}
 createOscillator(){const node=Object.assign(new Node(),{frequency:new Param(),type:'sine',onended:null,starts:[],stops:[],start(time){this.starts.push(time);},stop(time){this.stops.push(time);},setPeriodicWave(wave){this.wave=wave;this.type='custom';}});this.oscillators.push(node);return node;}
 createPeriodicWave(real,imag,options){const wave={real:[...real],imag:[...imag],options};this.waves.push(wave);return wave;}
 createGain(){const node=Object.assign(new Node(),{gain:new Param()});this.gains.push(node);return node;}
 createStereoPanner(){const node=Object.assign(new Node(),{pan:new Param()});this.panners.push(node);return node;}
}
function setup(t,extra={},sourceData=data){
 const clock=new Clock();clock.install();const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),map=unwrap(createMap(document.getElementById('map'),sourceData,{projection:'equirectangular',data:measurements,...extra})),contexts=[],descriptor=Object.getOwnPropertyDescriptor(window,'AudioContext');
 class Context extends Audio {constructor(){super(clock);contexts.push(this);}}
 Object.defineProperty(window,'AudioContext',{configurable:true,writable:true,value:Context});
 t.after(()=>{try{if(!map.isDestroyed())map.destroy();}finally{if(descriptor)Object.defineProperty(window,'AudioContext',descriptor);else delete window.AudioContext;clock.restore();}});
 return {clock,document,window,map,contexts};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
test('factory/inspection have no audio effects; zero/null IDs come from original geography',t=>{
 const s=setup(t),player=unwrap(createSonification(s.map,{timeline:{missing:'rest'}}));assert.equal(s.contexts.length,0);assert.equal(s.clock.tasks.size,0);assert.equal(player.getState().status,'idle');assert.equal(player.getState().sourceCount,3);assert.deepEqual(player.getTimeline().events.map(event=>event.id),['zero','missing','ten']);assert.equal(player.getTimeline().events[0].value,0);assert.equal(player.getTimeline().events[1].frequency,undefined);assert.equal(player.getTimeline().events[0].name,'Original zero');assert(!player.getTimeline().events.some(event=>event.id==='unknown-source-key'));player.destroy();assert.equal(s.contexts.length,0);
});
test('point, area, tile and route sources retain originals rather than displayed clusters or unmatched geometry',t=>{
 const points=unwrap(preparePointLayer([{id:'original-a',coordinate:[0,0],value:0},{id:'original-b',coordinate:[0,0],value:2}],{id:'points',cluster:{enabled:true}})),areas=unwrap(prepareAreaLayer(data,{id:'areas',data:[{featureId:'zero',value:7},{featureId:'not-a-region',value:99}]})),tiles=unwrap(prepareTileLayer([{id:'tile-original',name:'Tile original',x:0,y:0,value:0}],{id:'tiles',source})),routes=unwrap(prepareRouteLayer([{id:'route-original',coordinates:[[0,0],[1,1]],value:4}],{id:'routes'})),s=setup(t,{pointLayers:[points],areaLayers:[areas],tileLayers:[tiles],routeLayers:[routes]});assert.equal(s.map.getFrame().pointLayers[0].drawCount,1);
 for(const [type,layerId,ids] of [['points','points',['original-a','original-b']],['areas','areas',['zero']],['tiles','tiles',['tile-original']],['routes','routes',['route-original']]]){const player=unwrap(createSonification(s.map,{source:{type,layerId}}));assert.deepEqual(player.getTimeline().events.map(event=>event.id),ids);player.destroy();}
 assert.equal(s.contexts.length,0);assert.equal(createSonification(s.map,{source:{type:'points',layerId:'unknown'}}).status,'invalid');assert.equal(createSonification(s.map,{volume:2}).status,'invalid');assert.equal(createSonification(s.map,{waveform:'custom'}).status,'invalid');assert.equal(createSonification(s.map,{timeline:{maxNotes:1}}).status,'invalid');
});
test('explicit play schedules bounded notes with fades and panning; callbacks occur at event time',async t=>{
 const s=setup(t),notes=[],states=[],player=unwrap(createSonification(s.map,{onNote:event=>notes.push(event),onState:state=>states.push(state)}));unwrap(await player.play());assert.equal(s.contexts.length,1);const context=s.contexts[0];assert.equal(context.resumeCalls,1);assert.equal(context.oscillators.length,1);assert.equal(notes.length,0);assert.equal(player.getState().status,'playing');assert.equal(context.oscillators[0].type,'sine');assert.equal(context.oscillators[0].frequency.calls[0].value,220);assert(context.gains[0].gain.calls.some(call=>call.kind==='ramp'&&call.value===0));assert.equal(context.panners[0].pan.calls[0].value,0);
 s.clock.tick(19);assert.equal(notes.length,0);s.clock.tick(2);assert.deepEqual(notes.map(event=>event.id),['zero']);s.clock.tick(400);assert.deepEqual(notes.map(event=>event.id),['zero','ten']);assert.equal(player.getState().status,'finished');assert.equal(player.getState().emittedCount,2);assert.equal(player.getState().positionMs,player.getTimeline().durationMs);assert.equal(s.clock.tasks.size,0);assert(context.gains.every(node=>node.disconnected));assert.equal(context.closeCalls,0);player.destroy();assert.equal(context.closeCalls,1);assert(states.some(state=>state.status==='finished'));
});
test('a native oscillator end disconnects its note before the next timer and stays safe through disposal', async t => {
 const {map,clock,contexts}=setup(t);
 const player=unwrap(createSonification(map));
 unwrap(await player.play());
 const context=contexts[0], oscillator=context.oscillators[0], ended=oscillator.onended;
 clock.tick(21);
 assert.equal(typeof ended,'function');
 ended();
 assert.equal(oscillator.onended,null);
 assert.equal(oscillator.disconnected,true);
 assert.equal(context.gains[0].disconnected,true);
 assert.equal(context.panners[0].disconnected,true);
 player.destroy();
 assert.equal(clock.tasks.size,0);
 assert.equal(context.closeCalls,1);
});
test('pause/resume hold position, cancel future notes and do not announce a resumed partial note twice',async t=>{
 const s=setup(t),notes=[],player=unwrap(createSonification(s.map,{timeline:{missing:'rest'},onNote:event=>notes.push(event.id)}));unwrap(await player.play());s.clock.tick(60);player.pause();const position=player.getState().positionMs;assert(position>0);assert.equal(player.getState().status,'paused');assert.equal(s.clock.tasks.size,0);assert(s.contexts[0].gains.every(node=>node.disconnected));s.clock.tick(1000);assert.equal(player.getState().positionMs,position);assert.deepEqual(notes,['zero']);unwrap(await player.resume());s.clock.tick(1000);assert.deepEqual(notes,['zero','missing','ten']);assert.equal(player.getState().emittedCount,3);assert.equal(player.getState().status,'finished');player.stop();assert.equal(player.getState().status,'idle');assert.equal(player.getState().positionMs,0);assert.equal(player.getState().emittedCount,0);assert.equal((await player.resume()).status,'invalid');
});
test('source measurements/dataset replacements cancel playback; camera and equal-value style updates do not',async t=>{
 const s=setup(t),errors=[],player=unwrap(createSonification(s.map,{onError:error=>errors.push(error)}));unwrap(await player.play());s.map.zoomBy(2);s.clock.tick(30);assert.equal(player.getState().status,'playing');unwrap(s.map.updateOptions({colors:{zero:'#aabbcc'}}));s.clock.tick(30);assert.equal(player.getState().status,'playing');unwrap(s.map.updateOptions({data:[{featureId:'zero',value:2},{featureId:'ten',value:10}]}));s.clock.tick(30);assert.equal(player.getState().status,'idle');assert.equal(errors.at(-1).code,'SONIFICATION_SOURCE_CHANGED');assert.equal(s.clock.tasks.size,0);assert(s.contexts[0].gains.every(node=>node.disconnected));unwrap(await player.play());const replacement=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'other',properties:{},geometry:null}]},{source}));unwrap(s.map.update(replacement,{}));s.clock.tick(30);assert.equal(player.getState().status,'idle');assert.equal(errors.at(-1).code,'SONIFICATION_SOURCE_CHANGED');
});
test('source model replacement cancels even when a clustered layer is offscreen or hidden',async t=>{
 const first=unwrap(preparePointLayer([{id:'a',coordinate:[0,0],value:1},{id:'b',coordinate:[0,0],value:2}],{id:'points',cluster:{enabled:true}})),s=setup(t,{pointLayers:[first]}),errors=[],player=unwrap(createSonification(s.map,{source:{type:'points',layerId:'points'},onError:error=>errors.push(error)}));unwrap(await player.play());unwrap(s.map.setLayerVisibility('points',false));s.clock.tick(25);assert.equal(player.getState().status,'playing');const next=unwrap(preparePointLayer(first.points,{id:'points',cluster:{enabled:true}}));unwrap(s.map.updateOptions({pointLayers:[next]}));s.clock.tick(25);assert.equal(player.getState().status,'idle');assert.equal(errors.at(-1).code,'SONIFICATION_SOURCE_CHANGED');
});
test('destroy/stop clean nodes and timers; a caller-owned AudioContext remains open',async t=>{
 const s=setup(t),external=new Audio(s.clock),player=unwrap(createSonification(s.map,{context:external}));assert.equal(external.resumeCalls,0);unwrap(await player.play());s.clock.tick(30);player.stop();assert.equal(external.closeCalls,0);assert.equal(s.clock.tasks.size,0);assert(external.gains.every(node=>node.disconnected));unwrap(await player.play());s.map.destroy();assert.equal(player.getState().status,'destroyed');assert.equal(external.closeCalls,0);assert.equal(s.clock.tasks.size,0);assert(external.gains.every(node=>node.disconnected));assert.equal((await player.play()).diagnostic.code,'SONIFICATION_DESTROYED');player.destroy();
});
test('missing support and rejected resumes return diagnostics without active nodes or timers',async t=>{
 const s=setup(t);Object.defineProperty(s.window,'AudioContext',{configurable:true,writable:true,value:undefined});const errors=[],unsupported=unwrap(createSonification(s.map,{onError:error=>errors.push(error)}));assert.equal((await unsupported.play()).diagnostic.code,'SONIFICATION_UNSUPPORTED');assert.equal(unsupported.getState().status,'idle');assert.equal(s.clock.tasks.size,0);unsupported.destroy();
 const external=new Audio(s.clock);external.resume=async()=>{throw Error('Resume blocked');};const rejected=unwrap(createSonification(s.map,{context:external}));assert.equal((await rejected.play()).status,'invalid');assert.equal(external.oscillators.length,0);assert.equal(s.clock.tasks.size,0);rejected.destroy();assert.equal(external.closeCalls,0);assert.equal(errors.length,1);
});
test('stop/destroy/source changes during an awaited resume cannot start stale audio',async t=>{
 const s=setup(t),waiting=deferred(),external=new Audio(s.clock);external.resume=()=>waiting.promise.then(()=>external.running());const player=unwrap(createSonification(s.map,{context:external})),pending=player.play();player.stop();assert.equal((await pending).diagnostic.code,'SONIFICATION_CANCELLED');waiting.resolve();await Promise.resolve();assert.equal(external.oscillators.length,0);assert.equal(s.clock.tasks.size,0);
 const changed=deferred();external.state='suspended';external.resume=()=>changed.promise.then(()=>external.running());const pendingChanged=player.play();unwrap(s.map.updateOptions({data:[{featureId:'zero',value:5}]}));s.clock.tick(25);assert.equal((await pendingChanged).diagnostic.code,'SONIFICATION_SOURCE_CHANGED');changed.resolve();await Promise.resolve();assert.equal(external.oscillators.length,0);assert.equal(s.clock.tasks.size,0);
 const destroyed=deferred();external.state='suspended';external.resume=()=>destroyed.promise.then(()=>external.running());const pendingDestroyed=player.play();player.destroy();assert.equal((await pendingDestroyed).diagnostic.code,'SONIFICATION_CANCELLED');destroyed.resolve();await Promise.resolve();assert.equal(external.oscillators.length,0);assert.equal(external.closeCalls,0);
});
test('two concurrent plays use latest-operation priority and pause can cancel a pending start',async t=>{
 const s=setup(t),requests=[],external=new Audio(s.clock);external.resume=()=>{const request=deferred();requests.push(request);return request.promise.then(()=>external.running());};const player=unwrap(createSonification(s.map,{context:external})),a=player.play(),b=player.play();assert.equal((await a).diagnostic.code,'SONIFICATION_CANCELLED');requests[0].resolve();await Promise.resolve();assert.equal(external.oscillators.length,0);requests[1].resolve();unwrap(await b);assert.equal(player.getState().status,'playing');assert.equal(external.oscillators.length,1);player.stop();external.state='suspended';const c=player.play();player.pause();requests[2].resolve();assert.equal((await c).diagnostic.code,'SONIFICATION_CANCELLED');assert.equal(player.getState().status,'paused');assert.equal(s.clock.tasks.size,0);
});
test('callback and graph failures cannot leave playing nodes or active timers',async t=>{
 const s=setup(t),errors=[],player=unwrap(createSonification(s.map,{onNote:()=>{throw Error('Consumer note failure');},onError:error=>errors.push(error)}));unwrap(await player.play());s.clock.tick(30);assert.equal(player.getState().status,'idle');assert.equal(s.clock.tasks.size,0);assert(s.contexts[0].gains.every(node=>node.disconnected));assert.equal(errors.at(-1).code,'SONIFICATION_CALLBACK_ERROR');player.destroy();
 const broken=new Audio(s.clock);broken.createGain=()=>{throw Error('Graph unavailable');};const failed=unwrap(createSonification(s.map,{context:broken}));assert.equal((await failed.play()).status,'invalid');assert(broken.oscillators.every(node=>node.disconnected));assert.equal(s.clock.tasks.size,0);failed.destroy();
 const throwing=unwrap(createSonification(s.map,{onState:state=>{if(state.status==='destroyed')throw Error('Teardown failure');},onError:()=>{throw Error('Error callback failure');}}));unwrap(await throwing.play());assert.doesNotThrow(()=>throwing.destroy());assert.equal(s.clock.tasks.size,0);assert(s.contexts.at(-1).gains.every(node=>node.disconnected));
});
test('lookahead is bounded; a timer underrun pauses instead of compressing unplayed measurements',async t=>{
 const points=unwrap(preparePointLayer(Array.from({length:100},(_,i)=>({id:'original-'+i,coordinate:[0,0],value:i})),{id:'points'})),s=setup(t,{pointLayers:[points]}),errors=[],player=unwrap(createSonification(s.map,{source:{type:'points',layerId:'points'},timeline:{noteDurationMs:10,gapMs:0,maxNotes:100},onError:error=>errors.push(error)}));unwrap(await player.play());assert(s.contexts[0].oscillators.length<=13);s.clock.now+=2000;const first=[...s.clock.tasks.values()].find(task=>task.at===25);s.clock.tasks.clear();first.fn();assert.equal(player.getState().status,'paused');assert.equal(errors.at(-1).code,'SONIFICATION_TIMING_UNDERRUN');assert.equal(s.clock.tasks.size,0);assert(s.contexts[0].gains.every(node=>node.disconnected));
});

test('a blocked AudioContext resume has a bounded timeout without requiring its promise to settle',async t=>{
 const s=setup(t),external=new Audio(s.clock);external.resume=()=>new Promise(()=>{});const player=unwrap(createSonification(s.map,{context:external})),pending=player.play();s.clock.tick(10000);assert.equal((await pending).diagnostic.code,'SONIFICATION_START_TIMEOUT');assert.equal(player.getState().status,'idle');assert.equal(external.oscillators.length,0);assert.equal(s.clock.tasks.size,0);player.destroy();assert.equal(external.closeCalls,0);
});

test('an empty score finishes without audio and reentrant destruction wins over its pending result',async t=>{
 const s=setup(t,{data:[]}),empty=unwrap(createSonification(s.map));unwrap(await empty.play());assert.equal(empty.getState().status,'finished');assert.equal(s.contexts.length,0);assert.equal(s.clock.tasks.size,0);empty.destroy();let player;player=unwrap(createSonification(s.map,{onState:state=>{if(state.status==='finished')player.destroy();}}));assert.equal((await player.play()).diagnostic.code,'SONIFICATION_CANCELLED');assert.equal(player.getState().status,'destroyed');assert.equal(s.contexts.length,0);
});

test('legacy contexts fall back to gain→destination and explicit sampling stays inspectable',async t=>{
 const s=setup(t),external=new Audio(s.clock);external.createStereoPanner=undefined;const player=unwrap(createSonification(s.map,{context:external,timeline:{maxNotes:1,sampling:'uniform'},waveform:'triangle'}));assert.equal(player.getState().sampled,true);assert.equal(player.getState().sourceCount,3);assert.equal(player.getState().omittedCount,2);assert.deepEqual(player.getTimeline().events.map(event=>event.id),['zero']);unwrap(await player.play());assert.equal(external.oscillators[0].type,'triangle');assert.equal(external.gains[0].connections[0],external.destination);player.stop();player.destroy();assert.equal(external.closeCalls,0);
});

test('seek and one-event navigation retain the original timeline and report original active IDs',async t=>{
 const s=setup(t),notes=[],player=unwrap(createSonification(s.map,{timeline:{missing:'rest'},onNote:event=>notes.push(event.id)})),timeline=player.getTimeline();
 unwrap(await player.seek(170));assert.equal(s.contexts.length,0);assert.equal(player.getState().status,'paused');assert.equal(player.getState().activeSourceId,'missing');assert.equal(player.getState().activeEventIndex,1);assert.equal(player.getTimeline(),timeline);
 unwrap(await player.playPoint('ten'));s.clock.tick(200);assert.deepEqual(notes,['ten']);assert.equal(player.getState().status,'finished');assert.equal(player.getState().positionMs,timeline.events[2].startMs+timeline.events[2].durationMs);assert.equal(player.getState().activeSourceId,'ten');assert.equal(player.getTimeline(),timeline);assert.equal((await player.stepNext()).diagnostic.code,'INVALID_SONIFICATION_EVENT');
 unwrap(await player.stepPrevious());s.clock.tick(200);assert.deepEqual(notes,['ten','missing']);assert.equal(player.getState().activeSourceId,'missing');unwrap(await player.playEvent(0));s.clock.tick(200);assert.deepEqual(notes,['ten','missing','zero']);assert.equal(player.getState().status,'finished');assert.equal(s.clock.tasks.size,0);assert.equal((await player.stepPrevious()).status,'invalid');
 for(const target of [-1,Infinity,NaN,timeline.durationMs+1])assert.equal((await player.seek(target)).status,'invalid');assert.equal((await player.playEvent(1.5)).status,'invalid');assert.equal((await player.playPoint('invented')).diagnostic.code,'SONIFICATION_EVENT_UNAVAILABLE');unwrap(await player.seek(timeline.durationMs));assert.equal(player.getState().status,'finished');player.stop();assert.equal(player.getState().activeSourceId,undefined);assert.equal(player.getState().activeEventIndex,undefined);
});

test('seek during playback restarts at its requested position and only region IDs follow selection',async t=>{
 const s=setup(t),selected=[],notes=[],select=s.map.select,proxy={...s.map,select:id=>{selected.push(id);select(id);}},player=unwrap(createSonification(proxy,{followSelection:true,onNote:event=>notes.push(event.id)}));unwrap(await player.play());s.clock.tick(25);assert.deepEqual(selected,['zero']);unwrap(await player.seek(150));s.clock.tick(200);assert.deepEqual(selected,['zero','ten']);assert.deepEqual(notes,['zero','ten']);assert.equal(player.getState().status,'finished');player.destroy();
 const point=unwrap(preparePointLayer([{id:'zero',coordinate:[0,0],value:2}],{id:'points'}));unwrap(s.map.updateOptions({pointLayers:[point]}));const points=unwrap(createSonification(proxy,{source:{type:'points',layerId:'points'},followSelection:true,onNote:event=>notes.push(event.id)}));unwrap(await points.playEvent(0));s.clock.tick(200);assert.deepEqual(selected,['zero','ten']);assert.equal(notes.at(-1),'zero');points.destroy();
});

test('navigation cancels delayed starts using latest-operation priority and source changes invalidate it',async t=>{
 const s=setup(t),requests=[],external=new Audio(s.clock);external.resume=()=>{const request=deferred();requests.push(request);return request.promise.then(()=>external.running());};const player=unwrap(createSonification(s.map,{context:external})),first=player.playEvent(0),second=player.playPoint('ten');assert.equal((await first).diagnostic.code,'SONIFICATION_CANCELLED');requests[0].resolve();await Promise.resolve();assert.equal(external.oscillators.length,0);requests[1].resolve();unwrap(await second);s.clock.tick(25);assert.equal(player.getState().activeSourceId,'ten');player.pause();unwrap(s.map.updateOptions({data:[{featureId:'zero',value:7}]}));assert.equal((await player.seek(0)).diagnostic.code,'SONIFICATION_SOURCE_CHANGED');assert.equal(s.clock.tasks.size,0);assert(external.gains.every(node=>node.disconnected));player.destroy();assert.equal((await player.playEvent(0)).diagnostic.code,'SONIFICATION_DESTROYED');
});

test('earcons only run at announced notes, share cleanup and reject invalid or excessive voices',async t=>{
 const s=setup(t),evaluated=[],rule={id:'zero-cue',when:event=>{evaluated.push(event.id);return event.value===0;},frequency:660,volume:.1,waveform:'triangle',durationMs:80,pan:-.5},player=unwrap(createSonification(s.map,{earcons:[rule]}));assert.equal(s.contexts.length,0);assert.deepEqual(evaluated,[]);unwrap(await player.play());const audio=s.contexts[0];assert.equal(audio.oscillators.length,1);s.clock.tick(21);assert.deepEqual(evaluated,['zero']);assert.equal(audio.oscillators.length,2);assert.equal(audio.oscillators[1].frequency.calls[0].value,660);assert.equal(audio.oscillators[1].type,'triangle');assert.equal(audio.panners[1].pan.calls[0].value,-.5);player.pause();assert(audio.oscillators.every(node=>node.disconnected));assert.equal(s.clock.tasks.size,0);player.destroy();
 for(const earcons of [Array.from({length:17},(_,i)=>({...rule,id:String(i)})),[rule,rule],[{...rule,frequency:0}],[{...rule,durationMs:3000}],[{...rule,when:true}]])assert.equal(createSonification(s.map,{earcons}).status,'invalid');
 const errors=[],many=Array.from({length:16},(_,i)=>({...rule,id:String(i),when:()=>true,durationMs:2000})),limited=unwrap(createSonification(s.map,{earcons:many,onError:error=>errors.push(error)}));unwrap(await limited.play());s.clock.tick(190);assert.equal(limited.getState().status,'idle');assert.equal(errors.at(-1).code,'SONIFICATION_EARCON_LIMIT');assert.equal(s.clock.tasks.size,0);assert(s.contexts.at(-1).oscillators.every(node=>node.disconnected));limited.destroy();
 const failing=unwrap(createSonification(s.map,{earcons:[{...rule,when:()=>{throw Error('predicate failure');}}]}));unwrap(await failing.play());s.clock.tick(21);assert.equal(failing.getState().status,'idle');assert.equal(s.clock.tasks.size,0);failing.destroy();
});

test('source mappings use original properties and availability across inset and visibility changes',async t=>{
 const sourceData=unwrap(prepareMap({type:'FeatureCollection',features:data.features.map(feature=>({type:'Feature',...feature,geometry:feature.id==='ten'?{type:'Point',coordinates:[80,0]}:null}))},{source}));
 const s=setup(t,{insets:[{id:'overseas',featureIds:['ten'],viewport:{x:60,y:50,width:30,height:40}}]},sourceData);
 assert.equal(s.map.getFrame().baseFeatures.find(row=>row.id==='ten').points.length,0);
 assert.equal(s.map.getFrame().insets[0].frame.baseFeatures[0].points.length,1);
 const observed=[],mapping=observation=>{
  observed.push(observation);
  assert(Object.isFrozen(observation));
  assert.equal(observation.original,sourceData.features[observation.sourceIndex]);
  return {
   pitchValue:observation.availability==='null'?observation.original.properties.name.length:undefined,
   orderValue:-observation.sourceIndex,
   durationMs:observation.availability==='null'?65:120,
   speech:'Contexto de '+observation.original.properties.name
  };
 };
 const player=unwrap(createSonification(s.map,{mapping,timeline:{order:'ascending',missing:'rest'}}));
 const timeline=player.getTimeline();
 assert.deepEqual(observed.map(o=>[o.id,o.availability,o.value]),[['zero','value',0],['missing','null',null],['ten','value',10]]);
 assert.deepEqual(observed[2].position,[80,0]);
 assert.deepEqual(timeline.events.map(e=>[e.id,e.value,e.pitchValue,e.startMs,e.durationMs]),[['ten',10,undefined,0,120],['missing',null,16,150,65],['zero',0,undefined,245,120]]);
 assert.equal(timeline.events[0].speech,'Contexto de Original ten');
 assert.equal(s.contexts.length,0);
 const selected=unwrap(await player.playPoint('ten'));
 assert.equal(selected,timeline);
 s.map.zoomBy(2);
 unwrap(s.map.updateOptions({regionVisibility:{hiddenIds:['ten']}}));
 s.clock.tick(35);assert.equal(player.getState().activeSourceId,'ten');assert.equal(observed.length,3);
 unwrap(s.map.updateOptions({data:[{featureId:'zero',value:0},{featureId:'ten',value:10}]}));
 assert.equal((await player.seek(0)).diagnostic.code,'SONIFICATION_SOURCE_CHANGED');
 player.destroy();
});

test('clustered points preserve original coordinates, independent properties and synthesized instrument envelopes',async t=>{
 const points=unwrap(preparePointLayer([
  {id:'east',coordinate:[.3,0],value:2,colorValue:80},
  {id:'west',coordinate:[.1,0],value:1,colorValue:10},
  {id:'muted',coordinate:[.2,0],value:null,colorValue:20}
 ],{id:'cities',cluster:{enabled:true}}));
 const s=setup(t,{pointLayers:[points]});
 assert.equal(s.map.getFrame().pointLayers[0].drawCount,1);
 const notes=[],observed=[],player=unwrap(createSonification(s.map,{
  source:{type:'points',layerId:'cities'},timeline:{order:'ascending',gapMs:10,instrument:{harmonics:[.75,.25],attackMs:10,releaseMs:20}},
  volume:.4,onNote:event=>notes.push(event.id),
  mapping:observation=>{
   assert.equal(observation.type,'points');assert.equal(observation.position,observation.original.coordinate);
   observed.push(observation);
   return {pitchValue:observation.original.colorValue,orderValue:observation.position[0],pan:observation.position[0]*10-2,durationMs:observation.id==='west'?100:60,volume:observation.id==='muted'?0:.5};
  }
 }));
 assert.deepEqual(observed.map(o=>o.coordinateSpace),['geographic','geographic','geographic']);
 assert.deepEqual(player.getTimeline().events.map(e=>[e.id,e.value,e.pitchValue,e.pan,e.startMs]),[['west',1,10,-1,0],['muted',null,20,0,110],['east',2,80,1,180]]);
 unwrap(await player.play());
 const context=s.contexts[0];
 assert.deepEqual(context.waves.map(w=>w.imag),[[0,.75,.25]]);
 assert.equal(context.oscillators[0].type,'custom');
 assert.deepEqual(context.gains[0].gain.calls.map(call=>[call.kind,call.value,Math.round(call.time*1000)]),[['set',0,20],['ramp',.2,30],['set',.2,100],['ramp',0,120]]);
 s.clock.tick(300);
 assert.deepEqual(notes,['west','muted','east']);assert.equal(context.waves.length,1);assert.equal(context.oscillators.length,2);
 assert.deepEqual(context.panners.map(p=>p.pan.calls[0].value),[-1,1]);
 player.destroy();
});

test('tiles, regions and routes expose source units and callback cancellation precedes audio',async t=>{
 const areas=unwrap(prepareAreaLayer(data,{id:'areas',data:[{featureId:'zero',value:3}]}));
 const tiles=unwrap(prepareTileLayer([{id:'grid',x:3,y:2,value:4}],{id:'tiles',source}));
 const routes=unwrap(prepareRouteLayer([{id:'route',coordinates:[[45,23],[60,24]],value:5}],{id:'routes'}));
 const s=setup(t,{areaLayers:[areas],tileLayers:[tiles],routeLayers:[routes]});
 for(const [sourceType,expected] of [['areas',['zero',undefined,'geographic']],['tiles',['grid',[3,2],'grid']],['routes',['route',[45,23],'geographic']]]){
  const observed=[];
  const player=unwrap(createSonification(s.map,{source:{type:sourceType,layerId:sourceType},mapping:observation=>{observed.push(observation);}}));
  assert.deepEqual([observed[0].id,observed[0].position,observed[0].coordinateSpace],expected);
  assert.equal(observed[0].type,sourceType);assert(Object.isFrozen(observed[0].original));player.destroy();
 }
 assert.equal(createSonification(s.map,{mapping:()=>{throw Error('Mapper failed');}}).diagnostic.code,'SONIFICATION_MAPPING_ERROR');
 assert.equal(createSonification(s.map,{mapping:()=>({volume:3})}).status,'invalid');
 let ready=false;
 const player=unwrap(createSonification(s.map,{mapping:()=>{if(ready)player.stop();}}));
 ready=true;assert.equal((await player.play()).diagnostic.code,'SONIFICATION_CANCELLED');assert.equal(s.contexts.length,0);
 player.destroy();
});

test('simultaneous source tracks use one clock with scoped IDs, per-track settings and bounded cues',async t=>{
 const cities=unwrap(preparePointLayer([{id:'zero',value:5,coordinate:[1,1]}],{id:'cities'}));
 const s=setup(t,{pointLayers:[cities]}),notes=[];
 const player=unwrap(createSonificationComposition(s.map,{order:'simultaneous',volume:1,onNote:event=>notes.push([event.trackId,event.id]),tracks:[
  {id:'regions',timeline:{gapMs:30,noteDurationMs:210},mapping:({id})=>({pan:-1,speech:'Región '+id}),waveform:'triangle'},
  {id:'cities',source:{type:'points',layerId:'cities'},timeline:{noteDurationMs:100},mapping:({position})=>({pan:1,pitchValue:position[0]}),waveform:'square',
   earcons:[{id:'city-cue',frequency:1000,when:()=>true}]}
 ]}));
 const score=player.getTimeline();
 assert.equal(s.contexts.length,0);assert.equal(s.clock.tasks.size,0);
 assert.deepEqual(score.events.map(e=>[e.trackId,e.id,e.startMs,e.pan]),[['regions','zero',0,-1],['cities','zero',0,1],['regions','ten',240,-1]]);
 assert.equal((await player.playPoint('zero')).diagnostic.code,'SONIFICATION_EVENT_AMBIGUOUS');
 assert.equal(s.contexts.length,0);
 unwrap(await player.play());const audio=s.contexts[0];
 assert.equal(s.contexts.length,1);assert.equal(audio.oscillators.length,2);
 assert.deepEqual(audio.oscillators.map(node=>node.starts[0]),[.02,.02]);
 assert.deepEqual(audio.oscillators.map(node=>node.type),['triangle','square']);
 assert.deepEqual(audio.gains.map(node=>node.gain.calls.find(call=>call.kind==='ramp').value),[.4,.4]);
 s.clock.tick(23);assert.deepEqual(notes,[['regions','zero'],['cities','zero']]);assert.equal(audio.oscillators.length,3);
 assert.equal(player.getState().activeTrackId,'cities');
 player.stop();assert(audio.oscillators.every(node=>node.disconnected));
 notes.length=0;
 unwrap(await player.playPoint('zero','cities'));s.clock.tick(125);
 assert.deepEqual(notes,[['cities','zero']]);
 assert.equal(player.getState().activeSourceId,'zero');assert.equal(player.getState().activeTrackId,'cities');
 assert.equal(player.getState().status,'finished');assert.equal(s.contexts.length,1);
 player.destroy();
});

test('sequential and simultaneous context tracks speak only on playback and preserve source updates and seek',async t=>{
 const points=unwrap(preparePointLayer([{id:'fast',value:4,coordinate:[1,1]}],{id:'cities'}));
 const s=setup(t,{pointLayers:[points]}),errors=[],notes=[],spoken=[];
 const speech={status:'idle',stopCalls:0,getState(){return {status:this.status};},speak(event){this.status='speaking';spoken.push([event.trackId,event.speech]);return {status:'ok',value:undefined};},stop(){this.status='idle';this.stopCalls++;}};
 const regions={id:'regions',timeline:{noteDurationMs:240,gapMs:30}};
 const context={id:'context',source:{type:'points',layerId:'cities'},tone:false,timeline:{noteDurationMs:30},mapping:({id})=>({speech:'Punto original '+id}),speakWhen:()=>true};
 assert.equal(createSonificationComposition(s.map,{tracks:[regions,context]}).diagnostic.code,'INVALID_SONIFICATION_SPEECH_OPTIONS');
 const sequential=unwrap(createSonificationComposition(s.map,{speech,tracks:[regions,context],gapMs:25}));
 assert.equal(sequential.getTimeline().tracks[1].offsetMs,535);
 assert.deepEqual(spoken,[]);assert.equal(s.contexts.length,0);
 unwrap(await sequential.seek(535));assert.deepEqual(spoken,[]);assert.equal(s.contexts.length,0);
 unwrap(await sequential.resume());s.clock.tick(80);
 assert.equal(s.contexts[0].oscillators.length,0);
 assert.deepEqual(spoken,[['context','Punto original fast']]);
 assert.equal(sequential.getState().status,'finished');assert.equal(speech.status,'speaking');
 sequential.stop();assert.equal(speech.stopCalls,1);sequential.destroy();
 const parallel=unwrap(createSonificationComposition(s.map,{order:'simultaneous',speech,tracks:[regions,context],onNote:event=>notes.push(event.trackId),onError:error=>errors.push(error.code)}));
 unwrap(await parallel.seek(150));unwrap(await parallel.resume());s.clock.tick(40);
 assert.deepEqual(notes,['regions']);assert.deepEqual(errors,[]);assert.equal(parallel.getState().status,'playing');
 const replacement=unwrap(preparePointLayer(points.points,{id:'cities'}));
 unwrap(s.map.updateOptions({pointLayers:[replacement]}));s.clock.tick(30);
 assert.equal(parallel.getState().status,'idle');assert.equal(errors.at(-1),'SONIFICATION_SOURCE_CHANGED');
 parallel.destroy();assert.equal(s.clock.tasks.size,0);
});

test('reentrant composition destruction wins during caller-owned speech stop',async t=>{
 const s=setup(t);let player;
 const speaker={status:'idle',getState(){return {status:this.status};},speak(){this.status='speaking';return {status:'ok',value:undefined};},stop(){this.status='idle';player.destroy();}};
 player=unwrap(createSonificationComposition(s.map,{order:'simultaneous',speech:speaker,tracks:[{id:'music'},{id:'context',tone:false,speakWhen:()=>true}]}));
 unwrap(await player.play());s.clock.tick(25);
 assert.equal(speaker.status,'speaking');assert.equal(player.getState().status,'playing');
 player.stop();
 assert.equal(player.getState().status,'destroyed');assert.equal(s.clock.tasks.size,0);assert.equal(s.contexts[0].closeCalls,1);
});
