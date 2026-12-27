import {getPreparedMapFeature,getPreparedPointAvailability,getPreparedRouteAvailability,prepareSonificationComposition,prepareSonificationTimeline} from '@neural-maps/core';
import type {CoordinateSpace,MapFeature,MapFrame,MapResult,PointDatum,Position,PreparedAreaLayer,PreparedMap,PreparedRouteLayer,PreparedTileLayer,RouteDatum,SonificationComposition,SonificationCompositionOptions,SonificationDatum,SonificationEvent,SonificationInstrument,SonificationMapping,SonificationOptions,SonificationScore,SonificationTimeline,SonificationTrackEvent,SonificationTrackInput,SonificationWaveform,TileDatum} from '@neural-maps/core';
import type {MapSonificationSpeech} from './sonification-speech.js';
import type {MapController,MapOptions} from './types.js';

export type SonificationSource=Readonly<{type:'map'}>|Readonly<{type:'points'|'areas'|'tiles'|'routes';layerId:string}>;
export type {SonificationWaveform} from '@neural-maps/core';
export type SonificationDiagnostic=Extract<MapResult<never>,{status:'invalid'}>['diagnostic'];
interface ObservationFields {
  readonly id:string;readonly name:string;readonly value:number|null;readonly sourceIndex:number;
  readonly availability:'absent'|'null'|'value';
}
/** Original source observations, independent of clusters, visibility and camera. */
export type SonificationObservation=Readonly<ObservationFields&(
  {type:'map'|'areas';original:MapFeature;coordinateSpace:CoordinateSpace;position:Position|undefined;layerId?:string}|
  {type:'points';original:PointDatum;coordinateSpace:CoordinateSpace;position:Position;layerId:string}|
  {type:'routes';original:RouteDatum;coordinateSpace:CoordinateSpace;position:Position;layerId:string}|
  {type:'tiles';original:TileDatum;coordinateSpace:'grid';position:Position;layerId:string}
)>;
export interface SonificationEarcon {readonly id:string;readonly when:(event:SonificationEvent)=>boolean;readonly frequency:number;readonly volume?:number;readonly waveform?:SonificationWaveform;readonly durationMs?:number;readonly pan?:number;}
export interface MapSonificationOptions {
  readonly source?:SonificationSource;readonly timeline?:SonificationOptions;readonly volume?:number;readonly waveform?:SonificationWaveform;
  /** Called when a score is prepared from original source observations. */
  readonly mapping?:(observation:SonificationObservation)=>SonificationMapping|undefined;
  /** A supplied context remains owned by the application and is never closed or suspended here. */
  readonly context?:AudioContext;readonly onNote?:(event:SonificationEvent)=>void;
  readonly onState?:(state:MapSonificationState)=>void;readonly onError?:(diagnostic:SonificationDiagnostic)=>void;
  readonly followSelection?:boolean;readonly earcons?:readonly SonificationEarcon[];
}
export interface MapSonificationState {
  readonly status:'idle'|'playing'|'paused'|'finished'|'destroyed';readonly positionMs:number;readonly durationMs:number;
  readonly sourceCount:number;readonly emittedCount:number;readonly sampled:boolean;readonly omittedCount:number;
  readonly activeSourceId:string|undefined;readonly activeEventIndex:number|undefined;
  readonly activeTrackId?:string;
}
interface SonificationPlayer<Score extends SonificationScore> {
  play():Promise<MapResult<Score>>;pause():void;resume():Promise<MapResult<Score>>;
  stop():void;destroy():void;getState():MapSonificationState;getTimeline():Score|undefined;
  seek(positionMs:number):Promise<MapResult<Score>>;playPoint(sourceId:string,trackId?:string):Promise<MapResult<Score>>;playEvent(index:number):Promise<MapResult<Score>>;
  stepPrevious():Promise<MapResult<Score>>;stepNext():Promise<MapResult<Score>>;
}
export interface MapSonification extends SonificationPlayer<SonificationTimeline> {}
export type MapSonificationComposition=SonificationPlayer<SonificationComposition>;
export interface MapSonificationTrackOptions extends Omit<MapSonificationOptions,'context'|'onNote'|'onState'|'onError'> {
  readonly id:string;
  readonly tone?:boolean;
  /** Enqueue mapped speech during an explicit playback when this predicate matches. */
  readonly speakWhen?:(event:SonificationEvent)=>boolean;
}
export interface MapSonificationCompositionOptions extends SonificationCompositionOptions {
  readonly tracks:readonly MapSonificationTrackOptions[];
  readonly volume?:number;
  readonly context?:AudioContext;
  /** A caller-owned speech owner reserved for this composition. */
  readonly speech?:MapSonificationSpeech;
  readonly onNote?:(event:SonificationTrackEvent)=>void;
  readonly onState?:(state:MapSonificationState)=>void;
  readonly onError?:(diagnostic:SonificationDiagnostic)=>void;
}
interface PlaybackTrack {
  readonly source:SonificationSource;readonly volume:number;readonly waveform:SonificationWaveform;
  readonly timeline:SonificationOptions;readonly mapping:MapSonificationOptions['mapping'];
  readonly followSelection:boolean;readonly earcons:readonly SonificationEarcon[];
  readonly earconScale:number;readonly speakWhen?:MapSonificationTrackOptions['speakWhen'];
}
interface PlaybackPlan<Score extends SonificationScore> {
  readonly score:Score;
  readonly current:()=>boolean;
  readonly track:(event:SonificationEvent)=>PlaybackTrack;
}
type PlayerOptions=Pick<MapSonificationOptions,'context'|'onNote'|'onState'|'onError'>&{readonly speech?:MapSonificationSpeech};
interface SourceSnapshot {
  readonly data:PreparedMap;readonly model:object;readonly rows:readonly SonificationDatum[];
  readonly observe:(row:SonificationDatum,index:number)=>SonificationObservation;
  frame:MapFrame;
}
interface NoteNodes {oscillator:OscillatorNode|undefined;gain:GainNode|undefined;panner:StereoPannerNode|undefined;endTime:number;earcon?:boolean;}
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:Object.freeze({code,message,path:'sonification'})});
const cancelledPlayback=()=>invalid('SONIFICATION_CANCELLED','Sonification was cancelled.');
function selectedModel(options:MapOptions,source:Exclude<SonificationSource,{type:'map'}>){
  if(source.type==='points')return options.pointLayers?.find(layer=>layer.id===source.layerId);
  if(source.type==='areas')return options.areaLayers?.find(layer=>layer.id===source.layerId);
  if(source.type==='tiles')return options.tileLayers?.find(layer=>layer.id===source.layerId);
  return options.routeLayers?.find(layer=>layer.id===source.layerId);
}
const originalRouteRows=new WeakMap<PreparedRouteLayer,readonly SonificationDatum[]>();
const originalTileRows=new WeakMap<PreparedTileLayer,readonly SonificationDatum[]>();
/** Scalar rows only: no source-coordinate copies or new allocation on camera refreshes. */
function routeRows(model:PreparedRouteLayer):readonly SonificationDatum[]{
  let rows=originalRouteRows.get(model);if(!rows){rows=Object.freeze(model.routes.map(route=>{const flag=getPreparedRouteAvailability(model,route.id);return Object.freeze({id:route.id,name:route.name??route.id,value:flag==='absent'||flag==='null'?null:route.value??null});}));originalRouteRows.set(model,rows);}return rows;
}
function tileRows(model:PreparedTileLayer):readonly SonificationDatum[]{
  let rows=originalTileRows.get(model);
  if(!rows){
    rows=Object.freeze(model.data.map(tile=>Object.freeze({id:tile.id,name:tile.name,value:tile.value??null})));
    originalTileRows.set(model,rows);
  }
  return rows;
}
const fields=(row:SonificationDatum,sourceIndex:number,availability:ObservationFields['availability']):ObservationFields=>({id:row.id,name:row.name??row.id,value:row.value,sourceIndex,availability});
function areaSource(frame:MapFrame,data:PreparedMap,model:PreparedAreaLayer):SourceSnapshot{
  const geography=model.map,values=new Map(model.values.map(row=>[row.featureId,row.value]));
  return {
    data,frame,model,rows:geography.features.map(feature=>({id:feature.id,name:feature.name,value:values.get(feature.id)??null})),
    observe(row,index){
      const original=geography.features[index]!;
      return Object.freeze({...fields(row,index,row.value!==null?'value':values.has(row.id)?'null':'absent'),type:'areas',original,layerId:model.id,coordinateSpace:geography.coordinateSpace,position:original.geometry?.type==='Point'?original.geometry.coordinates:undefined});
    }
  };
}
function readSource(map:MapController,source:SonificationSource):MapResult<SourceSnapshot>{
  const frame=map.getFrame(),data=map.getData();
  if(source.type==='map'){
    const rows=frame.baseFeatures;
    return {status:'ok',value:{data,frame,model:rows,rows,observe(row,index){
      const original=getPreparedMapFeature(data,row.id)!;
      return Object.freeze({...fields(row,index,rows[index]!.availability),type:'map',original,coordinateSpace:data.coordinateSpace,position:original.geometry?.type==='Point'?original.geometry.coordinates:undefined});
    }}};
  }
  const options=map.captureState().options,{layerId}=source;
  if(source.type==='points'){
    const model=options.pointLayers?.find(layer=>layer.id===layerId);
    if(model)return {status:'ok',value:{data,frame,model,rows:model.points as readonly SonificationDatum[],observe(row,index){
      const original=model.points[index]!;
      return Object.freeze({...fields(row,index,getPreparedPointAvailability(model,row.id)??'absent'),type:'points',layerId,coordinateSpace:model.coordinateSpace,original,position:original.coordinate});
    }}};
  }else if(source.type==='tiles'){
    const model=options.tileLayers?.find(layer=>layer.id===layerId);
    if(model)return {status:'ok',value:{data,frame,model,rows:tileRows(model),observe(row,index){
      const original=model.data[index]!,position=Object.freeze([original.x,original.y] as const);
      return Object.freeze({...fields(row,index,original.value===undefined?'absent':original.value===null?'null':'value'),type:'tiles',layerId,coordinateSpace:'grid',original,position});
    }}};
  }else if(source.type==='routes'){
    const model=options.routeLayers?.find(layer=>layer.id===layerId);
    if(model)return {status:'ok',value:{data,frame,model,rows:routeRows(model),observe(row,index){
      const original=model.routes[index]!;
      return Object.freeze({...fields(row,index,getPreparedRouteAvailability(model,row.id)??'absent'),type:'routes',layerId,coordinateSpace:model.coordinateSpace,original,position:original.coordinates[0]!});
    }}};
  }else{
    const model=options.areaLayers?.find(layer=>layer.id===layerId);
    if(model)return {status:'ok',value:areaSource(frame,data,model)};
  }
  return invalid('SONIFICATION_SOURCE_UNAVAILABLE','The requested original layer does not exist.');
}
function prepareScore(snapshot:SourceSnapshot,options:SonificationOptions,mapping:MapSonificationOptions['mapping']):MapResult<SonificationTimeline>{
  if(!mapping)return prepareSonificationTimeline(snapshot.rows,options);
  try{
    const rows=snapshot.rows.map((row,index)=>{
      const channels=mapping(snapshot.observe(row,index));
      if(channels===undefined)return row;
      if(!channels||typeof channels!=='object'||Array.isArray(channels))throw Error('Expected a sonification mapping object or undefined.');
      const {pitchValue,orderValue,durationMs,volume,pan,instrument,speech}=channels;
      return {id:row.id,name:row.name,value:row.value,pitchValue,orderValue,durationMs,volume,pan,instrument,speech};
    });
    return prepareSonificationTimeline(rows,options);
  }catch(error){
    return invalid('SONIFICATION_MAPPING_ERROR',error instanceof Error?error.message:'Unable to map the original observation.');
  }
}
const liveMap=(map:MapController)=>!!map&&typeof map.isDestroyed==='function'&&!map.isDestroyed();
const eventTrackId=(event:SonificationEvent|undefined)=>event!==undefined&&'trackId' in event?String(event.trackId):undefined;
function validCallbacks(callbacks:readonly unknown[]):boolean{
  return callbacks.every(callback=>callback===undefined||typeof callback==='function');
}
function configureTrack(options:MapSonificationOptions):MapResult<PlaybackTrack>{
  if(!options||typeof options!=='object'||Array.isArray(options))return invalid('INVALID_SONIFICATION_OPTIONS','Expected sonification options.');
  const rawSource=options.source??{type:'map'},volume=options.volume??.2,waveform=options.waveform??'sine';
  if(!rawSource||!['map','points','areas','tiles','routes'].includes(rawSource.type)||rawSource.type!=='map'&&(typeof rawSource.layerId!=='string'||!rawSource.layerId.trim()||rawSource.layerId.length>2048)||!Number.isFinite(volume)||volume<0||volume>1||!['sine','square','sawtooth','triangle'].includes(waveform))return invalid('INVALID_SONIFICATION_OPTIONS','Invalid source, volume or waveform.');
  if(!validCallbacks([options.mapping]))return invalid('INVALID_SONIFICATION_CALLBACK','Expected sonification callbacks.');
  if(options.followSelection!==undefined&&typeof options.followSelection!=='boolean')return invalid('INVALID_SONIFICATION_OPTIONS','followSelection must be boolean.');
  if(options.earcons!==undefined&&(!Array.isArray(options.earcons)||options.earcons.length>16))return invalid('INVALID_SONIFICATION_EARCONS','Expected at most sixteen earcon rules.');
  const earcons:SonificationEarcon[]=[],earconIds=new Set<string>();
  for(const rule of options.earcons??[]){if(!rule||typeof rule!=='object'||typeof rule.id!=='string'||!rule.id.trim()||rule.id.length>2048||earconIds.has(rule.id)||typeof rule.when!=='function'||!Number.isFinite(rule.frequency)||rule.frequency<20||rule.frequency>20000||!Number.isFinite(rule.volume??.2)||(rule.volume??.2)<0||(rule.volume??.2)>1||!['sine','square','sawtooth','triangle'].includes(rule.waveform??'sine')||!Number.isFinite(rule.durationMs??80)||(rule.durationMs??80)<1||(rule.durationMs??80)>2000||!Number.isFinite(rule.pan??0)||(rule.pan??0)<-1||(rule.pan??0)>1)return invalid('INVALID_SONIFICATION_EARCONS','Invalid earcon identity, predicate, frequency, gain, waveform, duration or pan.');earconIds.add(rule.id);earcons.push(Object.freeze({id:rule.id,when:rule.when,frequency:rule.frequency,volume:rule.volume??.2,waveform:rule.waveform??'sine',durationMs:rule.durationMs??80,pan:rule.pan??0}));}
  const source:SonificationSource=Object.freeze(rawSource.type==='map'?{type:'map'}:{type:rawSource.type,layerId:rawSource.layerId});
  const rawTimeline=options.timeline===undefined?{}:options.timeline;
  const validated=prepareSonificationTimeline([],rawTimeline);if(validated.status==='invalid')return validated;
  // Capture known validated values; do not freeze objects or extra properties owned by the caller.
  const defaultInstrument=rawTimeline.instrument;
  const instrumentOptions=defaultInstrument?Object.freeze({...defaultInstrument,harmonics:defaultInstrument.harmonics?Object.freeze([...defaultInstrument.harmonics]):undefined}):undefined;
  const timelineOptions:SonificationOptions=Object.freeze({domain:rawTimeline.domain?Object.freeze([...rawTimeline.domain]) as readonly [number,number]:undefined,scale:rawTimeline.scale,minFrequency:rawTimeline.minFrequency,maxFrequency:rawTimeline.maxFrequency,noteDurationMs:rawTimeline.noteDurationMs,gapMs:rawTimeline.gapMs,order:rawTimeline.order,missing:rawTimeline.missing,maxNotes:rawTimeline.maxNotes,sampling:rawTimeline.sampling,maxDurationMs:rawTimeline.maxDurationMs,instrument:instrumentOptions});
  return {status:'ok',value:{source,volume,waveform,timeline:timelineOptions,mapping:options.mapping,followSelection:options.followSelection===true,earcons,earconScale:1}};
}
function readTrack(map:MapController,settings:PlaybackTrack):MapResult<{timeline:SonificationTimeline;current:()=>boolean}>{
  const source=readSource(map,settings.source);if(source.status==='invalid')return source;
  const snapshot=source.value,score=prepareScore(snapshot,settings.timeline,settings.mapping);if(score.status==='invalid')return score;
  return {status:'ok',value:{timeline:score.value,current(){
    if(map.isDestroyed()||map.getData()!==snapshot.data)return false;
    const frame=map.getFrame();if(frame===snapshot.frame)return true;
    if(settings.source.type==='map'){
      const rows=frame.baseFeatures,previous=snapshot.frame.baseFeatures;
      if(rows!==previous&&(rows.length!==previous.length||rows.some((row,i)=>row.id!==previous[i]!.id||row.value!==previous[i]!.value||row.availability!==previous[i]!.availability)))return false;
    }else if(selectedModel(map.captureState().options,settings.source)!==snapshot.model)return false;
    snapshot.frame=frame;return true;
  }}};
}

