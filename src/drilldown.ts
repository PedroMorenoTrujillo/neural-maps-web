import {isPreparedMap} from '@neural-maps/core';
import type {MapResult} from '@neural-maps/core';
import type {MapController,MapDrilldown,DrilldownOptions,DrilldownState,MapLevel,MapSnapshot} from './types.js';
import {snapshotOptions} from './snapshot.js';
import {createMapMotion} from './motion.js';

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
  const transition=options.transition===false||options.transition===undefined
    ?undefined:createMapMotion(controller,options.transition);
  if(transition?.status==='invalid')return transition;
  const motion=transition?.value;
  let current=root.value,destroyed=false,revision=0,pending:AbortController|undefined,loadingId:string|undefined;
  const path:Array<{level:MapLevel;snapshot:MapSnapshot}>=[{level:current,snapshot:controller.captureState()}];
  function state():DrilldownState{return Object.freeze({path:Object.freeze(path.map(entry=>Object.freeze({id:entry.level.id,title:entry.level.title}))),currentId:current.id,loadingId,destroyed});}
  function emit(){options.onChange?.(state());}
  function cancel(announce=true){revision++;pending?.abort();pending=undefined;const wasLoading=loadingId!==undefined;loadingId=undefined;motion?.cancel();if(wasLoading&&announce)emit();}
  function prune(){const pinned=new Set([...staticIds,...path.map(entry=>entry.level.id)]);let extra=0;for(const id of cache.keys())if(!pinned.has(id))extra++;for(const id of cache.keys()){if(extra<=maxCached)break;if(!pinned.has(id)){cache.delete(id);extra--;}}}
  function remember(level:MapLevel){cache.delete(level.id);cache.set(level.id,level);prune();}
  function failure(result:Extract<MapResult<never>,{status:'invalid'}>):typeof result{options.onError?.(result.diagnostic);return result;}
  function fadeAcceptedLevel(){
    if(!motion)return;
    const request=revision;
    void motion.fadeIn().then(result=>{
      if(result.status==='ok'||destroyed||request!==revision)return;
      try{options.onError?.(result.diagnostic);}catch{/* A visual callback cannot undo an accepted level. */}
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
      path[path.length-1]!.snapshot=controller.captureState();
      const merged={...path[0]!.snapshot.options,data:[],markers:[],insets:[],annotationLayers:[],rasterLayers:[],pointLayers:[],routeLayers:[],areaLayers:[],tileLayers:[],hiddenLayers:undefined,camera:undefined,selectedId:undefined,selectedArea:undefined,...level.options,title:level.title},result=controller.update(level.data,merged);if(result.status==='invalid')return failure(result);
      current=level;path.push({level,snapshot:controller.captureState()});loadingId=undefined;pending=undefined;remember(level);fadeAcceptedLevel();return {status:'ok',value:level};
    }catch(error){if(destroyed||request!==revision||abort.signal.aborted)return invalid('DRILLDOWN_CANCELLED','Navigation was cancelled.');return failure(invalid('DRILLDOWN_LOAD_ERROR',error instanceof Error?error.message:'Unable to load geographic detail.'));}
    finally{if(request===revision){loadingId=undefined;pending=undefined;emit();}}
  }
  function drillUp(index?:number):MapResult<MapLevel>{
    if(destroyed)return invalid('NAVIGATION_DESTROYED','Navigation has been destroyed.');const target=index??Math.max(0,path.length-2);
    if(!Number.isInteger(target)||target<0||target>=path.length)return invalid('INVALID_ANCESTOR','Expected an existing breadcrumb index.');cancel(false);
    if(target===path.length-1){emit();return {status:'ok',value:current};}
    const entry=path[target]!,result=controller.restoreState(entry.snapshot);if(result.status==='invalid')return failure(result);
    path.splice(target+1);current=entry.level;loadingId=undefined;prune();fadeAcceptedLevel();emit();return {status:'ok',value:current};
  }

  let unsubscribe=()=>{};
  const navigator:MapDrilldown={getState:state,getCurrent:()=>current,drillTo,drillFeature(featureId){if(destroyed)return Promise.resolve(invalid('NAVIGATION_DESTROYED','Navigation has been destroyed.'));const target=current.links?.[featureId];return target?drillTo(target,featureId):Promise.resolve(invalid('NO_DRILLDOWN','This source feature has no configured detail level.'));},drillUp,cancel:()=>cancel(),destroy(){if(destroyed)return;cancel(false);destroyed=true;motion?.destroy();cache.clear();path.length=0;unsubscribe();}};
  unsubscribe=controller.onDestroy(()=>navigator.destroy());return {status:'ok',value:navigator};
}
