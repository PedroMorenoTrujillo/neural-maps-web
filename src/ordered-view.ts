import {replaceMapContent} from './render-fragment.js';
import type {MapFrame,MapStackEntry,MapRegion} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import type {MapViewSurfacePlan,MapSurfaceRun} from './layer-compositor.js';
import type {PointGpuPool} from './point-gpu-pool.js';
import {pointSurface} from './point-surface.js';
import type {PointSurfaceCandidate} from './point-surface.js';
import {serializeMapSlot,cameraMatrix} from './svg.js';
import {serializePatternDefinitions,getFrameMapPatterns} from './patterns.js';
import {getFrameMapAppearance} from './appearance.js';
import {getMapItemAppearance} from './item-appearance.js';
import {mapTargetKey} from './view-registry.js';
import type {MapPointOutput} from './view-registry.js';
import {MapRenderError,checkVectorPoints} from './svg-budget.js';
import {rasterRenderer} from './raster.js';
const ns='http://www.w3.org/2000/svg';
interface Slot {readonly element:SVGGElement;readonly signature:readonly unknown[];readonly characters:number;}
interface SvgPiece {readonly svg:SVGSVGElement;readonly world:SVGGElement;readonly slots:readonly {readonly key:string;readonly slot:Slot;readonly placeholder:SVGGElement}[];}
interface PointOwner {readonly key:string;readonly owner:ReturnType<typeof pointSurface>;}
interface State {readonly frame:MapFrame;readonly svgs:readonly SVGSVGElement[];readonly points:readonly MapPointOutput[];readonly renderer:'svg'|'canvas'|'webgl'|'mixed';readonly diagnostic:import('@neural-maps/core').MapDiagnostic|undefined;readonly svgCharacters:number;}
const equal=(a:readonly unknown[],b:readonly unknown[])=>a.length===b.length&&a.every((value,index)=>value===b[index]);
/** One owning view. Point batches and SVG chunks share one actual Core frame and the exact same stack. */
export function orderedView(document:Document,pool:PointGpuPool,invalidate:()=>void,onFallback:(diagnostic:import('@neural-maps/core').MapDiagnostic)=>void){
 let container:HTMLDivElement|undefined,accepted:State|undefined,disposed=false,lastDiagnostic:import('@neural-maps/core').MapDiagnostic|undefined;
 const rasters=new Map<string,ReturnType<typeof rasterRenderer>>();
 let cache=new Map<string,Slot>(),owners=new Map<string,ReturnType<typeof pointSurface>>();
 const batchKey=(run:MapSurfaceRun)=>JSON.stringify(run.layerIds);
 const scalarModel=(frame:MapFrame,entry:MapStackEntry,options:MapOptions):unknown=>{switch(entry.target.kind){case'source':return frame.baseFeatures;case'area':return options.areaLayers?.find(layer=>layer.id===('layerId'in entry.target?entry.target.layerId:undefined))??frame.areaLayers[entry.index];case'point':return frame.pointLayers[entry.index];case'route':return frame.routeLayers[entry.index];case'tile':return frame.tileLayers[entry.index];case'raster':return frame.rasterLayers[entry.index];case'markers':return frame.markers;case'labels':return frame;}};
 function bytes(){let total=0;for(const owner of owners.values())total+=owner.bitmapBytes;return total;}
 return {
  get state(){return accepted;},get bitmapBytes(){return bytes();},
  candidateBitmapBytes(plan:MapViewSurfacePlan,options:MapOptions){let total=0;for(const run of plan.runs){if(run.kind!=='points')continue;const owner=owners.get(batchKey(run));if(!owner?.canReuse(plan.frame,plan.backend,options.canvasThreshold??2000,plan.ratio,plan.id,run.layerIds,options.pointImages))total+=plan.width*plan.height*4;}return total;},
  prepare(plan:MapViewSurfacePlan,options:MapOptions,selected:string|null,selectedArea:MapOptions['selectedArea'],imageNamespace:string,viewNamespace:string){
   if(disposed)throw new MapRenderError('MAP_VIEW_DISPOSED','The ordered view was disposed.','render');
   const frame=plan.frame,appearance=getFrameMapAppearance(frame,options),patterns=getFrameMapPatterns(frame),staged:Array<{key:string;owner:ReturnType<typeof pointSurface>;candidate:PointSurfaceCandidate;fresh:boolean}>=[],pieces:SvgPiece[]=[],nodes:Element[]=[],nextCache=new Map<string,Slot>(),renderers=new Set<string>();let characters=0,vectorPoints=0;
   const count=(text:string|number)=>{characters+=typeof text==='number'?text:text.length;if(characters>32_000_000)throw new MapRenderError('SVG_EXPORT_BUDGET','An ordered view exceeds the bounded XML character budget.','render');};
   try{
    // Actual point fallbacks are decided while all outputs are still detached.
    for(const run of plan.runs){if(run.kind!=='points')continue;const key=batchKey(run),existing=owners.get(key),owner=existing??pointSurface(document,invalidate,()=>{},pool);let candidate:PointSurfaceCandidate;try{candidate=owner.prepare(frame,plan.backend,options.canvasThreshold??2000,plan.ratio,plan.id,false,run.layerIds,options.pointImages);}catch(error){if(!existing)owner.dispose();throw error;}staged.push({key,owner,candidate,fresh:!existing});renderers.add(candidate.renderer);if(candidate.renderer==='svg')for(const entry of run.entries)if(entry.target.kind==='point')vectorPoints+=frame.pointLayers[entry.index]!.drawCount;}
    for(const run of plan.runs)if(run.kind==='svg')for(const entry of run.entries)if(entry.target.kind==='point')vectorPoints+=frame.pointLayers[entry.index]!.drawCount;checkVectorPoints(vectorPoints);
    for(const [runIndex,run]of plan.runs.entries()){count(512);
     const point=run.kind==='points'?staged.find(item=>item.key===batchKey(run)):undefined,paintPoints=!point||point.candidate.renderer==='svg';if(point?.candidate.canvas)nodes.push(point.candidate.canvas);
     const svg=document.createElementNS(ns,'svg'),world=document.createElementNS(ns,'g');svg.setAttribute('data-map-surface-run',String(runIndex));svg.setAttribute('viewBox',`0 0 ${frame.width} ${frame.height}`);svg.setAttribute('role','group');svg.setAttribute('aria-label','Capas de '+plan.id);svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none';world.setAttribute('data-map-geometry','');svg.append(world);const slots:SvgPiece['slots'][number][]=[];
     for(const entry of run.entries){count(512);const key=mapTargetKey(entry.target),slotNamespace=viewNamespace+'-slot-'+entry.order,base=entry.target.kind==='source'||entry.target.kind==='area'||entry.target.kind==='tile',imageRevision=entry.target.kind==='point'&&frame.pointLayers[entry.index]?.hasImageSymbols!==false?options.pointImages?.getState().revision??-1:-1,signature=[scalarModel(frame,entry,options),frame.layout,appearance,patterns,getMapItemAppearance(frame),entry.target.kind==='source'?selected:null,entry.target.kind==='area'&&selectedArea?.layerId===entry.target.layerId?selectedArea.featureId:null,slotNamespace,paintPoints,imageRevision],old=cache.get(key),definitions=serializePatternDefinitions(patterns,slotNamespace);if(definitions.status==='invalid')throw new MapRenderError(definitions.diagnostic.code,definitions.diagnostic.message,definitions.diagnostic.path);count(definitions.value);if(definitions.value){const holder=document.createElementNS(ns,'g');replaceMapContent(holder,definitions.value);svg.insertBefore(holder.firstElementChild!,world);}
      let slot:Slot;if(old&&equal(old.signature,signature)&&!(patterns.resolve&&accepted?.frame!==frame)){slot=old;count(old.characters);}else{const markup=serializeMapSlot(frame,entry,options,selected,paintPoints,selectedArea,plan.id,slotNamespace,imageNamespace);count(markup);const element=document.createElementNS(ns,'g'),holder=document.createElementNS(ns,'g');element.setAttribute('data-map-pattern-namespace',slotNamespace);element.setAttribute('pointer-events','visiblePainted');if(base)element.setAttribute('data-map-camera-slot','');replaceMapContent(holder,markup);element.append(...holder.childNodes);slot={element,signature,characters:markup.length};}
      const placeholder=document.createElementNS(ns,'g');world.append(placeholder);slots.push({key,slot,placeholder});nextCache.set(key,slot);
     }
     nodes.push(svg);pieces.push({svg,world,slots});
    }
   }catch(error){for(const item of staged){item.candidate.discard();if(item.fresh)item.owner.dispose();}throw error;}
   let done=false;const diagnostic=staged.find(item=>item.candidate.diagnostic)?.candidate.diagnostic,renderer=renderers.size>1?'mixed':renderers.values().next().value??'svg';
   return {frame,svgCharacters:characters,bitmapBytes:staged.reduce((n,item)=>n+item.candidate.bitmapBytes,0),commit(parent:HTMLElement,before:Element|null=null){if(done)return;done=true;if(disposed){for(const item of staged){item.candidate.discard();if(item.fresh)item.owner.dispose();}return;}
     for(const item of staged)item.candidate.commit();for(const piece of pieces)for(const {slot,placeholder}of piece.slots){if(slot.element.hasAttribute('data-map-camera-slot'))slot.element.setAttribute('transform',cameraMatrix(frame));placeholder.replaceWith(slot.element);}
     if(!container){container=document.createElement('div');container.setAttribute('data-map-ordered-surfaces','');container.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none';}container.style.borderRadius=appearance.borderRadius+'px';container.replaceChildren(...nodes);if(container.parentElement!==parent)parent.insertBefore(container,before?.parentElement===parent?before:null);
     const retained=new Map(staged.map(item=>[item.key,item.owner]));for(const [key,owner]of owners)if(!retained.has(key))owner.dispose();owners=retained;cache=nextCache;const rasterKeys=new Set<string>();for(const entry of frame.stack)if(entry.target.kind==='raster'){const key=mapTargetKey(entry.target),slot=cache.get(key)?.element.querySelector<SVGElement>('[data-map-slot-kind="raster"]');if(slot){let owner=rasters.get(key);if(!owner){owner=rasterRenderer();rasters.set(key,owner);}owner.update(slot,frame,options,entry.index);rasterKeys.add(key);}}for(const [key,owner]of rasters)if(!rasterKeys.has(key)){owner.clear();rasters.delete(key);}accepted=Object.freeze({frame,svgs:Object.freeze(pieces.map(piece=>piece.svg)),points:Object.freeze(staged.flatMap(item=>item.owner.output?[item.owner.output]:[])),renderer:renderer as State['renderer'],diagnostic,svgCharacters:characters});if(diagnostic&&(diagnostic.code!==lastDiagnostic?.code||diagnostic.message!==lastDiagnostic?.message))onFallback(diagnostic);lastDiagnostic=diagnostic;
    },discard(){if(done)return;done=true;for(const item of staged){item.candidate.discard();if(item.fresh)item.owner.dispose();}}};
  },
  clear(){for(const owner of rasters.values())owner.clear();rasters.clear();for(const owner of owners.values())owner.dispose();owners.clear();cache.clear();container?.remove();container=undefined;accepted=undefined;lastDiagnostic=undefined;},
  dispose(){if(disposed)return;disposed=true;for(const owner of rasters.values())owner.clear();rasters.clear();for(const owner of owners.values())owner.dispose();owners.clear();cache.clear();container?.remove();container=undefined;accepted=undefined;}
 };
}
