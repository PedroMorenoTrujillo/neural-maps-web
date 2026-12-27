import type {MapResult,PreparedMap} from '@neural-maps/core';
import type {MapController,MapOptions} from './types.js';

const optionKeys=['theme','appearance','navigation','labels','tooltip','colorLegend','bubbleLegend','showLegend','legendPosition','showLabels','showControls','canvasThreshold','title','description','wheel','touchInteraction','hiddenLayers'] as const;
type OptionKey=typeof optionKeys[number];
type WithoutCallbacks<T>=T extends (...args:any[])=>any?never:T extends readonly (infer Item)[]?readonly WithoutCallbacks<Item>[]:T extends object?{readonly [Key in keyof T]:WithoutCallbacks<T[Key]>}:T;
/** Complete option properties are replaced, following MapController.updateOptions semantics. */
export type MapResponsivePatch=WithoutCallbacks<Pick<MapOptions,OptionKey>>;
export interface MapResponsiveCondition {
  readonly minWidth?:number;readonly maxWidth?:number;readonly minHeight?:number;readonly maxHeight?:number;
  /** Evaluate application state in addition to container dimensions. Call refresh() when that state changes. */
  readonly matches?:(size:Readonly<{width:number;height:number}>)=>boolean;
}
export interface MapResponsiveRule {readonly id:string;readonly condition?:MapResponsiveCondition;readonly options:MapResponsivePatch;}
export interface MapResponsiveDiagnostic {readonly code:string;readonly message:string;readonly path:string;}
export interface MapResponsiveState {
  readonly enabled:boolean;readonly destroyed:boolean;readonly status:'ready'|'error'|'destroyed';readonly revision:number;
  readonly width:number;readonly height:number;readonly activeRuleIds:readonly string[];readonly ownedKeys:readonly OptionKey[];
  readonly diagnostic:MapResponsiveDiagnostic|undefined;
}
export interface MapResponsiveOptions {
  readonly rules:readonly MapResponsiveRule[];readonly enabled?:boolean;
  /** Bounds synchronous reconciliation and writes, including callbacks from queued map events. */
  readonly maxUpdates?:number;readonly onState?:(state:MapResponsiveState)=>void;readonly onError?:(diagnostic:MapResponsiveDiagnostic)=>void;
}
export interface MapResponsive {
  getState():MapResponsiveState;refresh():MapResult<MapResponsiveState>;
  setEnabled(enabled:boolean):MapResult<MapResponsiveState>;
  updateRules(rules:readonly MapResponsiveRule[]):MapResult<MapResponsiveState>;
  destroy():void;
}
class ResponsiveError extends Error {constructor(readonly code:string,message:string,readonly path:string){super(message);}}
const fail=(message:string,path:string):never=>{throw new ResponsiveError('INVALID_MAP_RESPONSIVE',message,path);};
const diagnostic=(code:string,message:string,path='responsive'):MapResponsiveDiagnostic=>Object.freeze({code,message,path});
function invalid<T>(error:MapResponsiveDiagnostic):MapResult<T>{return {status:'invalid',diagnostic:error};}
function plain(value:unknown,path:string):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return fail('Expected a plain options object.',path);const result:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in descriptor))return fail('Accessors are not supported.',path+'.'+key);result[key]=descriptor.value;}return result;}
function clonePatch(input:unknown,path:string):MapResponsivePatch{
  const patch=plain(input,path);for(const key of Object.keys(patch))if(!(optionKeys as readonly string[]).includes(key))fail('This map option is not responsive presentation configuration.',path+'.'+key);
  let count=0,stringCharacters=0;const ancestors=new Set<object>();
  const clone=(value:unknown,current:string,depth:number):unknown=>{
    if(++count>16384||depth>16)fail('Responsive option structure exceeds its budget.',current);
    if(typeof value==='string'){stringCharacters+=value.length;if(value.length>65536||stringCharacters>1_000_000)fail('Responsive text exceeds its budget.',current);return value;}
    if(value===undefined||value===null||typeof value==='boolean')return value;
    if(typeof value==='number'){if(!Number.isFinite(value))fail('Responsive numbers must be finite.',current);return value;}
    if(typeof value!=='object')return fail('Callbacks and platform resources are not supported in responsive patches.',current);
    if(ancestors.has(value))return fail('Responsive patches cannot contain cycles.',current);ancestors.add(value);
    let result:unknown;
    if(Array.isArray(value)){if(value.length>4096)fail('Responsive arrays exceed their budget.',current);const out:unknown[]=[];for(let i=0;i<value.length;i++){const descriptor=Object.getOwnPropertyDescriptor(value,String(i));if(!descriptor||!('value' in descriptor))fail('Sparse arrays and accessors are not supported.',current);out.push(clone(descriptor!.value,current+'['+i+']',depth+1));}result=Object.freeze(out);}
    else{const out:Record<string,unknown>=Object.create(null);for(const [key,item] of Object.entries(plain(value,current)))out[key]=clone(item,current+'.'+key,depth+1);result=Object.freeze(out);}
    ancestors.delete(value);return result;
  };
  return clone(patch,path,0) as MapResponsivePatch;
}
function validateRules(input:unknown):readonly MapResponsiveRule[]{
  if(!Array.isArray(input)||input.length>64)return fail('Expected at most 64 responsive rules.','rules');const ids=new Set<string>();
  return Object.freeze(Array.from({length:input.length},(_,index)=>{const path='rules['+index+']',descriptor=Object.getOwnPropertyDescriptor(input,String(index));if(!descriptor||!('value' in descriptor))fail('Sparse rule arrays and accessors are not supported.',path);const rule=plain(descriptor!.value,path);for(const key of Object.keys(rule))if(!['id','condition','options'].includes(key))fail('Unknown responsive rule field.',path+'.'+key);
    if(typeof rule.id!=='string'||!rule.id.trim()||rule.id.length>256||ids.has(rule.id))fail('Rule IDs must be nonempty, unique strings of at most 256 characters.',path+'.id');ids.add(rule.id as string);
    const condition=rule.condition===undefined?{}:plain(rule.condition,path+'.condition'),out:Record<string,number>=Object.create(null);
    for(const key of Object.keys(condition)){if(key==='matches'){if(typeof condition.matches!=='function')fail('Expected a responsive condition callback.',path+'.condition.matches');continue;}if(!['minWidth','maxWidth','minHeight','maxHeight'].includes(key))fail('Unknown responsive dimension condition.',path+'.condition.'+key);const value=condition[key];if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1_000_000)fail('Dimension conditions must be finite and between 0 and 1000000.',path+'.condition.'+key);out[key]=value as number;}
    if(out.minWidth!==undefined&&out.maxWidth!==undefined&&out.minWidth>out.maxWidth||out.minHeight!==undefined&&out.maxHeight!==undefined&&out.minHeight>out.maxHeight)fail('Minimum dimensions cannot exceed maximum dimensions.',path+'.condition');
    return Object.freeze({id:rule.id as string,condition:Object.freeze({...out,matches:condition.matches as MapResponsiveCondition['matches']}),options:clonePatch(rule.options,path+'.options')});
  }));
}
function equal(a:unknown,b:unknown):boolean{
  let count=0;const same=(left:unknown,right:unknown,depth:number):boolean=>{if(Object.is(left,right))return true;if(++count>32768||depth>24||!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;const lp=Object.getPrototypeOf(left),rp=Object.getPrototypeOf(right);if(![Object.prototype,null,Array.prototype].includes(lp)||![Object.prototype,null,Array.prototype].includes(rp))return false;const keys=Object.keys(left);if(keys.length!==Object.keys(right).length)return false;for(const key of keys){const l=Object.getOwnPropertyDescriptor(left,key),r=Object.getOwnPropertyDescriptor(right,key);if(!l||!r||!('value' in l)||!('value' in r)||!same(l.value,r.value,depth+1))return false;}return true;};return same(a,b,0);
}
interface Lease {readonly base:unknown;readonly last:unknown;}
const owners=new WeakMap<MapController,object>();
/** Optional responsive presentation owner. It adds no ResizeObserver, timer or polling. */
export function createMapResponsive(map:MapController,raw:MapResponsiveOptions):MapResult<MapResponsive>{
  let rules:readonly MapResponsiveRule[],enabled:boolean,maxUpdates:number,callbacks:Pick<MapResponsiveOptions,'onState'|'onError'>;
  try{const options=plain(raw,'options');for(const key of Object.keys(options))if(!['rules','enabled','maxUpdates','onState','onError'].includes(key))fail('Unknown responsive option.','options.'+key);rules=validateRules(options.rules);if(options.enabled!==undefined&&typeof options.enabled!=='boolean')fail('Expected boolean enabled.','options.enabled');enabled=options.enabled!==false;maxUpdates=options.maxUpdates===undefined?64:options.maxUpdates as number;if(!Number.isInteger(maxUpdates)||maxUpdates<1||maxUpdates>64)fail('maxUpdates must be an integer from 1 to 64.','options.maxUpdates');for(const key of ['onState','onError'])if(options[key]!==undefined&&typeof options[key]!=='function')fail('Expected a callback.','options.'+key);callbacks=options as unknown as typeof callbacks;}
  catch(error){return invalid(error instanceof ResponsiveError?diagnostic(error.code,error.message,error.path):diagnostic('INVALID_MAP_RESPONSIVE','Unable to validate responsive options.'));}
  if(map.isDestroyed())return invalid(diagnostic('MAP_DESTROYED','The map was destroyed.'));
  if(owners.has(map))return invalid(diagnostic('MAP_RESPONSIVE_OWNED','This map already has a responsive owner.'));
  const token={};owners.set(map,token);
  let inFlight:Readonly<{source:PreparedMap;leases:ReadonlyMap<OptionKey,Lease>}>|undefined;
  let leases=new Map<OptionKey,Lease>(),source:PreparedMap=map.getData(),destroyed=false,busy=false,pending=false,faulted=false,reporting=false,revision=0,turnWrites=0,resetQueued=false;
  let lastDiagnostic:MapResponsiveDiagnostic|undefined,unsubscribe=()=>{},removeDestroy=()=>{},lastNotified:Omit<MapResponsiveState,'revision'>|undefined;
  let activeRuleIds:readonly string[]=Object.freeze([]);
  const matches=(rule:MapResponsiveRule,width:number,height:number)=>{const c=rule.condition??{};return (c.minWidth===undefined||width>=c.minWidth)&&(c.maxWidth===undefined||width<=c.maxWidth)&&(c.minHeight===undefined||height>=c.minHeight)&&(c.maxHeight===undefined||height<=c.maxHeight)&&(c.matches===undefined||c.matches(Object.freeze({width,height}))===true);};
  const getState=():MapResponsiveState=>{const frame=map.getFrame();return Object.freeze({enabled,destroyed,status:destroyed?'destroyed':faulted?'error':'ready',revision,width:frame.width,height:frame.height,activeRuleIds:enabled&&!destroyed?activeRuleIds:Object.freeze([]),ownedKeys:Object.freeze([...leases.keys()]),diagnostic:lastDiagnostic});};
  const report=(error:MapResponsiveDiagnostic)=>{lastDiagnostic=error;if(reporting)return;reporting=true;try{callbacks.onError?.(error);}catch{lastDiagnostic=diagnostic('RESPONSIVE_ERROR_OBSERVER_FAILED','The responsive error observer threw.');}finally{reporting=false;}};
  const notify=()=>{const {revision:ignored,...body}=getState();if(equal(body,lastNotified))return;lastNotified=body;revision++;try{callbacks.onState?.(getState());}catch{report(diagnostic('RESPONSIVE_STATE_OBSERVER_FAILED','The responsive state observer threw.'));}};
  const spend=()=>{if(!resetQueued){resetQueued=true;queueMicrotask(()=>{turnWrites=0;resetQueued=false;});}if(++turnWrites>maxUpdates)return false;return true;};
  const recoverError=(code:string,message:string,path='responsive')=>{faulted=true;report(diagnostic(code,message,path));faulted=true;};
  const rollback=(before:MapOptions,intended:Record<string,unknown>,expectedSource:PreparedMap)=>{
    if(map.isDestroyed()||map.getData()!==expectedSource)return;
    const current=map.captureState().options as Record<string,unknown>,restore:Record<string,unknown>=Object.create(null);
    for(const key of Object.keys(intended))if(equal(current[key],intended[key])&&!equal(current[key],(before as Record<string,unknown>)[key]))restore[key]=(before as Record<string,unknown>)[key];
    if(!Object.keys(restore).length)return;
    try{const result=map.updateOptions(restore as MapOptions);if(result.status==='invalid')report(diagnostic('RESPONSIVE_ROLLBACK_FAILED','The controller rejected a responsive rollback.'));}catch{report(diagnostic('RESPONSIVE_ROLLBACK_FAILED','The controller threw during responsive rollback.'));}
    if(map.isDestroyed()||map.getData()!==expectedSource)return;
    const after=map.captureState().options as Record<string,unknown>;
    for(const key of Object.keys(restore) as OptionKey[])if(equal(after[key],intended[key]))leases.set(key,{base:(before as Record<string,unknown>)[key],last:intended[key]});
  };
  const restoreOwned=(expectedSource:PreparedMap,candidates:readonly ReadonlyMap<OptionKey,Lease>[])=>{
    if(map.isDestroyed()||map.getData()!==expectedSource)return;
    const current=map.captureState().options as Record<string,unknown>,patch:Record<string,unknown>=Object.create(null);
    for(const key of optionKeys)for(const candidate of candidates){const lease=candidate.get(key);if(lease&&equal(current[key],lease.last)){if(!equal(current[key],lease.base))patch[key]=lease.base;break;}}
    if(Object.keys(patch).length){try{const result=map.updateOptions(patch as MapOptions);if(result.status==='invalid')report(diagnostic('RESPONSIVE_RESTORE_FAILED',result.diagnostic.message,result.diagnostic.path));}catch{report(diagnostic('RESPONSIVE_RESTORE_FAILED','The controller threw while restoring responsive options.'));}}
  };
  const reconcile=():MapResult<MapResponsiveState>=>{
    if(destroyed||map.isDestroyed())return invalid(diagnostic('RESPONSIVE_DESTROYED','The responsive owner was destroyed.'));
    if(reporting)return invalid(diagnostic('RESPONSIVE_CALLBACK_REENTRANCY','Recovery cannot begin inside an error callback.'));
    if(busy){pending=true;return {status:'ok',value:getState()};}
    busy=true;let passes=0;
    try{do{
      pending=false;if(++passes>maxUpdates+1){recoverError('RESPONSIVE_UPDATE_BUDGET','Responsive callbacks exceeded the synchronous update budget.');break;}
      const currentSource=map.getData();if(currentSource!==source){source=currentSource;leases.clear();}
      const frame=map.getFrame(),snapshot=map.captureState().options,current=snapshot as Record<string,unknown>,desired:Record<string,unknown>=Object.create(null);
      let active:readonly MapResponsiveRule[];
      try{active=enabled?rules.filter(rule=>matches(rule,frame.width,frame.height)):[];}
      catch{recoverError('RESPONSIVE_CONDITION_FAILED','A responsive condition threw before options could be applied.');break;}
      if(destroyed||map.isDestroyed())break;
      if(pending||map.getData()!==currentSource){pending=true;continue;}
      for(const rule of active)Object.assign(desired,rule.options);
      const nextLeases=new Map<OptionKey,Lease>(),patch:Record<string,unknown>=Object.create(null);
      for(const key of optionKeys){const prior=leases.get(key),base=prior&&equal(current[key],prior.last)?prior.base:current[key];
        if(Object.hasOwn(desired,key)){nextLeases.set(key,{base,last:desired[key]});if(!equal(current[key],desired[key]))patch[key]=desired[key];}
        else if(prior&&equal(current[key],prior.last)&&!equal(current[key],base))patch[key]=base;
      }
      if(Object.keys(patch).length){if(!spend()){recoverError('RESPONSIVE_UPDATE_BUDGET','Responsive writes exceeded the synchronous update budget.');break;}
        inFlight={source:currentSource,leases:nextLeases};
        let result:MapResult<unknown>;try{result=map.updateOptions(patch as MapOptions);}catch{inFlight=undefined;if(destroyed&&!map.isDestroyed())restoreOwned(currentSource,[nextLeases]);else rollback(snapshot,patch,currentSource);recoverError('RESPONSIVE_UPDATE_FAILED','The controller threw while applying responsive options.');break;}
        if(destroyed&&!map.isDestroyed())restoreOwned(currentSource,[nextLeases]);
        inFlight=undefined;
        if(result.status==='invalid'){rollback(snapshot,patch,currentSource);recoverError('RESPONSIVE_UPDATE_REJECTED',result.diagnostic.message,result.diagnostic.path);break;}
        if(destroyed||map.isDestroyed())break;
        if(map.getData()!==currentSource){pending=true;continue;}
      }
      leases=nextLeases;activeRuleIds=Object.freeze(active.map(rule=>rule.id));notify();
    }while(pending&&!destroyed&&!faulted);
    }catch{recoverError('RESPONSIVE_CONTROLLER_FAILED','Unable to inspect responsive controller state.');}
    finally{busy=false;}
    return faulted?invalid(lastDiagnostic??diagnostic('RESPONSIVE_FAILED','Responsive reconciliation failed.')):{status:'ok',value:getState()};
  };
  const cleanup=(restore:boolean,observe=true)=>{
    if(destroyed)return;destroyed=true;pending=false;
    try{unsubscribe();}catch{report(diagnostic('RESPONSIVE_CLEANUP_FAILED','Unable to unsubscribe responsive map events.'));}
    try{removeDestroy();}catch{report(diagnostic('RESPONSIVE_CLEANUP_FAILED','Unable to unsubscribe responsive destruction.'));}
    if(owners.get(map)===token)owners.delete(map);
    if(restore)try{if(inFlight)restoreOwned(inFlight.source,[inFlight.leases,leases]);else restoreOwned(source,[leases]);}catch{report(diagnostic('RESPONSIVE_RESTORE_FAILED','Unable to inspect responsive options during restoration.'));}
    leases.clear();if(observe)notify();
  };
  const blocked=()=>destroyed||map.isDestroyed()?diagnostic('RESPONSIVE_DESTROYED','The responsive owner was destroyed.'):reporting?diagnostic('RESPONSIVE_CALLBACK_REENTRANCY','Recovery cannot begin inside an error callback.'):undefined;
  const owner:MapResponsive={getState,refresh(){const error=blocked();if(error)return invalid(error);faulted=false;lastDiagnostic=undefined;return reconcile();},setEnabled(next){const error=blocked();if(error)return invalid(error);if(typeof next!=='boolean')return invalid(diagnostic('INVALID_MAP_RESPONSIVE','Expected boolean enabled.','enabled'));const previous=enabled;enabled=next;faulted=false;lastDiagnostic=undefined;const result=reconcile();if(result.status==='invalid')enabled=previous;return result;},updateRules(next){const error=blocked();if(error)return invalid(error);let prepared:readonly MapResponsiveRule[];try{prepared=validateRules(next);}catch(error){return invalid(error instanceof ResponsiveError?diagnostic(error.code,error.message,error.path):diagnostic('INVALID_MAP_RESPONSIVE','Unable to validate responsive rules.'));}const previous=rules;rules=prepared;faulted=false;lastDiagnostic=undefined;const result=reconcile();if(result.status==='invalid')rules=previous;return result;},destroy:()=>cleanup(true)};
  try{unsubscribe=map.subscribe(event=>{if(destroyed||faulted||event.frame!==map.getFrame())return;reconcile();},{types:['render','resize']});removeDestroy=map.onDestroy(()=>cleanup(false));const result=reconcile();if(result.status==='invalid'){cleanup(true,false);return result;}return {status:'ok',value:owner};}
  catch{cleanup(true,false);return invalid(diagnostic('RESPONSIVE_SETUP_FAILED','Unable to subscribe responsive map events.'));}
}
