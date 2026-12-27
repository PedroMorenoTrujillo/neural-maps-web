import type {MapFrame,MapStackEntry,MapResult} from '@neural-maps/core';
export interface MapSurfaceRun {readonly kind:'svg'|'points';readonly entries:readonly MapStackEntry[];readonly layerIds:readonly string[];}
/** One default-compatible scene has monotonically increasing original paint ordinals. */
export function isLegacyMapStack(frame:MapFrame):boolean{for(let index=1;index<frame.stack.length;index++)if(frame.stack[index]!.order<frame.stack[index-1]!.order)return false;return true;}
export interface PointBatchBoundaries {readonly before:ReadonlySet<string>;readonly after:ReadonlySet<string>;}
/** Compile references only; empty point layers remain in their contiguous owning batch. */
export function compileMapSurfaceRuns(frame:MapFrame,pointBackend:'svg'|'canvas'|'webgl',boundaries?:PointBatchBoundaries):MapResult<readonly MapSurfaceRun[]>{
 const initial:Array<{kind:'svg'|'points';entries:MapStackEntry[];layerIds:string[];active:boolean}>=[];let split=false;
 for(const entry of frame.stack){const point=entry.target.kind==='point',id=point?entry.target.layerId:'',kind=pointBackend!=='svg'&&point?'points':'svg';let run=initial.at(-1);if(!run||run.kind!==kind||kind==='points'&&(split||boundaries?.before.has(id))){run={kind,entries:[],layerIds:[],active:false};initial.push(run);}run.entries.push(entry);if(point){run.layerIds.push(id);run.active ||= frame.pointLayers[entry.index]!.drawCount>0;}split=kind==='points'&&!!boundaries?.after.has(id);}
 const runs:Array<{kind:'svg'|'points';entries:MapStackEntry[];layerIds:string[]}>=[];let pointOutputs=0;
 for(const part of initial){const kind=part.kind==='points'&&part.active?'points':'svg',previous=runs.at(-1);if(kind==='svg'&&previous?.kind==='svg'){previous.entries.push(...part.entries);previous.layerIds.push(...part.layerIds);}else{runs.push({kind,entries:part.entries,layerIds:part.layerIds});if(kind==='points')pointOutputs++;}if(runs.length>64||pointOutputs>32)return {status:'invalid',diagnostic:{code:'MAP_COMPOSITOR_RUN_BUDGET',message:'A map view exceeds 64 surface runs or 32 point outputs.',path:'layerOrder'}};}
 return {status:'ok',value:Object.freeze(runs.map(run=>Object.freeze({kind:run.kind,entries:Object.freeze(run.entries),layerIds:Object.freeze(run.layerIds)})))};
}

export interface MapViewSurfacePlan {readonly id:string;readonly frame:MapFrame;readonly backend:'svg'|'canvas'|'webgl';readonly runs:readonly MapSurfaceRun[];readonly ratio:number;readonly width:number;readonly height:number;}
export interface MapSurfacePlan {readonly views:readonly MapViewSurfacePlan[];readonly pointOutputs:number;readonly runs:number;readonly surfaceBytes:number;readonly gpuScratchBytes:number;}
/** Preflight all owning views together. The byte model counts known RGBA surfaces, not total browser/driver RAM. */
export function planMapSurfaces(frame:MapFrame,mode:'svg'|'canvas'|'webgl'|'auto'|undefined,threshold:number,rootRatio:number,boundaries?:ReadonlyMap<string,PointBatchBoundaries>):MapResult<MapSurfacePlan>{
 const views:MapViewSurfacePlan[]=[];let totalRuns=0,pointOutputs=0,bytes=0,largestGpuBitmap=0;
 const input=[{id:'main',frame,ratio:rootRatio},...frame.insets.map(view=>({id:view.id,frame:view.frame,ratio:rootRatio*(view.bounds.right-view.bounds.left)/view.frame.width}))];
 for(const view of input){const count=view.frame.pointLayers.reduce((n,layer)=>n+layer.drawCount,0),sources=view.frame.pointLayers.reduce((n,layer)=>n+layer.totalCount,0),
  automaticGpu=mode==='auto'&&count>=Math.max(10_000,threshold)&&sources>=50_000&&!view.frame.pointLayers.some(layer=>layer.hasImageSymbols),
  backend=mode==='webgl'||automaticGpu?'webgl':mode==='canvas'||mode!=='svg'&&count>=threshold?'canvas':'svg',planned=compileMapSurfaceRuns(view.frame,backend,boundaries?.get(view.id));if(planned.status==='invalid')return planned;
  const ratio=Math.min(3,Number.isFinite(view.ratio)&&view.ratio>0?view.ratio:1,8192/Math.max(view.frame.width,view.frame.height),Math.sqrt(16_777_216/(view.frame.width*view.frame.height))),width=Math.max(1,Math.floor(view.frame.width*ratio)),height=Math.max(1,Math.floor(view.frame.height*ratio)),outputs=planned.value.filter(run=>run.kind==='points').length;
  totalRuns+=planned.value.length;pointOutputs+=outputs;bytes+=outputs*width*height*4;if(backend==='webgl'&&outputs)largestGpuBitmap=Math.max(largestGpuBitmap,width*height*4);
  if(totalRuns>64||pointOutputs>32)return {status:'invalid',diagnostic:{code:'MAP_COMPOSITOR_RUN_BUDGET',message:'The map and its insets exceed 64 runs or 32 point outputs.',path:'layerOrder'}};
  views.push(Object.freeze({id:view.id,frame:view.frame,backend,runs:planned.value,ratio,width,height}));
 }
 if(pointOutputs>0)bytes+=largestGpuBitmap;if(bytes>134_217_728)return {status:'invalid',diagnostic:{code:'MAP_SURFACE_BUDGET',message:'Known aggregate RGBA outputs and GPU scratch exceed 128 MiB.',path:'pointRenderer'}};
 return {status:'ok',value:Object.freeze({views:Object.freeze(views),pointOutputs,runs:totalRuns,surfaceBytes:bytes,gpuScratchBytes:largestGpuBitmap})};
}
/** Presentation masks can change while the immutable geographic layout remains cached. */
export function sameSourceVisibility(a:MapFrame,b:MapFrame):boolean{return a.baseFeatures===b.baseFeatures||a.baseFeatures.length===b.baseFeatures.length&&a.baseFeatures.every((feature,index)=>feature.classHidden===b.baseFeatures[index]!.classHidden&&(feature.bounds===undefined)===(b.baseFeatures[index]!.bounds===undefined));}