/** Optional Web Audio owner. Factory/import/inspection never instantiate or resume audio. */
export function createSonification(map:MapController,options:MapSonificationOptions={}):MapResult<MapSonification>{
  if(!liveMap(map))return invalid('SONIFICATION_MAP_UNAVAILABLE','Expected a live Neural map.');
  const configured=configureTrack(options);if(configured.status==='invalid')return configured;
  if(!validCallbacks([options.onNote,options.onState,options.onError]))return invalid('INVALID_SONIFICATION_CALLBACK','Expected sonification callbacks.');
  const track=configured.value;
  return createPlayer(map,options,owner=>{
    const input=readTrack(owner,track);if(input.status==='invalid')return input;
    return {status:'ok',value:{score:input.value.timeline,current:input.value.current,track:()=>track}};
  });
}

/** Play two to eight original source tracks against one AudioContext clock. */
export function createSonificationComposition(map:MapController,options:MapSonificationCompositionOptions):MapResult<MapSonificationComposition>{
  if(!liveMap(map))return invalid('SONIFICATION_MAP_UNAVAILABLE','Expected a live Neural map.');
  if(!options||typeof options!=='object'||!Array.isArray(options.tracks)||options.tracks.length<2||options.tracks.length>8)
    return invalid('INVALID_SONIFICATION_TRACKS','Expected between two and eight track configurations.');
  if(!validCallbacks([options.onNote,options.onState,options.onError]))return invalid('INVALID_SONIFICATION_CALLBACK','Expected sonification callbacks.');
  const volume=options.volume??.2,speech=options.speech;
  if(!Number.isFinite(volume)||volume<0||volume>1)return invalid('INVALID_SONIFICATION_OPTIONS','Composition volume must be between 0 and 1.');
  if(speech!==undefined&&(!speech||typeof speech.speak!=='function'||typeof speech.stop!=='function'||typeof speech.getState!=='function'||speech.getState().status==='destroyed'))
    return invalid('INVALID_SONIFICATION_SPEECH_OPTIONS','Expected a live speech owner reserved for this composition.');
  const tracks:{id:string;settings:PlaybackTrack;tone:boolean}[]=[],ids=new Set<string>();
  for(const track of options.tracks){
    if(!track||typeof track!=='object'||typeof track.id!=='string'||!track.id.trim()||track.id.length>2048||ids.has(track.id)||track.tone!==undefined&&typeof track.tone!=='boolean')
      return invalid('INVALID_SONIFICATION_TRACKS','Track IDs must be unique and each track must have valid options.');
    if(track.speakWhen!==undefined&&(!speech||typeof track.speakWhen!=='function'))
      return invalid('INVALID_SONIFICATION_SPEECH_OPTIONS','A context predicate requires a reserved speech owner.');
    const settings=configureTrack({...track,volume:track.volume??1});if(settings.status==='invalid')return settings;
    tracks.push({id:track.id,settings:{...settings.value,speakWhen:track.speakWhen},tone:track.tone!==false});
    ids.add(track.id);
  }
  const compositionOptions={order:options.order,gapMs:options.gapMs,maxNotes:options.maxNotes,maxDurationMs:options.maxDurationMs};
  const reserveCues=tracks.some(track=>track.settings.earcons.length>0),onNote=options.onNote;
  return createPlayer(map,{context:options.context,speech,onError:options.onError,onState:options.onState,onNote:onNote?event=>onNote(event as SonificationTrackEvent):undefined},owner=>{
    const inputs:(SonificationTrackInput&{settings:PlaybackTrack;current:()=>boolean})[]=[];
    for(const track of tracks){
      const input=readTrack(owner,track.settings);if(input.status==='invalid')return input;
      inputs.push({...track,...input.value,volume:track.settings.volume,waveform:track.settings.waveform});
    }
    const built=prepareSonificationComposition(inputs,compositionOptions);if(built.status==='invalid')return built;
    const settings=new Map(built.value.tracks.map((track,index)=>[track.id,{
      ...inputs[index]!.settings,volume:volume*track.gain*(reserveCues ? .8 : 1),earconScale:volume*track.volume*.2/16
    }]));
    return {status:'ok',value:{score:built.value,current:()=>inputs.every(input=>input.current()),track:event=>settings.get(eventTrackId(event)!)!}};
  });
}

