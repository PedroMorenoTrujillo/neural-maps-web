import type {MapDiagnostic,MapFrame,MapInsetFrame} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {serializeInset,serializePoints,serializeRoutes,serializeAreas,serializeLabels,serializeTiles,cameraMatrix,insetField} from './svg.js';
import {paintAnnotationOverlay} from './annotation-overlay.js';
import {pointSurface} from './point-surface.js';
import type {createViewTargetRegistry} from './view-registry.js';
import {paintPatternDefinitions,getFramePatternRevision} from './patterns.js';
import {getFrameMapAppearance} from './appearance.js';
import type {ResolvedMapAppearance} from './appearance.js';
interface Entry {readonly node:HTMLDivElement;readonly svg:SVGSVGElement;readonly border:SVGSVGElement;points:ReturnType<typeof pointSurface>;frame:MapFrame|undefined;shapeKey:string;renderer:'svg'|'canvas'|'webgl';patternVersion?:unknown;appearance?:ResolvedMapAppearance;}
/** Each view owns its drawing surfaces; the same Core frames feed standalone SVG export. */
export function insetRenderer(document:Document,window:Window&typeof globalThis,invalidate:()=>void=()=>{},onFallback:(diagnostic:MapDiagnostic,viewId:string)=>void=()=>{},targets?:ReturnType<typeof createViewTargetRegistry>){
  const entries=new Map<string,Entry>();let container:HTMLDivElement|undefined;
  function remove(entry:Entry){entry.points.dispose();entry.node.remove();}
  return {
    canvas:(id:string)=>entries.get(id)?.points.canvas,
    clear(){for(const entry of entries.values())remove(entry);entries.clear();container?.remove();container=undefined;},
    update(stage:HTMLElement,frame:MapFrame,options:MapOptions,selectedId:string|null,selectedArea:MapOptions['selectedArea'],namespace:string){
      if(container?.parentElement!==stage){container?.remove();container=document.createElement('div');container.setAttribute('data-inset-surfaces','');container.style.cssText='position:absolute;inset:0;pointer-events:none';stage.append(container);}
      const retained=new Set<string>();
      for(const [index,inset] of frame.insets.entries()){
        retained.add(inset.id);let entry=entries.get(inset.id);if(!entry){const node=document.createElement('div'),svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),border=document.createElementNS('http://www.w3.org/2000/svg','svg');node.setAttribute('data-map-inset',inset.id);node.className='nm-inset-surface';node.tabIndex=0;node.setAttribute('role','group');node.append(svg,border);container.append(node);entry={node,svg,border,points:pointSurface(document,invalidate,diagnostic=>onFallback(diagnostic,inset.id)),frame:undefined,shapeKey:'',renderer:'svg'};entries.set(inset.id,entry);}
        const {node,svg,border}=entry,b=inset.bounds,patternNamespace=namespace+'-view-'+(index+1),patternVersion=getFramePatternRevision(inset.frame),patternsChanged=entry.patternVersion!==patternVersion,appearance=getFrameMapAppearance(inset.frame,options),appearanceChanged=entry.appearance!==appearance;node.setAttribute('aria-label',inset.name);node.style.cssText=`position:absolute;left:${b.left/frame.width*100}%;top:${b.top/frame.height*100}%;width:${(b.right-b.left)/frame.width*100}%;height:${(b.bottom-b.top)/frame.height*100}%;pointer-events:auto;overflow:hidden;outline-offset:-3px;box-sizing:border-box;`;
        node.style.clipPath=inset.shape==='ellipse'?'ellipse(50% 50% at 50% 50%)':inset.shape==='polygon'?`polygon(evenodd,${inset.field.map(p=>p.x/inset.frame.width*100+'% '+p.y/inset.frame.height*100+'%').join(',')})`:'inset(0)';node.style.touchAction=options.touchInteraction==='page'?'auto':'none';
        const nextRenderer=entry.points.paint(inset.frame,options.pointRenderer,options.canvasThreshold??2000,(window.devicePixelRatio||1)*(stage.clientWidth||frame.width)/frame.width*(b.right-b.left)/inset.frame.width,inset.id,entry.frame===inset.frame&&!patternsChanged&&!appearanceChanged),useCanvas=nextRenderer!=='svg',changedRenderer=entry.renderer!==nextRenderer,shapeKey=JSON.stringify([inset.field,inset.shape,inset.frame.width,inset.frame.height,patternNamespace]);
        entry.points.attach(node,border);
        if(!entry.frame||entry.frame.layout!==inset.frame.layout||entry.shapeKey!==shapeKey){
          const holder=document.createElementNS('http://www.w3.org/2000/svg','g');holder.innerHTML=serializeInset(inset,{...options,annotationLayers:[]},selectedId,selectedArea,namespace,!useCanvas,frame);const source=holder.firstElementChild!;svg.replaceChildren(...source.childNodes);svg.setAttribute('viewBox',source.getAttribute('viewBox')!);svg.setAttribute('role','img');svg.setAttribute('aria-label',inset.name);svg.style.cssText='display:block;width:100%;height:100%;max-width:none;overflow:hidden';svg.querySelector('[data-inset-border]')!.setAttribute('display','none');
        }else if(entry.frame!==inset.frame||changedRenderer||patternsChanged||appearanceChanged){
          svg.querySelector('[data-map-camera]')!.setAttribute('transform',cameraMatrix(inset.frame));svg.querySelector('[data-map-points]')!.innerHTML=serializePoints(inset.frame,!useCanvas,options,patternNamespace,inset.id);svg.querySelector('[data-map-routes]')!.innerHTML=serializeRoutes(inset.frame,options,patternNamespace,inset.id);svg.querySelector('[data-map-areas]')!.innerHTML=serializeAreas(inset.frame,options,selectedArea,patternNamespace,inset.id);svg.querySelector('[data-map-tiles]')!.innerHTML=serializeTiles(inset.frame,options,patternNamespace,inset.id);svg.querySelector('[data-map-labels]')!.innerHTML=serializeLabels(inset.frame,options,inset.id);
        }
        svg.setAttribute('font-family',appearance.fontFamily);svg.querySelector('[data-inset-background]')?.setAttribute('fill',inset.background);
        const patternDefinitions=paintPatternDefinitions(svg,inset.frame,patternNamespace);if(patternDefinitions.status==='invalid')throw Error(patternDefinitions.diagnostic.message);
        border.setAttribute('aria-label','Anotaciones de '+inset.name);border.style.cssText='position:absolute;inset:0;width:100%;height:100%;max-width:none;pointer-events:none';paintAnnotationOverlay(border,inset.frame,frame,options,inset.id,'<g data-inset-border="" pointer-events="none">'+insetField(inset,`fill="none" stroke="${inset.borderColor}" stroke-width="${inset.borderWidth}" vector-effect="non-scaling-stroke"`)+'</g>');
        targets?.set(inset.id,inset.frame,node,[svg],entry.points.canvas?[entry.points.canvas]:[],border);entry.renderer=nextRenderer;node.setAttribute('data-point-renderer',entry.renderer);if(entry.points.diagnostic)node.setAttribute('data-point-renderer-fallback',entry.points.diagnostic.code);else node.removeAttribute('data-point-renderer-fallback');entry.frame=inset.frame;entry.shapeKey=shapeKey;entry.patternVersion=patternVersion;entry.appearance=appearance;if(container.children[index]!==node)container.insertBefore(node,container.children[index]??null);
      }
      for(const [id,entry] of entries)if(!retained.has(id)){remove(entry);entries.delete(id);}return container;
    }
  };
}
