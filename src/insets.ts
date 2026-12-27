import {replaceMapContent} from './render-fragment.js';
import type {MapDiagnostic,MapFrame,MapInsetFrame} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {serializeInset,serializePoints,serializeRoutes,serializeAreas,serializeLabels,serializeTiles,cameraMatrix,insetField} from './svg.js';
import {paintAnnotationOverlay} from './annotation-overlay.js';
import {pointSurface} from './point-surface.js';
import type {createViewTargetRegistry} from './view-registry.js';
import type {PointGpuPool} from './point-gpu-pool.js';
import type {PointSurfaceCandidate} from './point-surface.js';
import type {MapSurfacePlan} from './layer-compositor.js';
import {sameSourceVisibility} from './layer-compositor.js';
import {paintPatternDefinitions,getFramePatternRevision} from './patterns.js';
import {getFrameMapAppearance} from './appearance.js';
import {getMapItemAppearance} from './item-appearance.js';
import type {ResolvedMapAppearance} from './appearance.js';
interface InsetMarkup {readonly frame:MapFrame;readonly full?:string;readonly points?:string;readonly routes?:string;readonly areas?:string;readonly tiles?:string;readonly labels?:string;}
interface Entry {prepared?:InsetMarkup;readonly node:HTMLDivElement;readonly svg:SVGSVGElement;readonly border:SVGSVGElement;points:ReturnType<typeof pointSurface>;frame:MapFrame|undefined;shapeKey:string;renderer:'svg'|'canvas'|'webgl';patternVersion?:unknown;appearance?:ResolvedMapAppearance;itemAppearance?:ReturnType<typeof getMapItemAppearance>;}
/** Each view owns its drawing surfaces; the same Core frames feed standalone SVG export. */
export function insetRenderer(document:Document,window:Window&typeof globalThis,invalidate:()=>void=()=>{},onFallback:(diagnostic:MapDiagnostic,viewId:string)=>void=()=>{},targets?:ReturnType<typeof createViewTargetRegistry>,pool?:PointGpuPool){
  const entries=new Map<string,Entry>();let container:HTMLDivElement|undefined;
  function remove(entry:Entry){entry.points.dispose();entry.node.remove();}
  function create(id:string):Entry{const node=document.createElement('div'),svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),border=document.createElementNS('http://www.w3.org/2000/svg','svg');node.setAttribute('data-map-inset',id);node.className='nm-inset-surface';node.tabIndex=0;node.setAttribute('role','group');node.append(svg,border);return {node,svg,border,points:pointSurface(document,invalidate,diagnostic=>onFallback(diagnostic,id),pool),frame:undefined,shapeKey:'',renderer:'svg'};}
  return {
    canvas:(id:string)=>entries.get(id)?.points.canvas,
    get bitmapBytes(){let total=0;for(const entry of entries.values())total+=entry.points.bitmapBytes;return total;},
    candidateBitmapBytes(plan:MapSurfacePlan,options:MapOptions){let total=0;for(const view of plan.views){if(view.id==='main'||!view.runs.some(run=>run.kind==='points'))continue;const entry=entries.get(view.id);if(!entry?.points.canReuse(view.frame,view.backend,options.canvasThreshold??2000,view.ratio,view.id,undefined,options.pointImages))total+=view.width*view.height*4;}return total;},
    prepare(frame:MapFrame,options:MapOptions,selectedId:string|null,selectedArea:MapOptions['selectedArea'],namespace:string,plan:MapSurfacePlan){
      const staged:Array<{entry:Entry;id:string;fresh:boolean;points:PointSurfaceCandidate;markup:InsetMarkup}>=[];
      try{for(const [index,inset]of frame.insets.entries()){const before=entries.get(inset.id),entry=before??create(inset.id),view=plan.views.find(view=>view.id===inset.id)!,points=entry.points.prepare(inset.frame,view.backend,options.canvasThreshold??2000,view.ratio,inset.id,false,undefined,options.pointImages);
        // The actual fallback renderer is known before generating any glyph markup.
        try{const namespaceView=namespace+'-view-'+(index+1),shapeKey=JSON.stringify([inset.field,inset.shape,inset.frame.width,inset.frame.height,namespaceView]),full=!entry.frame||entry.frame.layout!==inset.frame.layout||!sameSourceVisibility(entry.frame,inset.frame)||entry.shapeKey!==shapeKey?serializeInset(inset,{...options,annotationLayers:[]},selectedId,selectedArea,namespace,points.renderer==='svg',frame):undefined,changed=entry.points.imageResources!==options.pointImages||entry.points.imageRevision!==(options.pointImages?.getState().revision??-1)||entry.frame!==inset.frame||entry.renderer!==points.renderer||entry.patternVersion!==getFramePatternRevision(inset.frame)||entry.appearance!==getFrameMapAppearance(inset.frame,options)||entry.itemAppearance!==getMapItemAppearance(inset.frame),markup:InsetMarkup=full===undefined&&changed?{frame:inset.frame,points:serializePoints(inset.frame,points.renderer==='svg',options,namespaceView,inset.id,undefined,namespace),routes:serializeRoutes(inset.frame,options,namespaceView,inset.id),areas:serializeAreas(inset.frame,options,selectedArea,namespaceView,inset.id),tiles:serializeTiles(inset.frame,options,namespaceView,inset.id),labels:serializeLabels(inset.frame,options,inset.id,namespaceView)}:{frame:inset.frame,full};staged.push({entry,id:inset.id,fresh:!before,points,markup});}
        catch(error){points.discard();if(!before)entry.points.dispose();throw error;}}
      }catch(error){for(const item of staged){item.points.discard();if(item.fresh)item.entry.points.dispose();}throw error;}
      let done=false;return {commit(){if(done)return;done=true;for(const item of staged){item.points.commit();item.entry.prepared=item.markup;if(item.fresh)entries.set(item.id,item.entry);}},discard(){if(done)return;done=true;for(const item of staged){item.points.discard();if(item.fresh)item.entry.points.dispose();}}};
    },
    clear(){for(const entry of entries.values())remove(entry);entries.clear();container?.remove();container=undefined;},
    update(stage:HTMLElement,frame:MapFrame,options:MapOptions,selectedId:string|null,selectedArea:MapOptions['selectedArea'],namespace:string,plan?:MapSurfacePlan){
      if(container?.parentElement!==stage){container?.remove();container=document.createElement('div');container.setAttribute('data-inset-surfaces','');container.style.cssText='position:absolute;inset:0;pointer-events:none';stage.append(container);}
      const retained=new Set<string>();
      for(const [index,inset] of frame.insets.entries()){
        retained.add(inset.id);let entry=entries.get(inset.id);if(!entry){entry=create(inset.id);entries.set(inset.id,entry);}if(entry.node.parentElement!==container)container.append(entry.node);
        const {node,svg,border}=entry,b=inset.bounds,patternNamespace=namespace+'-view-'+(index+1),patternVersion=getFramePatternRevision(inset.frame),patternsChanged=entry.patternVersion!==patternVersion,appearance=getFrameMapAppearance(inset.frame,options),appearanceChanged=entry.appearance!==appearance;node.setAttribute('aria-label',inset.name);node.style.cssText=`position:absolute;left:${b.left/frame.width*100}%;top:${b.top/frame.height*100}%;width:${(b.right-b.left)/frame.width*100}%;height:${(b.bottom-b.top)/frame.height*100}%;pointer-events:auto;overflow:hidden;outline-offset:-3px;box-sizing:border-box;`;
        node.style.clipPath=inset.shape==='ellipse'?'ellipse(50% 50% at 50% 50%)':inset.shape==='polygon'?`polygon(evenodd,${inset.field.map(p=>p.x/inset.frame.width*100+'% '+p.y/inset.frame.height*100+'%').join(',')})`:'inset(0)';node.style.touchAction=options.touchInteraction==='page'?'auto':'none';
        const nextRenderer=entry.points.paint(inset.frame,plan?.views.find(view=>view.id===inset.id)?.backend??options.pointRenderer,options.canvasThreshold??2000,plan?.views.find(view=>view.id===inset.id)?.ratio??(window.devicePixelRatio||1)*(stage.clientWidth||frame.width)/frame.width*(b.right-b.left)/inset.frame.width,inset.id,entry.frame===inset.frame&&!patternsChanged&&!appearanceChanged,undefined,options.pointImages),useCanvas=nextRenderer!=='svg',changedRenderer=entry.renderer!==nextRenderer,shapeKey=JSON.stringify([inset.field,inset.shape,inset.frame.width,inset.frame.height,patternNamespace]);
        entry.points.attach(node,border);
        if(entry.prepared?.full!==undefined||!entry.frame||entry.frame.layout!==inset.frame.layout||entry.shapeKey!==shapeKey){
          const holder=document.createElementNS('http://www.w3.org/2000/svg','g');replaceMapContent(holder,entry.prepared?.frame===inset.frame&&entry.prepared.full!==undefined?entry.prepared.full:serializeInset(inset,{...options,annotationLayers:[]},selectedId,selectedArea,namespace,!useCanvas,frame));const source=holder.firstElementChild!;svg.replaceChildren(...source.childNodes);svg.setAttribute('viewBox',source.getAttribute('viewBox')!);svg.setAttribute('role','group');svg.setAttribute('aria-label',inset.name);svg.style.cssText='display:block;width:100%;height:100%;max-width:none;overflow:hidden';svg.querySelector('[data-inset-border]')!.setAttribute('display','none');
        }else if(entry.prepared?.points!==undefined||entry.frame!==inset.frame||changedRenderer||patternsChanged||appearanceChanged){
          svg.querySelector('[data-map-camera]')!.setAttribute('transform',cameraMatrix(inset.frame));replaceMapContent(svg.querySelector('[data-map-points]')!,entry.prepared?.points??serializePoints(inset.frame,!useCanvas,options,patternNamespace,inset.id,undefined,namespace));replaceMapContent(svg.querySelector('[data-map-routes]')!,entry.prepared?.routes??serializeRoutes(inset.frame,options,patternNamespace,inset.id));replaceMapContent(svg.querySelector('[data-map-areas]')!,entry.prepared?.areas??serializeAreas(inset.frame,options,selectedArea,patternNamespace,inset.id));replaceMapContent(svg.querySelector('[data-map-tiles]')!,entry.prepared?.tiles??serializeTiles(inset.frame,options,patternNamespace,inset.id));replaceMapContent(svg.querySelector('[data-map-labels]')!,entry.prepared?.labels??serializeLabels(inset.frame,options,inset.id,patternNamespace));
        }
        svg.setAttribute('font-family',appearance.fontFamily);svg.querySelector('[data-inset-background]')?.setAttribute('fill',inset.background);
        const patternDefinitions=paintPatternDefinitions(svg,inset.frame,patternNamespace);if(patternDefinitions.status==='invalid')throw Error(patternDefinitions.diagnostic.message);
        border.setAttribute('aria-label','Anotaciones de '+inset.name);border.style.cssText='position:absolute;inset:0;width:100%;height:100%;max-width:none;pointer-events:none';paintAnnotationOverlay(border,inset.frame,frame,options,inset.id,'<g data-inset-border="" pointer-events="none">'+insetField(inset,`fill="none" stroke="${inset.borderColor}" stroke-width="${inset.borderWidth}" vector-effect="non-scaling-stroke"`)+'</g>');
        entry.prepared=undefined;targets?.set(inset.id,inset.frame,node,[svg],entry.points.canvas?[entry.points.canvas]:[],border,entry.points.output?[entry.points.output]:[]);entry.renderer=nextRenderer;node.setAttribute('data-point-renderer',entry.renderer);if(entry.points.diagnostic)node.setAttribute('data-point-renderer-fallback',entry.points.diagnostic.code);else node.removeAttribute('data-point-renderer-fallback');entry.frame=inset.frame;entry.shapeKey=shapeKey;entry.patternVersion=patternVersion;entry.appearance=appearance;entry.itemAppearance=getMapItemAppearance(inset.frame);if(container.children[index]!==node)container.insertBefore(node,container.children[index]??null);
      }
      for(const [id,entry] of entries)if(!retained.has(id)){remove(entry);entries.delete(id);}return container;
    }
  };
}