function createPlayer<Score extends SonificationScore>(map:MapController,options:PlayerOptions,prepare:(owner:MapController)=>MapResult<PlaybackPlan<Score>>):MapResult<SonificationPlayer<Score>>{
  const initial=prepare(map);if(initial.status==='invalid')return initial;
  if(map.isDestroyed())return invalid('SONIFICATION_MAP_UNAVAILABLE','The source map was destroyed during sonification mapping.');
  let owner:MapController|undefined=map,plan:PlaybackPlan<Score>|undefined=initial.value,timeline:Score|undefined=initial.value.score;
  let speech=options.speech,spoke=false,onlyEvent:number|undefined;
  let pending=false;let status:MapSonificationState['status']='idle',positionMs=0,emittedCount=0,epoch=0,generation=0,nextSchedule=0,activeEventIndex:number|undefined,playUntil:number|undefined;
  let context=options.context,ownsContext=false,pulse:ReturnType<typeof setTimeout>|undefined,cancelPending:((reason:Extract<MapResult<never>,{status:'invalid'}>)=>void)|undefined;
  let periodicWaves=new WeakMap<readonly number[],PeriodicWave>();
  const callbacks={onNote:options.onNote,onState:options.onState,onError:options.onError},nodes=new Set<NoteNodes>(),scheduled=new Map<number,number>(),timers=new Set<ReturnType<typeof setTimeout>>();let announced:boolean[]=[];
  const position=()=>status==='playing'&&context&&timeline?Math.max(0,Math.min(playUntil??timeline.durationMs,(context.currentTime-epoch)*1000)):positionMs;
  const state=():MapSonificationState=>{
    const event=activeEventIndex===undefined?undefined:timeline?.events[activeEventIndex],trackId=eventTrackId(event);
    return Object.freeze({status,positionMs:position(),durationMs:timeline?.durationMs??0,sourceCount:timeline?.sourceCount??0,emittedCount,sampled:timeline?.sampled??false,omittedCount:timeline?.omittedCount??0,activeSourceId:event?.id,activeEventIndex,...(trackId!==undefined?{activeTrackId:trackId}:{})});
  };
  function report(result:Extract<MapResult<never>,{status:'invalid'}>){try{callbacks.onError?.(result.diagnostic);}catch{}return result;}
  function removeNode(note:NoteNodes){nodes.delete(note);if(note.oscillator){note.oscillator.onended=null;try{note.oscillator.stop();}catch{}try{note.oscillator.disconnect();}catch{}}try{note.gain?.disconnect();}catch{}try{note.panner?.disconnect();}catch{}}
  function cancelStart(reason=cancelledPlayback()){const cancel=cancelPending;cancelPending=undefined;cancel?.(reason);}
  function cleanup(stopSpeech=true):boolean{
    const token=generation;
    cancelStart();
    if(pulse!==undefined)clearTimeout(pulse);
    pulse=undefined;
    for(const timer of timers)clearTimeout(timer);
    timers.clear();scheduled.clear();
    for(const note of nodes)removeNode(note);
    if(stopSpeech&&spoke){
      spoke=false;
      try{if(speech?.getState().status==='speaking')speech.stop();}catch{}
    }
    return token===generation;
  }
  function fail(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>{
    const reason=invalid(code,message);generation++;pending=false;cancelStart(reason);
    if(!cleanup())return reason;
    if(status!=='destroyed'){status='idle';positionMs=0;activeEventIndex=undefined;}
    const result=report(reason);try{callbacks.onState?.(state());}catch{}return result;
  }
  function emit():boolean{try{callbacks.onState?.(state());return true;}catch(error){fail('SONIFICATION_CALLBACK_ERROR',error instanceof Error?error.message:'Sonification state callback failed.');return false;}}
  function checkSource():boolean{if(plan?.current())return true;fail('SONIFICATION_SOURCE_CHANGED','The source dataset or original measurements changed during sonification.');return false;}
  function scheduleTimer(callback:()=>void,delay:number){let timer:ReturnType<typeof setTimeout>;timer=setTimeout(()=>{timers.delete(timer);callback();},Math.max(1,delay));timers.add(timer);}
  function notify(index:number,token:number){
    if(token!==generation||status!=='playing'||!timeline||announced[index])return;if(!checkSource())return;scheduled.delete(index);announced[index]=true;emittedCount++;activeEventIndex=index;
    try{const event=timeline.events[index]!,track=plan!.track(event);if(track.followSelection&&track.source.type==='map')owner?.select(event.id);if(token!==generation||status!=='playing'||!checkSource())return;callbacks.onNote?.(event);if(token!==generation||status!=='playing'||!checkSource())return;
      for(const note of [...nodes])if(note.endTime<=context!.currentTime)removeNode(note);
      if(speech&&track.speakWhen){
        const matches=track.speakWhen(event);
        if(typeof matches!=='boolean')throw Error('Context predicates must return a boolean.');
        if(token!==generation||status!=='playing')return;
        if(matches&&speech.getState().status==='idle'){
          spoke=true;
          const result=speech.speak(event);
          if(result.status==='invalid')report(result);
          if(token!==generation||status!=='playing'||!checkSource())return;
        }
      }
      for(const rule of track.earcons){const matches=rule.when(event);if(typeof matches!=='boolean')throw Error('Earcon predicates must return a boolean.');if(token!==generation||status!=='playing')return;const gain=rule.volume!*track.earconScale;if(matches&&gain>0){if([...nodes].filter(node=>node.earcon).length>=16){fail('SONIFICATION_EARCON_LIMIT','At most sixteen earcon voices can sound concurrently.');return;}sound(rule.frequency,gain,rule.waveform!,rule.pan!,context!.currentTime,context!.currentTime+rule.durationMs!/1000,true);}}
    }catch(error){fail('SONIFICATION_CALLBACK_ERROR',error instanceof Error?error.message:'Sonification note/earcon callback failed.');return;}if(token===generation&&status==='playing')emit();
  }
  function flushDue(token:number){if(!context)return;const now=context.currentTime;for(const [index,due] of scheduled){if(due<=now)notify(index,token);if(token!==generation||status!=='playing')return;}}
  function announce(index:number,due:number,token:number){
    if(token!==generation||status!=='playing'||!context||!timeline)return;if(!checkSource())return;
    if(context.state==='closed'){fail('SONIFICATION_CONTEXT_CLOSED','The audio context was closed.');return;}if(context.state!=='running'){pause();return;}
    const delay=(due-context.currentTime)*1000;if(delay>1){scheduleTimer(()=>announce(index,due,token),delay);return;}
    notify(index,token);
  }
  function sound(frequency:number,gain:number,shape:SonificationWaveform,pan:number,start:number,end:number,earcon=false,instrument?:SonificationInstrument){
    const audio=context!;const note:NoteNodes={oscillator:undefined,gain:undefined,panner:undefined,endTime:end,earcon};nodes.add(note);
      try{
        note.oscillator=audio.createOscillator();note.gain=audio.createGain();
        if(instrument?.harmonics){
          let wave=periodicWaves.get(instrument.harmonics);
          if(!wave){
            const coefficients=new Float32Array([0,...instrument.harmonics]);
            wave=audio.createPeriodicWave(new Float32Array(coefficients.length),coefficients,{disableNormalization:true});
            periodicWaves.set(instrument.harmonics,wave);
          }
          note.oscillator.setPeriodicWave(wave);
        }else note.oscillator.type=instrument?.waveform??shape;
        note.oscillator.frequency.setValueAtTime(frequency,start);
        const attackMs=instrument?.attackMs??5,releaseMs=instrument?.releaseMs??5;
        const envelope=(attackMs+releaseMs)/1000,scale=envelope>(end-start)*2/3?(end-start)*2/3/envelope:1;
        const attack=attackMs*scale/1000,release=releaseMs*scale/1000;
        note.gain.gain.setValueAtTime(attack>0?0:gain,start);
        if(attack>0)note.gain.gain.linearRampToValueAtTime(gain,start+attack);
        if(release>0){note.gain.gain.setValueAtTime(gain,end-release);note.gain.gain.linearRampToValueAtTime(0,end);}
        note.oscillator.connect(note.gain);if(typeof audio.createStereoPanner==='function'){note.panner=audio.createStereoPanner();note.panner.pan.setValueAtTime(pan,start);note.gain.connect(note.panner);note.panner.connect(audio.destination);}else note.gain.connect(audio.destination);
        note.oscillator.onended=()=>removeNode(note);note.oscillator.start(start);note.oscillator.stop(end);
      }catch(error){removeNode(note);throw error;}
  }
  function scheduleNote(event:SonificationEvent,index:number,token:number){
    const audio=context!,offset=Math.max(positionMs,event.startMs),start=epoch+offset/1000,end=epoch+(event.startMs+event.durationMs)/1000;
    if(end<=audio.currentTime)return;
    const track=plan!.track(event),gain=track.volume*(event.volume??1),instrument=event.instrument;
    if(event.frequency!==undefined&&gain>0)sound(event.frequency,gain,track.waveform,event.pan,start,end,false,instrument);
    if(!announced[index]){scheduled.set(index,start);scheduleTimer(()=>announce(index,start,token),(start-audio.currentTime)*1000);}
  }
  function tick(token:number){
    pulse=undefined;if(token!==generation||status!=='playing'||!context||!timeline)return;if(!checkSource())return;
    if(context.state==='closed'){fail('SONIFICATION_CONTEXT_CLOSED','The audio context was closed.');return;}flushDue(token);if(token!==generation||status!=='playing')return;if(context.state!=='running'){pause();return;}
    const now=context.currentTime;for(const note of [...nodes])if(note.endTime<=now)removeNode(note);
    const elapsed=Math.max(0,(now-epoch)*1000),nextEvent=onlyEvent!==undefined&&nextSchedule>onlyEvent?undefined:timeline.events[nextSchedule];
    if(elapsed>=(playUntil??timeline.durationMs)&&(playUntil!==undefined||nextSchedule>=timeline.events.length)){positionMs=playUntil??timeline.durationMs;status='finished';cleanup(false);emit();return;}
    if(nextEvent&&epoch+Math.max(nextEvent.startMs,positionMs)/1000<now-.005){positionMs=Math.max(nextEvent.startMs,positionMs);status='paused';generation++;if(!cleanup())return;report(invalid('SONIFICATION_TIMING_UNDERRUN','Audio scheduling was delayed; resume to continue from the next unplayed measurement.'));emit();return;}
    try{
      const horizon=(now+.12-epoch)*1000;
      while(nextSchedule<timeline.events.length&&timeline.events[nextSchedule]!.startMs<=horizon&&(onlyEvent===undefined||nextSchedule===onlyEvent)){
        const event=timeline.events[nextSchedule]!;
        if(event.startMs+event.durationMs<=positionMs){nextSchedule++;continue;}
        if(event.startMs+event.durationMs<=elapsed){
          // Do not compress missed measurements into a burst after a throttled timer.
          positionMs=event.startMs;status='paused';generation++;if(!cleanup())return;report(invalid('SONIFICATION_TIMING_UNDERRUN','Audio scheduling was delayed; resume to continue from the next unplayed measurement.'));emit();return;
        }
        scheduleNote(event,nextSchedule,token);nextSchedule++;
      }
    }catch(error){fail('SONIFICATION_AUDIO_ERROR',error instanceof Error?error.message:'Audio note scheduling failed.');return;}
    if(token===generation&&status==='playing')pulse=setTimeout(()=>tick(token),25);
  }
  async function audioReady():Promise<MapResult<AudioContext>>{
    try{
      if(context?.state==='closed'){if(ownsContext){context=undefined;ownsContext=false;}else return invalid('SONIFICATION_CONTEXT_CLOSED','The supplied audio context is closed.');}
      if(!context){
        const window=owner?.getElement().ownerDocument.defaultView as (Window&{AudioContext?:typeof AudioContext;webkitAudioContext?:typeof AudioContext})|null|undefined;
        const Constructor=window?.AudioContext??window?.webkitAudioContext;if(!Constructor)return invalid('SONIFICATION_UNSUPPORTED','Web Audio is unavailable in this environment.');context=new Constructor();ownsContext=true;periodicWaves=new WeakMap();
      }
      if(typeof context.createOscillator!=='function'||typeof context.createGain!=='function'||typeof context.resume!=='function')return invalid('SONIFICATION_UNSUPPORTED','The supplied audio context is not supported.');
      if(context.state!=='running')await context.resume();if(context.state!=='running')return invalid('SONIFICATION_AUDIO_ERROR','The audio context did not enter the running state.');return {status:'ok',value:context};
    }catch(error){return invalid('SONIFICATION_AUDIO_ERROR',error instanceof Error?error.message:'Unable to resume Web Audio.');}
  }
  function watchPending(token:number){if(token!==generation||!pending)return;if(!checkSource())return;pulse=setTimeout(()=>watchPending(token),25);}
  async function begin(token:number):Promise<MapResult<Score>>{
    if(!timeline)return invalid('SONIFICATION_UNAVAILABLE','No sonification score is available.');
    if(!checkSource())return invalid('SONIFICATION_SOURCE_CHANGED','The source changed before playback could begin.');
    if(!timeline.events.length){if(token!==generation||status==='destroyed')return cancelledPlayback();status='finished';positionMs=0;if(!emit())return invalid('SONIFICATION_CALLBACK_ERROR','Sonification state callback failed.');if(token!==generation)return cancelledPlayback();return {status:'ok',value:timeline};}
    pending=true;let cancelled:Extract<MapResult<never>,{status:'invalid'}>|undefined;
    const cancellation=new Promise<MapResult<AudioContext>>(resolve=>{cancelPending=reason=>{cancelled=reason;resolve(reason);};});
    watchPending(token);scheduleTimer(()=>{if(token===generation&&pending)fail('SONIFICATION_START_TIMEOUT','The audio context did not resume within ten seconds.');},10000);
    const ready=await Promise.race([audioReady(),cancellation]);if(token!==generation||status==='destroyed')return cancelled??cancelledPlayback();pending=false;cancelPending=undefined;if(!cleanup())return cancelledPlayback();if(ready.status==='invalid')return fail(ready.diagnostic.code,ready.diagnostic.message);if(!checkSource())return invalid('SONIFICATION_SOURCE_CHANGED','The source changed before playback could begin.');
    epoch=ready.value.currentTime+.02-positionMs/1000;status='playing';nextSchedule=onlyEvent??0;while(nextSchedule<timeline.events.length&&timeline.events[nextSchedule]!.startMs+timeline.events[nextSchedule]!.durationMs<=positionMs)nextSchedule++;
    if(!emit())return invalid('SONIFICATION_CALLBACK_ERROR','Sonification state callback failed.');if(token!==generation)return cancelledPlayback();tick(token);return status==='playing'||status==='finished'?{status:'ok',value:timeline}:invalid('SONIFICATION_AUDIO_ERROR','Audio playback could not start.');
  }
  async function play():Promise<MapResult<Score>>{
    if(status==='destroyed'||!owner)return invalid('SONIFICATION_DESTROYED','Sonification has been destroyed.');
    generation++;pending=false;if(!cleanup())return cancelledPlayback();status='idle';positionMs=0;emittedCount=0;announced=[];activeEventIndex=undefined;playUntil=undefined;onlyEvent=undefined;
    const token=generation,next=prepare(owner);
    if(token!==generation)return cancelledPlayback();
    if(next.status==='invalid'){timeline=undefined;plan=undefined;return fail(next.diagnostic.code,next.diagnostic.message);}
    plan=next.value;timeline=plan.score;return begin(token);
  }
  function pause(){if(status!=='playing'&&!pending)return;const token=generation;flushDue(token);if(token!==generation)return;positionMs=position();generation++;pending=false;if(!cleanup())return;status='paused';emit();}
  async function resume():Promise<MapResult<Score>>{if(status==='destroyed')return invalid('SONIFICATION_DESTROYED','Sonification has been destroyed.');if(status==='playing'&&timeline)return {status:'ok',value:timeline};if(status!=='paused'||!timeline)return invalid('SONIFICATION_NOT_PAUSED','There is no paused score to resume.');if(!checkSource())return invalid('SONIFICATION_SOURCE_CHANGED','The source changed while playback was paused.');generation++;if(!cleanup())return cancelledPlayback();return begin(generation);}
  function stop(){if(status==='destroyed')return;generation++;pending=false;if(!cleanup())return;status='idle';positionMs=0;emittedCount=0;announced=[];activeEventIndex=undefined;playUntil=undefined;onlyEvent=undefined;emit();}
  function navigable():MapResult<Score>{if(status==='destroyed'||!owner)return invalid('SONIFICATION_DESTROYED','Sonification has been destroyed.');if(!timeline)return invalid('SONIFICATION_UNAVAILABLE','No sonification score is available.');if(!checkSource())return invalid('SONIFICATION_SOURCE_CHANGED','The source changed before navigation.');return {status:'ok',value:timeline};}
  async function seek(target:number):Promise<MapResult<Score>>{const ready=navigable();if(ready.status==='invalid')return ready;if(!Number.isFinite(target)||target<0||target>ready.value.durationMs)return invalid('INVALID_SONIFICATION_POSITION','Position must be within the original timeline.');const continuePlaying=status==='playing'||pending;generation++;pending=false;if(!cleanup())return cancelledPlayback();positionMs=target;playUntil=undefined;onlyEvent=undefined;emittedCount=0;announced=[];activeEventIndex=ready.value.events.findIndex(event=>event.startMs+event.durationMs>target);if(activeEventIndex<0)activeEventIndex=undefined;status=target===ready.value.durationMs?'finished':'paused';if(continuePlaying&&status!=='finished')return begin(generation);const token=generation;if(!emit())return invalid('SONIFICATION_CALLBACK_ERROR','Sonification state callback failed.');return token===generation?ready:cancelledPlayback();}
  async function playEvent(index:number):Promise<MapResult<Score>>{const ready=navigable();if(ready.status==='invalid')return ready;if(!Number.isSafeInteger(index)||index<0||index>=ready.value.events.length)return invalid('INVALID_SONIFICATION_EVENT','Event index does not identify an original timeline event.');const event=ready.value.events[index]!;generation++;pending=false;if(!cleanup())return cancelledPlayback();positionMs=event.startMs;playUntil=event.startMs+event.durationMs;onlyEvent=index;emittedCount=0;announced=[];activeEventIndex=index;status='paused';return begin(generation);}
  async function playPoint(id:string,trackId?:string):Promise<MapResult<Score>>{
    const ready=navigable();if(ready.status==='invalid')return ready;
    if(typeof id!=='string'||trackId!==undefined&&typeof trackId!=='string')return invalid('INVALID_SONIFICATION_EVENT','Expected an original source ID and an optional track ID.');
    let index=-1;
    for(let candidate=0;candidate<ready.value.events.length;candidate++){
      const event=ready.value.events[candidate]!;
      if(event.id!==id||trackId!==undefined&&eventTrackId(event)!==trackId)continue;
      if(index!==-1)return invalid('SONIFICATION_EVENT_AMBIGUOUS','The source ID occurs in more than one track. Supply a track ID.');
      index=candidate;
    }
    return index<0?invalid('SONIFICATION_EVENT_UNAVAILABLE','The original ID is absent from this timeline, skipped or sampled out.'):playEvent(index);
  }
  const stepPrevious=()=>playEvent(activeEventIndex===undefined?0:activeEventIndex-1),stepNext=()=>playEvent(activeEventIndex===undefined?0:activeEventIndex+1);
  let unsubscribe=()=>{};
  function destroy(){if(status==='destroyed')return;generation++;pending=false;status='destroyed';positionMs=0;activeEventIndex=undefined;plan=undefined;unsubscribe();unsubscribe=()=>{};owner=undefined;cleanup();speech=undefined;
    const audio=context,close=ownsContext;context=undefined;ownsContext=false;if(close&&audio)try{void audio.close().catch(()=>{});}catch{}emit();callbacks.onNote=undefined;callbacks.onState=undefined;callbacks.onError=undefined;
  }
  const sonification:SonificationPlayer<Score>=Object.freeze({play,pause,resume,stop,destroy,getState:state,getTimeline:()=>timeline,seek,playPoint,playEvent,stepPrevious,stepNext});unsubscribe=map.onDestroy(destroy);return {status:'ok',value:sonification};
}
