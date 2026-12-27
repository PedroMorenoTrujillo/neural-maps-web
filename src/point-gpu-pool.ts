import type {MapDiagnostic,MapFrame} from '@neural-maps/core';
import {createManagedWebglPointRenderer} from './webgl.js';
import type {WebglPointRenderer} from './webgl.js';
export interface PointGpuPool {
 readonly copying:boolean;readonly bitmapBytes:number;readonly epoch:number;readonly ready:boolean;readonly diagnostic:MapDiagnostic|undefined;
 configure(outputs:number):void;registerDirectRelease(release:()=>void):()=>void;
 paint(frame:MapFrame,ratio:number,viewId:string,layerIds:readonly string[]|undefined,output:HTMLCanvasElement):boolean;
 dispose():void;
}
/** A multi-output map streams one GPU scratch owner into bounded, separately owned 2D outputs. */
export function pointGpuPool(document:Document,invalidate:()=>void):PointGpuPool{
 let copying=false,epoch=0,disposed=false,canvas:HTMLCanvasElement|undefined,renderer:WebglPointRenderer|undefined,diagnostic:MapDiagnostic|undefined,unavailable=false;const direct=new Set<()=>void>();
 function lost(){if(disposed)return;epoch++;invalidate();}
 function release(){const held=renderer;renderer?.dispose();renderer=undefined;if(canvas){canvas.removeEventListener('webglcontextlost',lost);try{if(held)canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();}catch{/* Contexts may already be unavailable. */}canvas.width=0;canvas.height=0;canvas=undefined;}unavailable=false;diagnostic=undefined;}
 const error=(code:string,message:string)=>{diagnostic=Object.freeze({code,message,path:'pointRenderer'});return false;};
 return {
  get copying(){return copying;},get bitmapBytes(){return canvas?canvas.width*canvas.height*4:0;},get epoch(){return epoch;},get ready(){return !!renderer&&renderer.getState().status==='ready';},get diagnostic(){return diagnostic;},
  configure(outputs){const next=outputs>0;if(next===copying)return;for(const dispose of direct)dispose();release();copying=next;epoch++;},
  registerDirectRelease(callback){direct.add(callback);return ()=>direct.delete(callback);},
  paint(frame,ratio,viewId,layerIds,output){
   if(disposed)return error('WEBGL_POOL_DISPOSED','The map GPU pool has been disposed.');if(!copying)return error('WEBGL_POOL_MODE','GPU outputs require the shared-copy GPU mode.');
   if(!renderer&&!unavailable){canvas=document.createElement('canvas');canvas.setAttribute('data-point-gpu-scratch','');const created=createManagedWebglPointRenderer(canvas,{maxBufferBytes:67_108_864,onInvalidate(){epoch++;invalidate();}});if(created.status==='invalid'){diagnostic=created.diagnostic;unavailable=true;}else{renderer=created.value;canvas.addEventListener('webglcontextlost',lost);}}
   if(!renderer||!canvas)return false;
   if(!renderer.paint(frame,ratio,viewId,layerIds)){diagnostic=renderer.getState().lastDiagnostic;return false;}
   try{const context=output.getContext('2d');if(!context||typeof context.drawImage!=='function')return error('WEBGL_SURFACE_COPY_UNSUPPORTED','A separate Canvas2D output is required for interleaved GPU batches.');output.width=canvas.width;output.height=canvas.height;context.setTransform(1,0,0,1,0,0);context.clearRect(0,0,output.width,output.height);context.drawImage(canvas,0,0);diagnostic=undefined;return true;}
   catch{return error('WEBGL_SURFACE_COPY_FAILED','Unable to copy a completed GPU batch to its owned output.');}
  },
  dispose(){if(disposed)return;disposed=true;for(const dispose of direct)dispose();direct.clear();release();epoch++;}
 };
}
