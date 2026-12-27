import {fitFeatureCamera,isPreparedMap} from '@neural-maps/core';
import type {MapResult} from '@neural-maps/core';
import type {MapController,MapDrilldown,DrilldownOptions,DrilldownState,MapLevel,MapSnapshot} from './types.js';
import {snapshotOptions} from './snapshot.js';
import {createMotionOwner,readMotionOptions} from './motion.js';

const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:{code,message,path:'drilldown'}});
const validText=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=2048;
function prepareLevel(level:MapLevel):MapResult<MapLevel>{
  if(!level||!validText(level.id)||!validText(level.title)||!isPreparedMap(level.data))return invalid('INVALID_LEVEL','Levels require an ID, title and prepared source data.');
  const ids=new Set(level.data.features.map(f=>f.id)),links:Record<string,string>=Object.create(null);
  for(const [featureId,childId] of Object.entries(level.links??{})){if(!ids.has(featureId)||!validText(childId))return invalid('INVALID_LEVEL_LINK','Level links must reference original source features and valid child IDs.');links[featureId]=childId;}
  return {status:'ok',value:Object.freeze({id:level.id,title:level.title,data:level.data,options:snapshotOptions(level.options??{}),links:Object.freeze(links)})};
}

/** Optional navigation owner. Loaders choose sources; the engine infers no hierarchy. */
export function createDrilldown(controller:MapController,options:DrilldownOptions):MapResult<MapDrilldown>{
  if(controller.isDestroyed())return invalid('MAP_DESTROYED','Cannot navigate a destroyed map.');
  const root=prepareLevel(options.root);if(root.status==='invalid')return root;
  if(controller.getData()!==root.value.data)return invalid('ROOT_SOURCE_MISMATCH','The root level must own the controller’s current prepared source.');
  const maxDepth=options.maxDepth??32,maxCached=options.maxCachedLevels??8;
  if(!Number.isInteger(maxDepth)||maxDepth<1||maxDepth>128||!Number.isInteger(maxCached)||maxCached<0||maxCached>128)return invalid('INVALID_NAVIGATION_LIMIT','Navigation/cache limits are outside their supported range.');
  const cache=new Map<string,MapLevel>();
  for(const candidate of [root.value,...options.levels??[]]){const prepared=prepareLevel(candidate);if(prepared.status==='invalid')return prepared;if(cache.has(prepared.value.id))return invalid('DUPLICATE_LEVEL_ID','Level IDs must be unique.');cache.set(prepared.value.id,prepared.value);}
  const staticIds=new Set(cache.keys());
  const settings=options.transition;
  const config=settings===false||settings===undefined?undefined:readMotionOptions(settings);
  if((settings!==false&&settings!==undefined&&!config)||(config?.zoomToFeature!==undefined&&typeof config.zoomToFeature!=='boolean'))
    return invalid('INVALID_MOTION_OPTIONS','Expected plain transition settings and an optional boolean zoomToFeature.');
  const zoom=config?.zoomToFeature===true;
  if(config)delete config.zoomToFeature;
  // A bounded SVG snapshot bridges a change of projection or extent. Keep it
  // outside the live SVG and isolate clip IDs from picking, export and AT.
  let previous:HTMLElement|undefined;
  function captureLevel(){
    if(!zoom||!owner?.canAnimate())return;
    const root=controller.getElement(),surface=root.querySelector<HTMLElement>('.nm-map-surface');
    const svg=surface?.querySelector('svg[data-neural-map]');
    if(!surface||!svg||surface.querySelector('canvas,foreignObject,image')||svg.querySelectorAll('*').length>4096)return;
    const mask=root.ownerDocument.createElement('div');
    if(!mask.attachShadow)return;
    mask.setAttribute('data-map-outgoing','');
    mask.setAttribute('aria-hidden','true');
    mask.setAttribute('inert','');
    mask.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden;background:inherit';
    mask.attachShadow({mode:'closed'}).append(svg.cloneNode(true));
    return mask;
  }
  function beginBlend(){
    const mask=previous;
    previous=undefined;
    if(!mask)return;
    const surface=controller.getElement().querySelector('.nm-map-surface');
    if(!surface)return;
    surface.append(mask);
    return mask;
  }
  const transition=config?createMotionOwner(controller,config,beginBlend):undefined;
  if(transition?.status==='invalid')return transition;
  const owner=transition?.value,motion=owner?.motion;
  let current=root.value,destroyed=false,revision=0,pending:AbortController|undefined,loadingId:string|undefined;
  const path:Array<{level:MapLevel;snapshot:MapSnapshot;origin?:string}>=[{level:current,snapshot:controller.captureState()}];
  function state():DrilldownState{return Object.freeze({path:Object.freeze(path.map(entry=>Object.freeze({id:entry.level.id,title:entry.level.title}))),currentId:current.id,loadingId,destroyed});}
  function emit(){options.onChange?.(state());}
  let checkpoint:MapSnapshot|undefined;
  function rollback(){
    const saved=checkpoint;
    checkpoint=undefined;
    if(saved&&!controller.isDestroyed()&&controller.getData()===saved.data&&controller.captureState().options.camera===undefined)
      controller.setCamera(saved.camera);
  }
  function focusCamera(snapshot:MapSnapshot,featureId?:string){
    if(!zoom||!featureId||snapshot.options.camera!==undefined||!owner?.canAnimate())return;
    if(snapshot.options.navigation?.syncInsetZoom&&snapshot.options.insets?.length)return;
    const frame=controller.getFrame();
    const target=fitFeatureCamera(frame,featureId);
    return target&&target.zoom>snapshot.camera.zoom?target:undefined;
  }
  function returnToParent(snapshot:MapSnapshot,featureId?:string){
    const focus=focusCamera(snapshot,featureId);
    if(!focus||!motion){fadeAcceptedLevel();return;}
    const request=revision;
    checkpoint=snapshot;
    const staged=controller.setCamera(focus);
    if(request!==revision)return;
    if(staged.status==='invalid'){checkpoint=undefined;fadeAcceptedLevel();return;}
    if(controller.getData()!==snapshot.data){checkpoint=undefined;return;}
    void motion.animateCamera(snapshot.camera).then(result=>{
      if(request!==revision)return;
      if(result.status==='invalid'){rollback();visualError(result.diagnostic);}
      else if(result.value.reason==='resize')rollback();
      else checkpoint=undefined;
    });
  }
  function cancel(announce=true){previous=undefined;revision++;pending?.abort();pending=undefined;const wasLoading=loadingId!==undefined;loadingId=undefined;motion?.cancel();rollback();if(wasLoading&&announce)emit();}
  function prune(){const pinned=new Set([...staticIds,...path.map(entry=>entry.level.id)]);let extra=0;for(const id of cache.keys())if(!pinned.has(id))extra++;for(const id of cache.keys()){if(extra<=maxCached)break;if(!pinned.has(id)){cache.delete(id);extra--;}}}
  function remember(level:MapLevel){cache.delete(level.id);cache.set(level.id,level);prune();}
  function failure(result:Extract<MapResult<never>,{status:'invalid'}>):typeof result{options.onError?.(result.diagnostic);return result;}
  function visualError(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic']){
    try{options.onError?.(diagnostic);}catch{/* A visual callback cannot undo an accepted level. */}
  }
  function fadeAcceptedLevel(){
    if(!motion)return;
    const request=revision;
    void motion.fadeIn().then(result=>{
      if(result.status==='ok'||destroyed||request!==revision)return;
      visualError(result.diagnostic);
    });
  }
  async function drillTo(id:string,featureId?:string):Promise<MapResult<MapLevel>>{
    if(destroyed)return invalid('NAVIGATION_DESTROYED','Navigation has been destroyed.');
    if(controller.getData()!==current.data)return invalid('NAVIGATION_SOURCE_CHANGED','The renderer source changed outside this navigator.');
    if(!validText(id))return invalid('INVALID_LEVEL_ID','Expected a valid level ID.');
    if(featureId!==undefined&&!current.data.features.some(f=>f.id===featureId))return invalid('UNKNOWN_FEATURE','Navigation can only originate from an original source feature.');
    if(path.some(entry=>entry.level.id===id))return invalid('DRILLDOWN_CYCLE','Use drillUp to return to an ancestor level.');
    if(path.length>=maxDepth)return invalid('DRILLDOWN_DEPTH','The navigation depth budget has been reached.');
    cancel(false);const request=revision,abort=new AbortController();pending=abort;loadingId=id;emit();
    try{
      let level=cache.get(id);
      if(!level){if(!options.load)throw new Error('No source loader is configured for '+id+'.');const candidate=await options.load(id,{signal:abort.signal,from:current,featureId});if(destroyed||request!==revision||abort.signal.aborted)return invalid('DRILLDOWN_CANCELLED','Navigation was cancelled.');const prepared=prepareLevel(candidate);if(prepared.status==='invalid')return failure(prepared);if(prepared.value.id!==id)return failure(invalid('LEVEL_ID_MISMATCH','The loader returned a different level ID.'));level=prepared.value;}
      // Always yield before committing so click/selection handlers finish first.
      await Promise.resolve();if(destroyed||request!==revision||abort.signal.aborted)return invalid('DRILLDOWN_CANCELLED','Navigation was cancelled.');
      if(controller.getData()!==current.data)return failure(invalid('NAVIGATION_SOURCE_CHANGED','The renderer source changed while detail was loading.'));
      const parent=path[path.length-1]!;
      parent.snapshot=controller.captureState();
      const focus=focusCamera(parent.snapshot,featureId);
      if(focus&&motion){
        checkpoint=parent.snapshot;
        const moved=await motion.animateCamera(focus);
        if(destroyed||request!==revision||abort.signal.aborted)return invalid('DRILLDOWN_CANCELLED','Navigation was cancelled.');
        if(moved.status==='invalid'){rollback();return failure(moved);}
        if(moved.value.status!=='finished'||controller.getData()!==current.data){
          if(moved.value.reason==='resize'||moved.value.reason==='input')rollback();
          else checkpoint=undefined;
          return invalid('DRILLDOWN_CANCELLED','The camera transition was interrupted.');
        }
      }
      const outgoing=captureLevel();
      const merged={...path[0]!.snapshot.options,data:[],markers:[],insets:[],annotationLayers:[],rasterLayers:[],pointLayers:[],routeLayers:[],areaLayers:[],tileLayers:[],hiddenLayers:undefined,camera:undefined,selectedId:undefined,selectedArea:undefined,...level.options,title:level.title},result=controller.update(level.data,merged);
      if(result.status==='invalid'){rollback();return failure(result);}
      checkpoint=undefined;
      parent.origin=focus?featureId:undefined;
      current=level;path.push({level,snapshot:controller.captureState()});loadingId=undefined;pending=undefined;remember(level);previous=outgoing;fadeAcceptedLevel();previous=undefined;return {status:'ok',value:level};
    }catch(error){if(destroyed||request!==revision||abort.signal.aborted)return invalid('DRILLDOWN_CANCELLED','Navigation was cancelled.');rollback();return failure(invalid('DRILLDOWN_LOAD_ERROR',error instanceof Error?error.message:'Unable to load geographic detail.'));}
    finally{if(request===revision){loadingId=undefined;pending=undefined;emit();}}
  }
  function drillUp(index?:number):MapResult<MapLevel>{
    if(destroyed)return invalid('NAVIGATION_DESTROYED','Navigation has been destroyed.');const target=index??Math.max(0,path.length-2);
    if(!Number.isInteger(target)||target<0||target>=path.length)return invalid('INVALID_ANCESTOR','Expected an existing breadcrumb index.');cancel(false);
    if(target===path.length-1){emit();return {status:'ok',value:current};}
    const outgoing=captureLevel(),entry=path[target]!,result=controller.restoreState(entry.snapshot);if(result.status==='invalid')return failure(result);
    path.splice(target+1);current=entry.level;loadingId=undefined;prune();previous=outgoing;returnToParent(entry.snapshot,entry.origin);previous=undefined;emit();return {status:'ok',value:current};
  }

  let unsubscribe=()=>{};
  const navigator:MapDrilldown={getState:state,getCurrent:()=>current,drillTo,drillFeature(featureId){if(destroyed)return Promise.resolve(invalid('NAVIGATION_DESTROYED','Navigation has been destroyed.'));const target=current.links?.[featureId];return target?drillTo(target,featureId):Promise.resolve(invalid('NO_DRILLDOWN','This source feature has no configured detail level.'));},drillUp,cancel:()=>cancel(),destroy(){if(destroyed)return;cancel(false);destroyed=true;motion?.destroy();cache.clear();path.length=0;unsubscribe();}};
  unsubscribe=controller.onDestroy(()=>navigator.destroy());return {status:'ok',value:navigator};
}
