import type {MapDiagnostic,MapFrame} from '@neural-maps/core';
import {paintPointCanvas,releasePointCanvas} from './canvas.js';
import type {PointImageResources} from './point-image-types.js';
import {pointGpuPool} from './point-gpu-pool.js';
import type {PointGpuPool} from './point-gpu-pool.js';
import {orderedPointLayers} from './point-layer-order.js';
import {checkVectorPoints,MapRenderError} from './svg-budget.js';
import {getFrameMapPatterns} from './patterns.js';
import {getFrameMapAppearance} from './appearance.js';
import {getMapItemAppearance,getMapItemPaintScene,itemPaintScope} from './item-appearance.js';
import type {MapItemPaintScene} from './item-appearance.js';
import type {MapPointOutput} from './view-registry.js';
type Renderer='svg'|'canvas'|'webgl';
export interface PointSurfaceCandidate {readonly renderer:Renderer;readonly canvas:HTMLCanvasElement|undefined;readonly diagnostic:MapDiagnostic|undefined;readonly bitmapBytes:number;commit():void;discard():void;}
interface State {readonly frame:MapFrame;readonly mode:Renderer|'auto'|undefined;readonly threshold:number;readonly ratio:number;readonly viewId:string;readonly ids:readonly string[]|undefined;readonly images:PointImageResources|undefined;readonly imageRevision:number;readonly epoch:number;readonly patterns:unknown;readonly appearance:unknown;readonly itemAppearance:unknown;readonly itemPaintScene:MapItemPaintScene|undefined;readonly renderer:Renderer;readonly canvas:HTMLCanvasElement|undefined;readonly diagnostic:MapDiagnostic|undefined;readonly output:MapPointOutput|undefined;}
/** Accepted pixels are immutable until a fully prepared candidate is adopted. One spare node is reused after release. */
export function pointSurface(document:Document,invalidate:()=>void,onFallback:(diagnostic:MapDiagnostic)=>void,sharedPool?:PointGpuPool){
 const pool=sharedPool??pointGpuPool(document,invalidate);let accepted:State|undefined,spare:HTMLCanvasElement|undefined,pending:PointSurfaceCandidate|undefined,disposed=false,generation=0,lastDiagnostic:MapDiagnostic|undefined;
 const bytes=(canvas:HTMLCanvasElement|undefined)=>canvas?canvas.width*canvas.height*4:0;
 const sameIds=(a:readonly string[]|undefined,b:readonly string[]|undefined)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((id,index)=>id===b[index]);
 function release(canvas:HTMLCanvasElement|undefined){if(!canvas)return;releasePointCanvas(canvas);canvas.remove();if(!disposed&&!spare)spare=canvas;}
 function report(next:MapDiagnostic|undefined){const changed=next?.code!==lastDiagnostic?.code||next?.message!==lastDiagnostic?.message;lastDiagnostic=next;if(next&&changed)onFallback(next);}
 const create=()=>{const canvas=document.createElement('canvas');canvas.setAttribute('aria-hidden','true');canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;transform-origin:0 0';return canvas;};
 function imageOwner(frame:MapFrame,ids:readonly string[]|undefined,images:PointImageResources|undefined){if(!images)return;const selected=orderedPointLayers(frame,ids);return selected.status==='ok'&&selected.value.every(layer=>layer.hasImageSymbols===false)?undefined:images;}
 function currentItemPaint(frame:MapFrame,ids:readonly string[]|undefined){
  if(!getMapItemAppearance(frame))return;
  const selected=orderedPointLayers(frame,ids);
  if(selected.status==='ok'&&selected.value.some(layer=>itemPaintScope(frame,layer.type,layer.id)||layer.clustered&&itemPaintScope(frame,'cluster',layer.id)))return getMapItemPaintScene(frame);
 }
 function canReuse(frame:MapFrame,mode:Renderer|'auto'|undefined,threshold:number,ratio:number,viewId:string,ids?:readonly string[],images?:PointImageResources):boolean{images=imageOwner(frame,ids,images);return !!accepted&&accepted.frame===frame&&accepted.mode===mode&&accepted.threshold===threshold&&accepted.ratio===ratio&&accepted.viewId===viewId&&sameIds(accepted.ids,ids)&&accepted.images===images&&accepted.imageRevision===(images?.getState().revision??-1)&&accepted.patterns===getFrameMapPatterns(frame)&&accepted.appearance===getFrameMapAppearance(frame)&&accepted.itemAppearance===getMapItemAppearance(frame)&&accepted.itemPaintScene===currentItemPaint(frame,ids)&&(mode!=='webgl'||accepted.epoch===pool.epoch);}
 function prepare(frame:MapFrame,mode:Renderer|'auto'|undefined,threshold:number,ratio:number,viewId:string,_reuse:boolean,ids?:readonly string[],images?:PointImageResources):PointSurfaceCandidate{
  if(disposed)throw new MapRenderError('POINT_SURFACE_DISPOSED','The point surface was disposed.','pointRenderer');if(pending)throw new MapRenderError('POINT_SURFACE_BUSY','Another point candidate is still being prepared.','pointRenderer');
  const selected=orderedPointLayers(frame,ids);if(selected.status==='invalid')throw new MapRenderError(selected.diagnostic.code,selected.diagnostic.message,selected.diagnostic.path);
  const effectiveImages=imageOwner(frame,ids,images);images=effectiveImages;const count=selected.value.reduce((n,layer)=>n+layer.drawCount,0),imageRevision=images?.getState().revision??-1,patterns=getFrameMapPatterns(frame),appearance=getFrameMapAppearance(frame);
  if(canReuse(frame,mode,threshold,ratio,viewId,ids,images))return Object.freeze({renderer:accepted!.renderer,canvas:accepted!.canvas,diagnostic:accepted!.diagnostic,bitmapBytes:0,commit(){},discard(){}});
  const gpu=mode==='webgl'&&count>0,want=count>0&&(gpu||mode==='canvas'||mode!=='svg'&&count>=threshold);if(!sharedPool)pool.configure(want?1:0);
  let canvas:HTMLCanvasElement|undefined,renderer:Renderer='svg',diagnostic:MapDiagnostic|undefined;
  try{if(want){canvas=spare??create();spare=undefined;if(gpu&&pool.paint(frame,ratio,viewId,ids,canvas))renderer='webgl';else{if(gpu)diagnostic=pool.diagnostic;if(paintPointCanvas(canvas,frame,ratio,viewId,ids,images))renderer='canvas';}if(renderer==='svg'){checkVectorPoints(count);release(canvas);canvas=undefined;}}
   if(renderer==='svg')checkVectorPoints(count);
  }catch(error){release(canvas);throw error;}
  if(canvas){canvas.setAttribute('data-point-surface',renderer==='webgl'?'webgl-copy':'canvas');canvas.hidden=false;}
  const itemPaintScene=currentItemPaint(frame,ids),output:MapPointOutput|undefined=canvas&&renderer!=='svg'?Object.freeze({canvas,frame,layerIds:Object.freeze(selected.value.map(layer=>layer.id)),renderer,imageResources:images,imageRevision,generation:generation+1,itemPaintScene,pixelRatio:ratio}):undefined,state:State={frame,mode,threshold,ratio,viewId,ids:ids===undefined?undefined:Object.freeze([...ids]),images,imageRevision,epoch:pool.epoch,patterns,appearance,itemAppearance:getMapItemAppearance(frame),itemPaintScene,renderer,canvas,diagnostic,output};let settled=false;
  const candidate:PointSurfaceCandidate=Object.freeze({renderer,canvas,diagnostic,bitmapBytes:bytes(canvas),commit(){if(settled)return;settled=true;pending=undefined;if(disposed){release(canvas);return;}const previous=accepted;accepted=state;generation++;if(previous?.canvas!==canvas)release(previous?.canvas);report(diagnostic);},discard(){if(settled)return;settled=true;pending=undefined;release(canvas);}});pending=candidate;return candidate;
 }
 return {
  get canvas(){return accepted?.canvas;},get diagnostic(){return accepted?.diagnostic;},get bitmapBytes(){return bytes(accepted?.canvas);},get imageRevision(){return accepted?.imageRevision??-1;},get imageResources(){return accepted?.images;},get output(){return accepted?.output;},canReuse,prepare,
  paint(frame:MapFrame,mode:Renderer|'auto'|undefined,threshold:number,ratio:number,viewId:string,reuse:boolean,ids?:readonly string[],images?:PointImageResources):Renderer{const candidate=prepare(frame,mode,threshold,ratio,viewId,reuse,ids,images);candidate.commit();return candidate.renderer;},
  attach(parent:HTMLElement,before:Element|null){const canvas=accepted?.canvas;if(canvas&&canvas.parentElement!==parent)parent.insertBefore(canvas,before);},
  clearAccepted(){pending?.discard();release(accepted?.canvas);accepted=undefined;release(spare);spare=undefined;lastDiagnostic=undefined;},
  dispose(){if(disposed)return;disposed=true;pending?.discard();release(accepted?.canvas);accepted=undefined;release(spare);spare=undefined;if(!sharedPool)pool.dispose();lastDiagnostic=undefined;}
 };
}
