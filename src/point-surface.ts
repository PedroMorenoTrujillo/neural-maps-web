import type {MapDiagnostic,MapFrame} from '@neural-maps/core';
import {paintPointCanvas,releasePointCanvas} from './canvas.js';
import {createWebglPointRenderer} from './webgl.js';
import type {WebglPointRenderer} from './webgl.js';

type Renderer='svg'|'canvas'|'webgl';
/** One view owns independent GPU/2D contexts; a failed GPU canvas is never reused for2D. */
export function pointSurface(document:Document,invalidate:()=>void,onFallback:(diagnostic:MapDiagnostic)=>void){
 let canvas:HTMLCanvasElement|undefined,gpuCanvas:HTMLCanvasElement|undefined,gpu:WebglPointRenderer|undefined;
 let renderer:Renderer='svg',lastRatio:number|undefined,requestedGpu=false,unavailable:MapDiagnostic|undefined,lastDiagnostic:MapDiagnostic|undefined,disposed=false;
 const surface=(kind:string)=>{const node=document.createElement('canvas');node.setAttribute('aria-hidden','true');node.setAttribute('data-point-surface',kind);node.hidden=true;node.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;transform-origin:0 0';return node;};
 function report(next:MapDiagnostic|undefined){const changed=next?.code!==lastDiagnostic?.code||next?.message!==lastDiagnostic?.message;lastDiagnostic=next;if(next&&changed)onFallback(next);}
 function lost(){if(disposed)return;if(gpuCanvas)gpuCanvas.hidden=true;invalidate();}
 function releaseGpu(){if(gpuCanvas)gpuCanvas.removeEventListener('webglcontextlost',lost);gpu?.dispose();gpu=undefined;if(gpuCanvas){gpuCanvas.width=0;gpuCanvas.height=0;gpuCanvas.remove();gpuCanvas=undefined;}unavailable=undefined;}
 return {
  get canvas(){return renderer==='webgl'?gpuCanvas:renderer==='canvas'?canvas:undefined;},
  get diagnostic(){return lastDiagnostic;},
  paint(frame:MapFrame,mode:Renderer|'auto'|undefined,threshold:number,ratio:number,viewId:string,reuse:boolean):Renderer{
   if(disposed)return 'svg';const previous=renderer,wantGpu=mode==='webgl',count=frame.pointLayers.reduce((n,layer)=>n+layer.drawCount,0),wantCanvas=wantGpu||mode==='canvas'||mode!=='svg'&&count>=threshold;
   if(!wantGpu&&requestedGpu)releaseGpu();requestedGpu=wantGpu;let useGpu=false;
   if(wantGpu){
    if(!gpu&&!unavailable){gpuCanvas=surface('webgl');const created=createWebglPointRenderer(gpuCanvas,{onInvalidate:invalidate});if(created.status==='ok'){gpu=created.value;gpuCanvas.addEventListener('webglcontextlost',lost);}else unavailable=created.diagnostic;}
    if(gpu){useGpu=!!(reuse&&previous==='webgl'&&lastRatio===ratio&&gpu.getState().status==='ready'||gpu.paint(frame,ratio,viewId));report(useGpu?undefined:gpu.getState().lastDiagnostic);}else report(unavailable);
   }else report(undefined);
   let useCanvas=false;
   if(wantCanvas&&!useGpu){if(!canvas)canvas=surface('canvas');useCanvas=!!(reuse&&previous==='canvas'&&lastRatio===ratio||paintPointCanvas(canvas,frame,ratio,viewId));}
   if(!useCanvas&&canvas&&(previous==='canvas'||canvas.width||canvas.height))releasePointCanvas(canvas);
   if(canvas)canvas.hidden=!useCanvas;if(gpuCanvas)gpuCanvas.hidden=!useGpu;renderer=useGpu?'webgl':useCanvas?'canvas':'svg';lastRatio=ratio;return renderer;
  },
  attach(parent:HTMLElement,before:Element|null){for(const node of [canvas,gpuCanvas])if(node&&node.parentElement!==parent)parent.insertBefore(node,before);},
  dispose(){if(disposed)return;disposed=true;releaseGpu();if(canvas){releasePointCanvas(canvas);canvas.remove();canvas=undefined;}renderer='svg';lastDiagnostic=undefined;}
 };
}
