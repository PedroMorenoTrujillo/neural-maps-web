import {stylePriority} from './style-priority.js';
import type {MapCamera,MapFrame,MapResult,PreparedMap} from '@neural-maps/core';
import {getMapView} from '@neural-maps/core';
import type {MapController} from './types.js';

export type MapMotionEasing='linear'|'easeIn'|'easeOut'|'easeInOut'|((progress:number)=>number);
export interface MapMotionScheduler {now():number;request(callback:(timestamp:number)=>void):number;cancel(handle:number):void;}
export interface MapMotionMediaQuery {
  readonly matches:boolean;
  addEventListener?(type:'change',listener:(event:{matches?:boolean})=>void):void;
  removeEventListener?(type:'change',listener:(event:{matches?:boolean})=>void):void;
  addListener?(listener:(event:{matches?:boolean})=>void):void;
  removeListener?(listener:(event:{matches?:boolean})=>void):void;
}
export type MapMotionReason='cancelled'|'superseded'|'destroyed'|'source-changed'|'data-changed'|'projection-changed'|'view-changed'|'external-camera'|'input'|'resize'|'style-changed'|'error';
export interface MapMotionState {
  readonly status:'idle'|'running'|'finished'|'cancelled'|'destroyed';readonly requestId:number;
  readonly kind:'camera'|'fade'|undefined;readonly viewId:string|undefined;
  readonly progress:number;readonly duration:number;readonly reduced:boolean;readonly applied:boolean;
  readonly reason:MapMotionReason|undefined;
}
export interface MapMotionDiagnostic {readonly code:string;readonly message:string;readonly path:string;}
export interface MapMotionOptions {
  readonly duration?:number;readonly easing?:MapMotionEasing;readonly maxDuration?:number;readonly maxFrames?:number;
  /** always means always reduce/snap; never opts out of the OS preference. */
  readonly reducedMotion?:'respect'|'always'|'never';readonly controlled?:'reject'|'propose';
  readonly scheduler?:MapMotionScheduler;readonly getMedia?:(query:string)=>MapMotionMediaQuery;
  readonly onState?:(state:MapMotionState)=>void;readonly onError?:(diagnostic:MapMotionDiagnostic)=>void;
}
export interface MapMotionSettings {readonly duration?:number;readonly easing?:MapMotionEasing;}
export interface MapCameraMotionSettings extends MapMotionSettings {readonly viewId?:string;}
export interface MapMotion {
  animateCamera(target:MapCamera,settings?:MapCameraMotionSettings):Promise<MapResult<MapMotionState>>;
  fadeIn(settings?:MapMotionSettings):Promise<MapResult<MapMotionState>>;
  cancel():void;destroy():void;getState():MapMotionState;
}
interface Context {frame:MapFrame;data:PreparedMap;projection:string;width:number;height:number;layout:MapFrame['layout'];viewProjection:string;viewLayout:MapFrame['layout'];viewWidth:number;viewHeight:number;limits:readonly [number,number];controlled:boolean;}
interface Fade {original:string;priority:string;target:number;last:Readonly<{value:string;priority:string}>|undefined;}
interface Run {outgoing?:HTMLElement;id:number;kind:'camera'|'fade';viewId:string;duration:number;easing:(progress:number)=>number;context:Context;start:MapCamera;target:MapCamera;actual:MapCamera;requested:MapCamera|undefined;fade:Fade|undefined;progress:number;applied:boolean;reduced:boolean;startedAt:number;lastTime:number;frames:number;handle:number|undefined;resolve:(result:MapResult<MapMotionState>)=>void;}
const opacityOwners=new WeakMap<HTMLElement,object>();
const equalCamera=(a:MapCamera,b:MapCamera)=>a.zoom===b.zoom&&a.panX===b.panX&&a.panY===b.panY;
const invalid=(code:string,message:string,path='motion'):Extract<MapResult<never>,{status:'invalid'}>=>Object.freeze({status:'invalid',diagnostic:Object.freeze({code,message,path})});
export {own as readMotionOptions};
function own(input:unknown):Record<string,unknown>|undefined {if(!input||typeof input!=='object'||Array.isArray(input)||(Object.getPrototypeOf(input)!==Object.prototype&&Object.getPrototypeOf(input)!==null))return;const out:Record<string,unknown>=Object.create(null);for(const key of Object.keys(input)){const d=Object.getOwnPropertyDescriptor(input,key);if(!d||!('value' in d))return;out[key]=d.value;}return out;}
export function resolveMapMotionEasing(input:unknown):((progress:number)=>number)|undefined {if(typeof input==='function')return input as (progress:number)=>number;if(input==='linear')return p=>p;if(input==='easeIn')return p=>p*p;if(input==='easeOut')return p=>1-(1-p)*(1-p);if(input==='easeInOut')return p=>p<.5?4*p*p*p:1-(-2*p+2)**3/2;}
function camera(input:unknown,limits:readonly [number,number]):MapCamera|undefined {const o=own(input);if(!o||typeof o.zoom!=='number'||typeof o.panX!=='number'||typeof o.panY!=='number'||![o.zoom,o.panX,o.panY].every(Number.isFinite)||o.zoom<limits[0]||o.zoom>limits[1])return;return Object.freeze({zoom:o.zoom,panX:o.panX,panY:o.panY});}

