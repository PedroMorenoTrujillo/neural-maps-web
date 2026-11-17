import type {MapFrame,MapStackEntry,MapResult} from '@neural-maps/core';
export interface MapSurfaceRun {readonly kind:'svg'|'points';readonly entries:readonly MapStackEntry[];readonly layerIds:readonly string[];}
/** One default-compatible scene has monotonically increasing original paint ordinals. */
export function isLegacyMapStack(frame:MapFrame):boolean{for(let index=1;index<frame.stack.length;index++)if(frame.stack[index]!.order<frame.stack[index-1]!.order)return false;return true;}
/** Compile references only; point models and source geometry are deliberately untouched. */
export function compileMapSurfaceRuns(frame:MapFrame,pointBackend:'svg'|'canvas'|'webgl'):MapResult<readonly MapSurfaceRun[]>{
 const runs:Array<{kind:'svg'|'points';entries:MapStackEntry[];layerIds:string[]}>=[];let pointOutputs=0;
 for(const entry of frame.stack){const kind=pointBackend!=='svg'&&entry.target.kind==='point'?'points':'svg';let run=runs.at(-1);if(!run||run.kind!==kind){run={kind,entries:[],layerIds:[]};runs.push(run);if(kind==='points')pointOutputs++;if(runs.length>64||pointOutputs>32)return {status:'invalid',diagnostic:{code:'MAP_COMPOSITOR_RUN_BUDGET',message:'A map view exceeds 64 surface runs or 32 point outputs.',path:'layerOrder'}};}run.entries.push(entry);if(entry.target.kind==='point')run.layerIds.push(entry.target.layerId);}
 return {status:'ok',value:Object.freeze(runs.map(run=>Object.freeze({kind:run.kind,entries:Object.freeze(run.entries),layerIds:Object.freeze(run.layerIds)})))};
}
