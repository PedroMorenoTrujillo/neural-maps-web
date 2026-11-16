import type {MapCamera,MapFrame,Position,XY} from '@neural-maps/core';
import type {MapItemContext} from './types.js';

export type MapEventDetail =
  | Readonly<{type:'load'|'render'|'destroy'}>
  | Readonly<{type:'resize';previous:Readonly<{width:number;height:number}>;size:Readonly<{width:number;height:number}>}>
  | Readonly<{type:'data';sourceChanged:boolean;changed:readonly ('map'|'measurements'|'points'|'areas'|'tiles'|'routes'|'markers'|'raster')[]}>
  | Readonly<{type:'camera';viewId:string;camera:MapCamera;applied:boolean}>
  | Readonly<{type:'selection';item:MapItemContext|undefined;applied:boolean}>
  | Readonly<{type:'visibility';hiddenLayers:readonly string[]}>
  | Readonly<{type:'pointer';action:'move'|'activate'|'leave';viewId:string;pixel:XY|undefined;projected:Position|undefined;coordinate:Position|undefined;sourceCoordinate:Position|undefined;item:MapItemContext|undefined;pointerType:string}>;
export type MapEvent = MapEventDetail & Readonly<{sequence:number;frame:MapFrame}>;
export type MapEventType = MapEvent['type'];
export interface MapEventSubscription {readonly types?:readonly MapEventType[];}
export interface MapEventDiagnostic {readonly code:'EVENT_LISTENER_FAILED'|'EVENT_REENTRANCY_LIMIT';readonly message:string;readonly cause?:unknown;}

/** Ordered subscriptions survive map data/projection replacement. No DOM listeners per subscriber. */
export function createMapEvents(options:()=>Readonly<{onEvent?:((event:MapEvent)=>void);onEventError?:((error:MapEventDiagnostic)=>void)}>,frame:()=>MapFrame){
  const listeners=new Set<{listener:(event:MapEvent)=>void;types:ReadonlySet<MapEventType>|undefined}>();
  const pending:MapEvent[]=[];let sequence=0,dispatching=false,closed=false,closing=false,depth=0;
  const report=(diagnostic:MapEventDiagnostic)=>{try{options().onEventError?.(Object.freeze(diagnostic));}catch{/* An error handler cannot abort the map transaction. */}};
  const call=(listener:(event:MapEvent)=>void,event:MapEvent)=>{try{listener(event);}catch(cause){report({code:'EVENT_LISTENER_FAILED',message:'A map event listener failed.',cause});}};
  const flush=()=>{
    if(dispatching||depth||closed)return;dispatching=true;
    try{
      let processed=0;
      while(pending.length){
        if(++processed>256){pending.length=0;report({code:'EVENT_REENTRANCY_LIMIT',message:'Map event callbacks exceeded the synchronous update budget.'});break;}
        const event=pending.shift()!,callback=options().onEvent,entries=[...listeners];
        if(callback)call(callback,event);
        for(const entry of entries)if(listeners.has(entry)&&(!entry.types||entry.types.has(event.type)))call(entry.listener,event);
      }
    }finally{dispatching=false;if(closing){closed=true;pending.length=0;listeners.clear();}}
  };
  return {
    batch<T>(action:()=>T):T{depth++;try{return action();}finally{depth--;flush();}},
    interested(type:MapEventType){return !closed&&!closing&&(!!options().onEvent||[...listeners].some(entry=>!entry.types||entry.types.has(type)));},
    subscribe(listener:(event:MapEvent)=>void,subscription:MapEventSubscription={}){
      if(typeof listener!=='function')throw new TypeError('Expected a map event listener.');
      if(closed||closing)return ()=>{};
      const entry={listener,types:subscription.types?new Set(subscription.types):undefined};listeners.add(entry);
      return ()=>{listeners.delete(entry);};
    },
    emit(detail:MapEventDetail){
      if(closed||closing)return;
      pending.push(Object.freeze({...detail,sequence:++sequence,frame:frame()}) as MapEvent);
      flush();
    },
    close(){if(dispatching){closing=true;return;}closed=true;pending.length=0;listeners.clear();}
  };
}