/** Optional live motion owner. Camera ticks use setCamera/setInsetCamera only;
 * source data and source geometry are never replaced or morphed by this module. */
export function createMapMotion(map:MapController,options:MapMotionOptions={}):MapResult<MapMotion>{
  const result=createMotionOwner(map,options);
  return result.status==='invalid'?result:{status:'ok',value:result.value.motion};
}

// Internal consumers must check the same live media query before staging a camera.
export function createMotionOwner(map:MapController,options:MapMotionOptions,beginBlend?:()=>HTMLElement|undefined):MapResult<{motion:MapMotion;canAnimate:()=>boolean}>{
  if(map.isDestroyed())return invalid('MAP_DESTROYED','Cannot animate a destroyed map.');
  const o=own(options);if(!o)return invalid('INVALID_MOTION_OPTIONS','Expected plain motion options.');
  const allowed=new Set(['duration','easing','maxDuration','maxFrames','reducedMotion','controlled','scheduler','getMedia','onState','onError']);for(const key of Object.keys(o))if(!allowed.has(key))return invalid('INVALID_MOTION_OPTIONS','Unknown motion option.','motion.'+key);
  const maxDuration=o.maxDuration??10000,duration=o.duration??300,maxFrames=o.maxFrames??10000,policy=o.reducedMotion??'respect',control=o.controlled??'reject',defaultEasing=resolveMapMotionEasing(o.easing??'linear');
  if(typeof maxDuration!=='number'||!Number.isFinite(maxDuration)||maxDuration<0||maxDuration>60000||typeof duration!=='number'||!Number.isFinite(duration)||duration<0||duration>maxDuration||typeof maxFrames!=='number'||!Number.isInteger(maxFrames)||maxFrames<1||maxFrames>100000||!defaultEasing||!['respect','always','never'].includes(String(policy))||!['reject','propose'].includes(String(control)))return invalid('INVALID_MOTION_OPTIONS','Invalid duration, easing, frame budget or motion/control policy.');
  if(o.getMedia!==undefined&&typeof o.getMedia!=='function'||o.onState!==undefined&&typeof o.onState!=='function'||o.onError!==undefined&&typeof o.onError!=='function')return invalid('INVALID_MOTION_OPTIONS','Motion observers and getMedia must be functions.');
  const root=map.getElement(),resolvedWindow=root.ownerDocument.defaultView;if(!resolvedWindow)return invalid('MOTION_WINDOW_UNAVAILABLE','The map requires its owning window.');const window=resolvedWindow,frameBudget=maxFrames as number,durationBudget=maxDuration as number;
  let scheduler:MapMotionScheduler|undefined;
  if(o.scheduler!==undefined){const s=o.scheduler as MapMotionScheduler;if(!s||typeof s.now!=='function'||typeof s.request!=='function'||typeof s.cancel!=='function')return invalid('INVALID_MOTION_SCHEDULER','Expected now/request/cancel scheduler functions.');scheduler={now:s.now.bind(s),request:s.request.bind(s),cancel:s.cancel.bind(s)};}
  else if(typeof window.requestAnimationFrame==='function'&&typeof window.cancelAnimationFrame==='function'&&typeof window.performance?.now==='function'){
    // A frame's shared timeline timestamp can precede performance.now() sampled at start.
    scheduler={
      now:()=>window.performance.now(),
      request:callback=>window.requestAnimationFrame(()=>callback(window.performance.now())),
      cancel:handle=>window.cancelAnimationFrame(handle),
    };
  }
  let active:Run|undefined,destroyed=false,ready=false,requestId=0,applying=false,query:MapMotionMediaQuery|undefined,preferred=false;
  let state:MapMotionState=Object.freeze({status:'idle',requestId:0,kind:undefined,viewId:undefined,progress:0,duration:0,reduced:false,applied:false,reason:undefined});
  const removers:Array<()=>void>=[];
  const report=(diagnostic:MapMotionDiagnostic)=>{if(!ready)return;try{(o.onError as MapMotionOptions['onError'])?.(Object.freeze(diagnostic));}catch{/* Observer failures cannot retain animation resources. */}};
  const notify=(value:MapMotionState)=>{if(!ready)return;try{(o.onState as MapMotionOptions['onState'])?.(value);}catch{report({code:'MOTION_OBSERVER_FAILED',message:'A motion state observer failed.',path:'motion.onState'});}};
  const status=(run:Run,status:MapMotionState['status'],reason?:MapMotionReason):MapMotionState=>Object.freeze({status,requestId:run.id,kind:run.kind,viewId:run.kind==='camera'?run.viewId:undefined,progress:run.progress,duration:run.duration,reduced:run.reduced,applied:run.applied,reason});
  const readOpacity=()=>({value:root.style.getPropertyValue('opacity')??'',priority:stylePriority(root.style, 'opacity')??''});
  const sameOpacity=(a:Readonly<{value:string;priority:string}>,b:Readonly<{value:string;priority:string}>)=>a.value===b.value&&a.priority===b.priority;
  function cleanup(run:Run):MapMotionDiagnostic[]{
    run.outgoing?.remove();
    const errors:MapMotionDiagnostic[]=[];const handle=run.handle;run.handle=undefined;if(handle!==undefined)try{scheduler?.cancel(handle);}catch{errors.push({code:'MOTION_CANCEL_FAILED',message:'The frame scheduler failed to cancel a callback.',path:'motion.scheduler.cancel'});}
    if(run.fade&&opacityOwners.get(root)===run){try{if(run.fade.last&&sameOpacity(readOpacity(),run.fade.last)){if(run.fade.original)root.style.setProperty('opacity',run.fade.original,run.fade.priority);else root.style.removeProperty('opacity');}}catch{errors.push({code:'MOTION_STYLE_FAILED',message:'Unable to restore the owned opacity.',path:'motion.opacity'});}opacityOwners.delete(root);}
    return errors;
  }
  function end(run:Run,kind:'finished'|'cancelled'|'destroyed',reason?:MapMotionReason,error?:MapMotionDiagnostic){
    if(active!==run)return;active=undefined;const errors=cleanup(run),final=status(run,kind,reason);if(requestId===run.id)state=final;notify(final);if(error)report(error);for(const diagnostic of errors)report(diagnostic);run.resolve(error?invalid(error.code,error.message,error.path):{status:'ok',value:final});
  }
  const failRun=(run:Run,code:string,message:string,path='motion')=>end(run,'cancelled','error',{code,message,path});
  function changed(run:Run):MapMotionReason|undefined {
    if(destroyed||map.isDestroyed())return 'destroyed';if(map.getData()!==run.context.data)return 'source-changed';const frame=map.getFrame(),view=getMapView(frame,run.viewId);if(!view)return 'view-changed';
    if(frame.projectionModel.key!==run.context.projection||view.projectionModel.key!==run.context.viewProjection)return 'projection-changed';if(frame.width!==run.context.width||frame.height!==run.context.height||view.width!==run.context.viewWidth||view.height!==run.context.viewHeight)return 'resize';if(frame.layout!==run.context.layout||view.layout!==run.context.viewLayout||view.cameraLimits[0]!==run.context.limits[0]||view.cameraLimits[1]!==run.context.limits[1])return 'view-changed';
    if(run.kind==='camera'){const snapshot=map.captureState(),controlled=run.viewId==='main'?snapshot.options.camera!==undefined:snapshot.options.insets?.find(view=>view.id===run.viewId)?.camera!==undefined;if(controlled!==run.context.controlled)return 'external-camera';if(!applying&&!equalCamera(view.camera,run.actual))return 'external-camera';}
    if(run.fade?.last&&opacityOwners.get(root)===run&&!sameOpacity(readOpacity(),run.fade.last))return 'style-changed';return;
  }
  function apply(run:Run,progress:number):boolean {
    if(active!==run)return false;const reason=changed(run);if(reason){end(run,reason==='destroyed'?'destroyed':'cancelled',reason);return false;}run.progress=progress;
    let eased=progress;if(progress!==0&&progress!==1)try{eased=run.easing(progress);}catch{failRun(run,'MOTION_EASING_FAILED','The easing function failed.','motion.easing');return false;}
    if(!Number.isFinite(eased)||eased<0||eased>1){failRun(run,'INVALID_MOTION_EASING','Easing must return a finite value in [0,1].','motion.easing');return false;}
    // Blend the outgoing level on the same clock, including reverse camera motion.
    if(run.outgoing){
      run.outgoing.style.opacity=String(1-eased);
      if(run.kind==='fade'){run.applied=true;return true;}
    }
    if(run.kind==='fade'){
      if(!run.fade)return false;try{root.style.setProperty('opacity',String(run.fade.target*eased),'important');run.fade.last=readOpacity();run.applied=true;}catch{failRun(run,'MOTION_STYLE_FAILED','Unable to write owned opacity.','motion.opacity');return false;}return active===run;
    }
    const interpolate=(a:number,b:number)=>eased===0?a:eased===1?b:a*(1-eased)+b*eased;
    const desired=Object.freeze({zoom:interpolate(run.start.zoom,run.target.zoom),panX:interpolate(run.start.panX,run.target.panX),panY:interpolate(run.start.panY,run.target.panY)});run.requested=desired;
    if(equalCamera(desired,run.actual)){run.applied=true;return true;}
    try{applying=true;const result=run.viewId==='main'?map.setCamera({...desired}):map.setInsetCamera(run.viewId,{...desired});if(result.status==='invalid'){failRun(run,result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);return false;}}
    catch{failRun(run,'MOTION_CAMERA_FAILED','A camera update or its callback failed.','motion.camera');return false;}
    finally{applying=false;}
    if(active!==run)return false;const view=getMapView(map.getFrame(),run.viewId);if(!view){end(run,'cancelled','view-changed');return false;}run.actual=view.camera;run.applied=equalCamera(run.actual,desired);return true;
  }
  function reduced():boolean {if(policy==='always')return true;if(policy==='never')return false;if(query){const value=query.matches;if(typeof value!=='boolean')throw Error('Invalid media preference');preferred=value;}return preferred;}
  function complete(run:Run){if(apply(run,1))end(run,'finished');}
  function tick(run:Run,timestamp:number){
    run.handle=undefined;if(active!==run)return;
    try{
      if(!Number.isFinite(timestamp)||timestamp<run.lastTime){failRun(run,'MOTION_CLOCK_INVALID','Frame timestamps must remain finite and monotonic.','motion.scheduler');return;}
      run.lastTime=timestamp;if(++run.frames>frameBudget){failRun(run,'MOTION_FRAME_BUDGET','Animation exceeded its frame budget.');return;}
      const progress=Math.min(1,Math.max(0,(timestamp-run.startedAt)/run.duration));
      if(apply(run,progress)){if(progress===1)end(run,'finished');else{state=status(run,'running');notify(state);if(active===run)schedule(run);}}
    }catch{failRun(run,'MOTION_FRAME_FAILED','A motion frame or its platform resource failed.');}
  }
  function schedule(run:Run){
    if(active!==run)return;if(!scheduler){failRun(run,'MOTION_SCHEDULER_UNAVAILABLE','Provide a scheduler or use the owning window requestAnimationFrame.','motion.scheduler');return;}let synchronous=true,handle:number|undefined;
    try{
      handle=scheduler.request(timestamp=>{if(synchronous){failRun(run,'MOTION_SYNCHRONOUS_SCHEDULER','Frame callbacks must be asynchronous.','motion.scheduler.request');return;}tick(run,timestamp);});synchronous=false;
      if(!Number.isInteger(handle)||handle<0){failRun(run,'MOTION_SCHEDULER_INVALID','Scheduler handles must be nonnegative integers.','motion.scheduler.request');return;}
      if(active===run)run.handle=handle;else try{scheduler.cancel(handle);}catch{report({code:'MOTION_CANCEL_FAILED',message:'The frame scheduler failed to cancel a stale callback.',path:'motion.scheduler.cancel'});}
    }catch{synchronous=false;failRun(run,'MOTION_SCHEDULER_FAILED','The frame scheduler failed to request a callback.','motion.scheduler.request');}
  }
  function settings(input:unknown,withView:boolean):MapResult<{duration:number;easing:(progress:number)=>number;viewId:string}>{
    const value=own(input);if(!value)return invalid('INVALID_MOTION_SETTINGS','Expected plain animation settings.');for(const key of Object.keys(value))if(!['duration','easing',...(withView?['viewId']:[])].includes(key))return invalid('INVALID_MOTION_SETTINGS','Unknown animation setting.','motion.'+key);
    const time=value.duration??duration,curve=value.easing===undefined?defaultEasing:resolveMapMotionEasing(value.easing),viewId=value.viewId??'main';if(typeof time!=='number'||!Number.isFinite(time)||time<0||time>durationBudget||!curve||typeof viewId!=='string'||!viewId||viewId.length>2048)return invalid('INVALID_MOTION_SETTINGS','Invalid duration, easing or view identity.');return {status:'ok',value:{duration:time,easing:curve,viewId}};
  }
  function start(kind:'camera'|'fade',target:MapCamera|undefined,config:{duration:number;easing:(progress:number)=>number;viewId:string}):Promise<MapResult<MapMotionState>> {
    if(destroyed||map.isDestroyed())return Promise.resolve(invalid('MOTION_DESTROYED','Motion owner or map was destroyed.'));
    const frame=map.getFrame(),view=getMapView(frame,config.viewId);if(!view)return Promise.resolve(invalid('MOTION_VIEW_NOT_FOUND','The requested map view does not exist.','motion.viewId'));
    const snapshot=map.captureState(),controlled=config.viewId==='main'?snapshot.options.camera!==undefined:snapshot.options.insets?.find(view=>view.id===config.viewId)?.camera!==undefined;
    if(kind==='camera'&&controlled&&control==='reject')return Promise.resolve(invalid('MOTION_CONTROLLED_CAMERA','A controlled camera requires explicit controlled: propose mode.','motion.controlled'));
    const requested=kind==='camera'?camera(target,view.cameraLimits):view.camera;if(!requested)return Promise.resolve(invalid('INVALID_MOTION_CAMERA','Camera values must be finite and inside the view zoom limits.','motion.target'));
    if(kind==='fade'&&opacityOwners.has(root)&&opacityOwners.get(root)!==active)return Promise.resolve(invalid('MOTION_OPACITY_OWNED','Another motion owner currently owns map opacity.','motion.opacity'));
    const id=++requestId;if(active)end(active,'cancelled','superseded');if(requestId!==id||destroyed)return Promise.resolve({status:'ok',value:Object.freeze({status:'cancelled',requestId:id,kind,viewId:kind==='camera'?config.viewId:undefined,progress:0,duration:config.duration,reduced:false,applied:false,reason:'superseded'})});
    let resolve!:(result:MapResult<MapMotionState>)=>void;const promise=new Promise<MapResult<MapMotionState>>(done=>{resolve=done;});
    const run:Run={id,kind,viewId:config.viewId,duration:config.duration,easing:config.easing,context:{frame,data:snapshot.data,projection:frame.projectionModel.key,width:frame.width,height:frame.height,layout:frame.layout,viewProjection:view.projectionModel.key,viewLayout:view.layout,viewWidth:view.width,viewHeight:view.height,limits:view.cameraLimits,controlled},start:view.camera,target:requested,actual:view.camera,requested:undefined,fade:undefined,progress:0,applied:false,reduced:false,startedAt:0,lastTime:0,frames:0,handle:undefined,resolve};active=run;
    try{
      const beforeStart=changed(run);if(beforeStart){end(run,beforeStart==='destroyed'?'destroyed':'cancelled',beforeStart);return promise;}
      run.reduced=reduced();if(active!==run)return promise;
      if(!run.reduced&&run.duration>0&&beginBlend){
        const layer=beginBlend();
        if(layer)run.outgoing=layer;
      }
      if(kind==='fade'&&!run.outgoing){const original=readOpacity();let computed=original.value;if(typeof window.getComputedStyle==='function')computed=window.getComputedStyle(root).opacity||computed;if(active!==run)return promise;const opacity=computed.trim()===''?1:Number(computed);run.fade={original:original.value,priority:original.priority,target:Number.isFinite(opacity)&&opacity>=0&&opacity<=1?opacity:1,last:undefined};opacityOwners.set(root,run);}
      if(run.duration===0||run.reduced||kind==='camera'&&equalCamera(run.start,run.target)||kind==='fade'&&run.fade?.target===0){if(kind==='fade'){run.progress=1;run.applied=true;end(run,'finished');}else complete(run);return promise;}
      if(!scheduler){failRun(run,'MOTION_SCHEDULER_UNAVAILABLE','Provide a scheduler or use the owning window requestAnimationFrame.','motion.scheduler');return promise;}
      run.startedAt=scheduler.now();if(active!==run)return promise;run.lastTime=run.startedAt;if(!Number.isFinite(run.startedAt)){failRun(run,'MOTION_CLOCK_INVALID','The scheduler clock must be finite.','motion.scheduler.now');return promise;}
      if(kind==='fade'&&!run.outgoing){root.style.setProperty('opacity','0','important');run.fade!.last=readOpacity();run.applied=true;}
      state=status(run,'running');notify(state);if(active===run)schedule(run);
    }catch{failRun(run,'MOTION_START_FAILED','Unable to start motion with the configured clock, media query or styles.');}
    return promise;
  }
  const owner:MapMotion={
    animateCamera(target,input={}){const config=settings(input,true);return config.status==='invalid'?Promise.resolve(config):start('camera',target,config.value);},
    fadeIn(input={}){const config=settings(input,false);return config.status==='invalid'?Promise.resolve(config):start('fade',undefined,config.value);},
    cancel(){if(active)end(active,'cancelled','cancelled');},
    destroy(){if(destroyed)return;destroyed=true;if(active)end(active,'destroyed','destroyed');else{state=Object.freeze({...state,status:'destroyed',reason:'destroyed'});notify(state);}for(const remove of removers.splice(0))try{remove();}catch{/* Listener cleanup is independent. */}},
    getState:()=>state
  };
  try{
    if(policy==='respect'){const get=o.getMedia as MapMotionOptions['getMedia']??(typeof window.matchMedia==='function'?(query:string)=>window.matchMedia(query):undefined);if(get){query=get('(prefers-reduced-motion: reduce)');if(!query||typeof query.matches!=='boolean')throw Error('Invalid media query');preferred=query.matches;const change=(event:{matches?:boolean})=>{try{preferred=typeof event.matches==='boolean'?event.matches:!!query?.matches;if(preferred&&active){active.reduced=true;complete(active);}}catch{if(active)failRun(active,'MOTION_MEDIA_FAILED','The reduced-motion resource failed.','motion.getMedia');else report({code:'MOTION_MEDIA_FAILED',message:'The reduced-motion resource failed.',path:'motion.getMedia'});}};if(query.addEventListener&&query.removeEventListener){query.addEventListener('change',change);removers.push(()=>query?.removeEventListener?.('change',change));}else if(query.addListener&&query.removeListener){query.addListener(change);removers.push(()=>query?.removeListener?.(change));}}}
    const listen=(target:EventTarget,type:string,listener:EventListener)=>{target.addEventListener(type,listener,{capture:true,passive:true});removers.push(()=>target.removeEventListener(type,listener,{capture:true}));};
    const input=()=>{if(active)end(active,'cancelled','input');};for(const type of ['pointerdown','touchstart','wheel','dblclick','gesturestart'])listen(root,type,input);listen(root,'keydown',event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','=','0','Home','End','PageUp','PageDown','Enter','Escape'].includes((event as KeyboardEvent).key))input();});
    // Repainting a focused marker emits a descendant blur during animation.
    listen(window,'blur',event=>{if(event.target===window)input();});
    listen(window,'resize',()=>{if(active)end(active,'cancelled','resize');});
    removers.push(map.subscribe(event=>{const run=active;if(!run)return;try{if(event.type==='destroy'){owner.destroy();return;}const reason=changed(run);if(reason){end(run,reason==='destroyed'?'destroyed':'cancelled',reason);return;}if(event.type==='data'&&event.frame!==run.context.frame)end(run,'cancelled',event.sourceChanged?'source-changed':'data-changed');else if(event.type==='resize'&&event.frame!==run.context.frame)end(run,'cancelled','resize');else if(event.type==='camera'&&!(event.frame===run.context.frame&&event.viewId===run.viewId&&equalCamera(event.camera,run.actual))&&!(applying&&run.requested&&event.viewId===run.viewId&&equalCamera(event.camera,run.requested)))end(run,'cancelled','external-camera');}catch{failRun(run,'MOTION_FRAME_FAILED','Unable to inspect the current map during motion.');}},{types:['render','data','camera','resize','destroy']}));
    removers.push(map.onDestroy(()=>owner.destroy()));if(map.isDestroyed())throw Error('Map destroyed');ready=true;
  }catch{destroyed=true;for(const remove of removers.splice(0))try{remove();}catch{/* Complete setup rollback. */}return invalid('MOTION_SETUP_FAILED','Unable to attach motion listeners or the reduced-motion query.');}
  return {status:'ok',value:{motion:owner,canAnimate(){
    try{return !destroyed&&duration!==0&&!reduced();}catch{return false;}
  }}};
}
