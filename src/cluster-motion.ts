import {replaceMapContent} from './render-fragment.js';
import {stylePriority} from './style-priority.js';
import {prepareClusterMotionOptions} from './cluster-motion-options.js';
import {getVisiblePointAt,isPreparedPointImage} from '@neural-maps/core';
import type {MapFrame,MapDiagnostic,MapResult,PreparedMap} from '@neural-maps/core';
import type {MapController,MapOptions} from './types.js';
import {getMapViewTargets,mapTargetKey} from './view-registry.js';
import type {MapViewTargets} from './view-registry.js';
import {serializePoint} from './svg.js';
import {getFrameMapPatterns,serializePatternDefinitions} from './patterns.js';
import {getPointImageGlyph} from './point-image-svg.js';
import {resolvePointImage} from './point-image-resources.js';
import {matchClusterMotion,sampleClusterMotion,ClusterMotionBudgetError} from './cluster-motion-kernel.js';
import type {ClusterMotionGlyph,ClusterMotionTrack} from './cluster-motion-kernel.js';
import type {MapClusterMotion,MapClusterMotionOptions,MapClusterMotionState,MapClusterMotionReason,MapClusterMotionScheduler} from './cluster-motion-types.js';
export type * from './cluster-motion-types.js';
const ns='http://www.w3.org/2000/svg',owners=new WeakMap<MapController,MapClusterMotion>();let sequence=0;
interface View {readonly id:string;readonly frame:MapFrame;readonly signature:string;readonly target:MapViewTargets;readonly glyphs:readonly ClusterMotionGlyph[];readonly layerIds:ReadonlySet<string>;}
interface Snapshot {readonly frame:MapFrame;readonly data:PreparedMap;readonly options:MapOptions;readonly views:readonly View[];readonly imageRevision:number;readonly visits:number;}
interface AnimatedView {readonly view:View;readonly tracks:readonly ClusterMotionTrack[];}
interface ElementPose {readonly wrapper:SVGGElement;readonly shape:SVGGElement;readonly key:string;readonly baseRadius:number;}
interface Lease {readonly property:'filter'|'opacity';readonly hidden:string;readonly node:SVGElement|HTMLCanvasElement;readonly value:string;readonly priority:string;}
class MotionFailure extends Error {constructor(readonly reason:MapClusterMotionReason,message:string){super(message);}}
/** Optional bounded presentation owner. Accepted Core frames continue to own picking and exports. */
export function createMapClusterMotion(map:MapController,input:MapClusterMotionOptions={}):MapResult<MapClusterMotion>{
 const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_CLUSTER_MOTION',message,path:'clusterMotion'}});
 if(!map||map.isDestroyed()||owners.has(map))return invalid('Expected a live map without another cluster-motion owner.');
 let options:Readonly<MapClusterMotionOptions>;try{options=prepareClusterMotionOptions(input);}catch(error){return invalid(error instanceof Error?error.message:'Invalid motion options.');}
 const duration=options.duration??240,maxGlyphs=options.maxGlyphs??1024,maxVisits=options.maxMembershipVisits??100_000,maxCharacters=options.maxSvgCharacters??2_000_000;
 if(!Number.isFinite(duration)||duration<0||duration>2000||!Number.isInteger(maxGlyphs)||maxGlyphs<1||maxGlyphs>8192||!Number.isInteger(maxVisits)||maxVisits<1||maxVisits>2_000_000||!Number.isInteger(maxCharacters)||maxCharacters<1024||maxCharacters>8_000_000||options.layers!==undefined&&(!Array.isArray(options.layers)||options.layers.length>4096||options.layers.some(id=>typeof id!=='string'||!id)||new Set(options.layers).size!==options.layers.length)||options.onState!==undefined&&typeof options.onState!=='function'||options.respectReducedMotion!==undefined&&typeof options.respectReducedMotion!=='boolean'||options.reducedMotion!==undefined&&typeof options.reducedMotion!=='boolean')return invalid('Expected bounded motion settings, unique layer IDs and valid callbacks.');
 const root=map.getElement(),document=root.ownerDocument,window=document.defaultView;if(!window)return invalid('Expected an owned Web document.');
 const scheduler:MapClusterMotionScheduler|undefined=options.scheduler??(typeof window.requestAnimationFrame==='function'&&typeof window.cancelAnimationFrame==='function'?{now:()=>window.performance.now(),request:callback=>window.requestAnimationFrame(callback),cancel:handle=>window.cancelAnimationFrame(handle)}:undefined);
 if(scheduler&&[scheduler.now,scheduler.request,scheduler.cancel].some(fn=>typeof fn!=='function'))return invalid('Expected a complete animation scheduler.');
 const requested=options.layers?new Set(options.layers):undefined,namespace='nm-cluster-motion-'+(++sequence);let media:MediaQueryList|undefined;try{media=options.respectReducedMotion!==false?window.matchMedia?.('(prefers-reduced-motion: reduce)'):undefined;}catch{}
 let destroyed=false,active=false,reason:MapClusterMotionReason='initial',revision=0,progress=1,diagnostic:MapDiagnostic|undefined,baseline:Snapshot|undefined,animated:readonly AnimatedView[]=[],start=0,keySequence=0,raf:number|undefined,generation=0,busy=false;
 let overlays:SVGGElement[]=[],leases:Lease[]=[],leaseValues=new WeakMap<Element,Lease>(),elements=new Map<string,ElementPose>(),glyphCount=0,removeEvents=()=>{},removeDestroy=()=>{};
 const state=():MapClusterMotionState=>Object.freeze({destroyed,active,reason,glyphs:glyphCount,progress,revision,diagnostic});
 const notify=()=>{try{options.onState?.(state());}catch{/* Observers cannot interrupt restoration or map destruction. */}};
 function restore(){if(raf!==undefined){scheduler?.cancel(raf);raf=undefined;}generation++;for(const overlay of overlays)overlay.remove();overlays=[];for(const lease of leases)if(lease.node.style.getPropertyValue(lease.property)===lease.hidden){if(lease.value)lease.node.style.setProperty(lease.property,lease.value,lease.priority);else lease.node.style.removeProperty(lease.property);}leases=[];leaseValues=new WeakMap();elements.clear();}
 function end(next:MapClusterMotionReason,error?:unknown){restore();active=false;animated=[];glyphCount=0;progress=1;reason=next;diagnostic=error?Object.freeze({code:'CLUSTER_MOTION_'+next.replaceAll('-','_').toUpperCase(),message:error instanceof Error?error.message:String(error),path:'clusterMotion'}):undefined;notify();}
 function capture():Snapshot{
  const frame=map.getFrame(),saved=map.captureState(),sourceLayers=saved.options.pointLayers??[],eligible=new Set(sourceLayers.filter(layer=>requested?requested.has(layer.id):layer.cluster.enabled).map(layer=>layer.id));if(requested)for(const id of requested)if(!sourceLayers.some(layer=>layer.id===id))throw new MotionFailure('source-changed','An explicitly selected motion layer is absent from the source.');
  // Grid coordinates change during zoom even when membership is identical.
  // Bucket by a member, then compare the complete list before reusing a glyph.
  const bucket=(view:string,point:ClusterMotionGlyph['point'])=>JSON.stringify([view,point.layerId,point.memberIds[0]??point.id,point.memberIds.length]);
  let count=0,members=0;const views:View[]=[];const previous=new Map<string,ClusterMotionGlyph[]>();for(const view of baseline?.views??[])for(const glyph of view.glyphs){const key=bucket(view.id,glyph.point),found=previous.get(key);if(found)found.push(glyph);else previous.set(key,[glyph]);}for(const view of animated)for(const track of view.tracks){const key=bucket(view.view.id,track.point),found=previous.get(key),glyph={key:track.key,point:track.point,x:0,y:0,radius:0,alpha:0};if(found){if(!found.some(item=>item.key===glyph.key))found.push(glyph);}else previous.set(key,[glyph]);}
  for(const input of [{id:'main',frame,inset:undefined},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame,inset}))]){
   const target=getMapViewTargets(root,input.id);if(!target||target.frame!==input.frame)throw new MotionFailure('missing-slot','Accepted view targets are unavailable.');const layers=input.frame.pointLayers.filter(layer=>eligible.has(layer.id));for(const layer of layers){count+=layer.drawCount;if(count>maxGlyphs)throw new MotionFailure('glyph-budget','The accepted scene exceeds its cluster-animation glyph budget.');}
   const glyphs:ClusterMotionGlyph[]=[];for(const layer of layers)for(let index=0;index<layer.drawCount;index++){const point=getVisiblePointAt(layer,index);if(!point)continue;members+=point.memberIds.length;if(members>maxVisits)throw new MotionFailure('membership-budget','The accepted scene exceeds its original-membership animation budget.');if(point.radius>0){let identity:string|undefined;for(const candidate of previous.get(bucket(input.id,point))??[]){if(candidate.point===point||candidate.point.memberIds===point.memberIds){identity=candidate.key;break;}if(candidate.point.memberIds.length!==point.memberIds.length)continue;let equal=true;for(let member=0;member<point.memberIds.length;member++){if(++members>maxVisits)throw new MotionFailure('membership-budget','Membership identity checks exceeded the animation work budget.');if(candidate.point.memberIds[member]!==point.memberIds[member]){equal=false;break;}}if(equal){identity=candidate.key;break;}}glyphs.push({key:identity??namespace+'-glyph-'+(++keySequence),point,x:point.x,y:point.y,radius:point.radius,alpha:1});}}
   views.push({id:input.id,frame:input.frame,signature:JSON.stringify([input.frame.width,input.frame.height,input.inset?.bounds,input.inset?.shape,input.inset?.field]),target,glyphs,layerIds:new Set(layers.map(layer=>layer.id))});
  }
  return {frame,data:saved.data,options:saved.options,views,imageRevision:saved.options.pointImages?.getState().revision??-1,visits:members};
 }
 function reduced(){return options.reducedMotion===true||options.respectReducedMotion!==false&&!!media?.matches;}
 function lease(node:SVGElement|HTMLCanvasElement,pending:Lease[],seen:Set<Element>){
  if(seen.has(node))return;
  seen.add(node);
  // Interactive SVG glyphs transition opacity on hover. Mask their paint
  // independently so releasing the overlay restores them in the same frame
  // without disabling hit testing, forcing layout or fading in a second time.
  const property=node.hasAttribute('data-map-item-paint')?'filter':'opacity';
  pending.push(leaseValues.get(node)??{node,property,hidden:property==='filter'?'opacity(0)':'0',
    value:node.style.getPropertyValue(property),priority:stylePriority(node.style,property)??''});
 }
 function install(snapshot:Snapshot,views:readonly AnimatedView[]){
  const pending:SVGGElement[]=[],hidden:Lease[]=[],seen=new Set<Element>(),poses=new Map<string,ElementPose>();let characters=0,total=0;const account=(size:number)=>{characters+=size;if(characters>maxCharacters)throw new MotionFailure('glyph-budget','Animation SVG exceeds its explicit XML character budget.');};
  for(const item of views){const view=item.view,tracksByLayer=new Map<string,ClusterMotionTrack[]>();for(const track of item.tracks){total++;if(total>maxGlyphs)throw new MotionFailure('glyph-budget','Animation exceeds its simultaneous glyph budget.');const found=tracksByLayer.get(track.point.layerId);if(found)found.push(track);else tracksByLayer.set(track.point.layerId,[track]);}
   for(const output of view.target.pointOutputs){if(!output.layerIds.some(id=>view.layerIds.has(id)))continue;if(output.layerIds.some(id=>!view.layerIds.has(id)))throw new MotionFailure('surface-cohort','A shared accepted Canvas/GPU output contains layers outside the animation cohort.');lease(output.canvas,hidden,seen);}
   for(const [layerId,tracks]of tracksByLayer){const slot=view.target.slots.get(mapTargetKey({kind:'point',layerId}));if(!slot)throw new MotionFailure('missing-slot','A point animation slot is unavailable.');const overlay=document.createElementNS(ns,'g');overlay.setAttribute('data-map-cluster-motion',namespace);overlay.setAttribute('aria-hidden','true');overlay.setAttribute('pointer-events','none');overlay.style.pointerEvents='none';
    const patternNamespace=namespace+'-'+pending.length,definitions=serializePatternDefinitions(getFrameMapPatterns(view.frame),patternNamespace);if(definitions.status==='invalid')throw new MotionFailure('render-failed',definitions.diagnostic.message);account(definitions.value.length);if(definitions.value){const holder=document.createElementNS(ns,'g');replaceMapContent(holder,definitions.value);overlay.append(...holder.childNodes);}const assets=new Set<number>();
    for(const track of tracks){const point=track.point;if(isPreparedPointImage(point.symbol)){const ready=resolvePointImage(snapshot.options.pointImages,point.symbol),glyph=getPointImageGlyph(point,snapshot.options.pointImages,patternNamespace);if(ready.status==='ok'&&glyph?.definitionId&&!assets.has(ready.value.assetId)){assets.add(ready.value.assetId);account(ready.value.pngDataUrl.length+256);const defs=document.createElementNS(ns,'defs'),image=document.createElementNS(ns,'image');image.id=glyph.definitionId;image.setAttribute('href',ready.value.pngDataUrl);image.setAttribute('width','1');image.setAttribute('height','1');image.setAttribute('preserveAspectRatio','none');defs.append(image);overlay.append(defs);}}
     const markup=serializePoint({...point,x:0,y:0},snapshot.options,patternNamespace,view.id,view.frame,view.frame.pointLayers.find(layer=>layer.id===layerId)?.type??'point',patternNamespace);account(markup.length+512);const holder=document.createElementNS(ns,'g');replaceMapContent(holder,markup);const wrapper=holder.firstElementChild as SVGGElement|undefined;if(!wrapper)continue;wrapper.removeAttribute('data-point');wrapper.removeAttribute('data-layer');wrapper.removeAttribute('tabindex');wrapper.removeAttribute('role');wrapper.removeAttribute('aria-label');wrapper.setAttribute('data-cluster-motion-key',track.key);const shape=document.createElementNS(ns,'g'),label=wrapper.querySelector<SVGTextElement>('[data-map-cluster-count]');for(const child of [...wrapper.childNodes])if(child!==label)shape.append(child);wrapper.replaceChildren(shape);if(label)wrapper.append(label);overlay.append(wrapper);poses.set(track.key,{wrapper,shape,key:track.key,baseRadius:point.radius});
    }
    for(const native of slot.querySelectorAll<SVGElement>('[data-point]'))lease(native,hidden,seen);pending.push(overlay);overlaySlots.set(overlay,slot);
   }
  }
  if(snapshot.options.pointImages?.getState().revision!==undefined&&snapshot.options.pointImages.getState().revision!==snapshot.imageRevision)throw new MotionFailure('resource-changed','Image resources changed during animation preparation.');if(map.isDestroyed()||map.getFrame()!==snapshot.frame)throw new MotionFailure('render-failed','The accepted frame changed during animation preparation.');
  restore();leases=hidden;for(const entry of hidden)leaseValues.set(entry.node,entry);overlays=pending;elements=poses;for(const entry of hidden)entry.node.style.setProperty(entry.property,entry.hidden,'important');for(const overlay of pending)overlaySlots.get(overlay)!.append(overlay);glyphCount=total;
 }
 const overlaySlots=new WeakMap<SVGGElement,SVGElement>();
 function draw(time:number){if(!Number.isFinite(time))throw new MotionFailure('render-failed','The animation clock must be finite.');progress=duration?Math.min(1,Math.max(0,(time-start)/duration)):1;const eased=progress*progress*(3-2*progress);for(const item of animated)for(const track of item.tracks){const entry=elements.get(track.key);if(!entry)continue;const from=track.from,to=track.to,x=from.x+(to.x-from.x)*eased,y=from.y+(to.y-from.y)*eased,radius=from.radius+(to.radius-from.radius)*eased,alpha=from.alpha+(to.alpha-from.alpha)*eased;entry.wrapper.setAttribute('transform',`translate(${x},${y})`);entry.wrapper.setAttribute('opacity',String(alpha));if(entry.wrapper.hasAttribute('data-map-item-paint'))entry.wrapper.style.setProperty('--nm-item-motion-alpha',String(alpha));entry.shape.setAttribute('transform',`scale(${radius/entry.baseRadius})`);}if(progress>=1){end('complete');return;}const epoch=generation;raf=scheduler!.request(next=>{raf=undefined;if(!destroyed&&active&&epoch===generation)try{draw(next);}catch(error){end('render-failed',error);}});}
 function refresh():MapResult<MapClusterMotionState>{
  if(destroyed)return invalid('Cluster-motion owner was destroyed.');if(busy)return {status:'ok',value:state()};busy=true;
  try{const next=capture(),before=baseline;revision++;if(!before){baseline=next;end('initial');return {status:'ok',value:state()};}
   if(before.frame===next.frame&&before.views.every((view,index)=>view.target===next.views[index]?.target))return {status:'ok',value:state()};
   const time=scheduler?.now()??0;if(!Number.isFinite(time))throw new MotionFailure('render-failed','The animation clock must be finite.');const at=active?progress:1;
   if(reduced()||duration===0){baseline=next;end('reduced-motion');return {status:'ok',value:state()};}if(!scheduler){baseline=next;end('unavailable-scheduler');return {status:'ok',value:state()};}
   if(before.data!==next.data||before.options.pointLayers!==next.options.pointLayers){baseline=next;end('source-changed');return {status:'ok',value:state()};}
   if(before.options.pointImages!==next.options.pointImages||before.imageRevision!==next.imageRevision){baseline=next;end('resource-changed');return {status:'ok',value:state()};}
   if(before.options.appearance!==next.options.appearance||before.options.theme!==next.options.theme||before.options.patterns!==next.options.patterns){baseline=next;end('presentation-changed');return {status:'ok',value:state()};}
   if(before.views.length!==next.views.length||before.views.some((view,index)=>view.id!==next.views[index]?.id||view.signature!==next.views[index]?.signature||view.frame.layout!==next.views[index]?.frame.layout)){baseline=next;end('incompatible-view');return {status:'ok',value:state()};}
   const staged:AnimatedView[]=[];let totalVisits=next.visits,totalGlyphs=0;for(const view of next.views){const old=before.views.find(item=>item.id===view.id)!,running=animated.find(item=>item.view.id===view.id),present=active&&running?sampleClusterMotion(running.tracks,at)
     // Do not feed barely-started, already superseded splits into every
     // subsequent camera frame. Their memberships otherwise multiply.
     .filter(glyph=>glyph.alpha>=.025):old.glyphs,t=old.frame.viewTransform,u=view.frame.viewTransform,scale=u.scale/t.scale,rebased=present.map(glyph=>({...glyph,x:glyph.x*scale+u.offsetX-t.offsetX*scale,y:glyph.y*scale+u.offsetY-t.offsetY*scale})),matched=matchClusterMotion(rebased,view.glyphs,maxGlyphs,maxVisits-totalVisits);totalVisits+=matched.visits;totalGlyphs+=matched.tracks.length;if(totalGlyphs>maxGlyphs)throw new MotionFailure('glyph-budget','All owning views exceed the simultaneous animation glyph budget.');staged.push({view,tracks:matched.tracks});}
   if(staged.every(item=>item.tracks.every(track=>track.from.x===track.to.x&&track.from.y===track.to.y&&track.from.radius===track.to.radius&&track.from.alpha===track.to.alpha))){baseline=next;end('complete');return {status:'ok',value:state()};}
   install(next,staged);baseline=next;animated=staged;start=time;progress=0;active=true;reason='running';diagnostic=undefined;draw(time);if(!destroyed)notify();return {status:'ok',value:state()};
  }catch(error){baseline=undefined;const next=error instanceof MotionFailure?error.reason:error instanceof ClusterMotionBudgetError?error.reason:'render-failed';end(next,error);return {status:'ok',value:state()};}finally{busy=false;if(!destroyed&&baseline&&map.getFrame()!==baseline.frame)queueMicrotask(()=>{if(!destroyed)refresh();});}
 }
 function preference(){if(reduced())end('reduced-motion');}
 function destroy(){if(destroyed)return;destroyed=true;removeEvents();removeDestroy();media?.removeEventListener?.('change',preference);end('destroyed');baseline=undefined;owners.delete(map);}
 const owner:MapClusterMotion=Object.freeze({refresh,cancel(){end('cancelled');baseline=undefined;},getState:state,destroy});owners.set(map,owner);removeEvents=map.subscribe(()=>{refresh();},{types:['render']});removeDestroy=map.onDestroy(destroy);media?.addEventListener?.('change',preference);refresh();return {status:'ok',value:owner};
}
