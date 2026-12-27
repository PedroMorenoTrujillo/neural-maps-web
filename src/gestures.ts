import {boundPan} from './pan-bounds.js';
import {zoomCamera} from '@neural-maps/core';
import type {MapCamera,MapFrame,XY} from '@neural-maps/core';

// An editable point owns a single-finger drag. A second finger hands both contacts to the camera.
export const pointEditTouchStarts=new WeakSet<Event>();

interface Pointer {editing:boolean;readonly id:number;readonly kind:string;clientX:number;clientY:number;}
interface Sample {readonly center:XY;readonly clientCenter:XY;readonly distance:number;}
interface Gesture {
  frame:MapFrame;
  baseCamera:MapCamera;
  baseline:Sample;
  current:MapCamera;
  moved:boolean;
  rotate:boolean;
  rotationOffset?:XY;
}

/** Recognizes host gestures only. Core still owns zoom/camera mathematics.
 * A gesture paints one affine preview, then proposes one final camera. */
export function mapGestures(
  target:HTMLElement|SVGSVGElement,
  get:()=>Readonly<{frame:MapFrame;touchEnabled:boolean;panBounds?:'map'|'none'}>,
  commit:(camera:MapCamera)=>void,
  start:()=>void,
  accepts:(event:Event)=>boolean=()=>true,
  canvasSurface?:()=>HTMLCanvasElement|readonly HTMLCanvasElement[]|undefined,
  viewportBounds?:()=>DOMRect,
  geometrySurfaces?:()=>readonly SVGElement[],
  globe?:{enabled(frame:MapFrame):boolean;rotate(frame:MapFrame,offset:XY):void},
){
  const window=target.ownerDocument.defaultView!;
  const pointers=new Map<number,Pointer>();
  const removers:Array<()=>void>=[];
  let gesture:Gesture|undefined,raf:number|undefined,suppressUntil=0,disposed=false,rotating=false;

  function listen(host:EventTarget,type:string,listener:EventListener,options?:AddEventListenerOptions){
    host.addEventListener(type,listener,options);
    removers.push(()=>host.removeEventListener(type,listener,options));
  }
  function sample(frame:MapFrame):Sample {
    const active=[...pointers.values()].slice(0,2),a=active[0]!,b=active[1]??a;
    const clientCenter={x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2};
    const bounds=viewportBounds?.()??target.getBoundingClientRect();
    return {
      center:{x:(clientCenter.x-bounds.left)*frame.width/(bounds.width||frame.width),y:(clientCenter.y-bounds.top)*frame.height/(bounds.height||frame.height)},
      clientCenter,distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
    };
  }
  function proposal(g:Gesture,current:Sample):MapCamera {
    const factor=pointers.size>1&&g.baseline.distance>1?current.distance/g.baseline.distance:1;
    const zoomed=zoomCamera({width:g.frame.width,height:g.frame.height,cameraLimits:g.frame.cameraLimits,camera:g.baseCamera},Math.max(.0001,factor),g.baseline.center);
    return boundPan(g.frame,{...zoomed,panX:zoomed.panX+current.center.x-g.baseline.center.x,panY:zoomed.panY+current.center.y-g.baseline.center.y},get().panBounds);
  }
  function geometry(){return geometrySurfaces?.()??[target.querySelector<SVGElement>('[data-map-geometry]'),target.querySelector<SVGElement>('[data-map-overlay-geometry]')].filter((node):node is SVGElement=>!!node);}
  function canvases():readonly HTMLCanvasElement[]{const value=canvasSurface?canvasSurface():target.querySelector<HTMLCanvasElement>('canvas');return !value?[]:Array.isArray(value)?value:[value as HTMLCanvasElement];}
  function renderPreview(){
    raf=undefined;
    if(!gesture||!gesture.moved||disposed)return;
    if(gesture.rotate){applyRotation();return;}
    const {frame,current}=gesture,ratio=current.zoom/frame.camera.zoom;
    const x=frame.width/2+current.panX-ratio*(frame.width/2+frame.camera.panX);
    const y=frame.height/2+current.panY-ratio*(frame.height/2+frame.camera.panY);
    for(const surface of geometry())surface.setAttribute('transform',`translate(${x},${y}) scale(${ratio})`);
    const bounds=viewportBounds?.()??target.getBoundingClientRect(),size=(bounds.width||frame.width)/frame.width;for(const canvas of canvases())canvas.style.transform=`translate(${x*size}px,${y*size}px) scale(${ratio})`;
  }
  function applyRotation(){
    const offset=gesture?.rotationOffset;
    if(!gesture||!offset||!globe)return;
    gesture.rotationOffset=undefined;
    rotating=true;
    try{globe.rotate(gesture.frame,offset);}finally{rotating=false;}
  }
  function updateProposal(g:Gesture,current:Sample){
    if(g.rotate)g.rotationOffset={x:current.center.x-g.baseline.center.x,y:current.center.y-g.baseline.center.y};
    else g.current=proposal(g,current);
  }
  function preview(){
    if(raf!==undefined)return;
    if(typeof window.requestAnimationFrame==='function')raf=window.requestAnimationFrame(renderPreview);
    else renderPreview();
  }
  function clearPreview(){
    if(raf!==undefined)window.cancelAnimationFrame?.(raf);
    raf=undefined;
    for(const surface of geometry())surface.removeAttribute('transform');for(const canvas of canvases())canvas.style.transform='';
  }
  function capture(){
    for(const id of pointers.keys())try{target.setPointerCapture?.(id);}catch{/* Pointer may already have ended. */}
  }
  function release(ids:readonly number[]){
    for(const id of ids)try{if(target.hasPointerCapture?.(id))target.releasePointerCapture(id);}catch{/* A cancelled browser pointer is already released. */}
  }
  function cancel(){
    const ids=[...pointers.keys()];
    if(gesture?.moved)suppressUntil=Date.now()+650;
    gesture=undefined;pointers.clear();target.removeAttribute('data-map-grabbing');clearPreview();release(ids);
  }
  function update(pointer:Pointer,event:PointerEvent){
    if(Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)){pointer.clientX=event.clientX;pointer.clientY=event.clientY;}
  }
  function moved(g:Gesture,current:Sample){
    return pointers.size>1||Math.hypot(current.clientCenter.x-g.baseline.clientCenter.x,current.clientCenter.y-g.baseline.clientCenter.y)>5;
  }

  listen(target,'pointerdown',event=>{
    const e=event as PointerEvent,kind=e.pointerType||'mouse';
    if(disposed||!accepts(event)||(kind==='touch'&&!get().touchEnabled)||(kind!=='touch'&&e.button!==0)||pointers.size>=2)return;
    if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY)||pointers.has(e.pointerId))return;
    if(pointers.size&&[...pointers.values()][0]!.kind!==kind)return;
    if(!pointers.size){
      suppressUntil=0;
      if(kind==='mouse'||kind==='pen')target.setAttribute('data-map-grabbing','');
    }
    if(pointers.size)for(const active of pointers.values())active.editing=false;
    pointers.set(e.pointerId,{editing:pointers.size===0&&pointEditTouchStarts.has(event),id:e.pointerId,kind,clientX:e.clientX,clientY:e.clientY});
    if(!gesture){const frame=get().frame;gesture={frame,baseCamera:frame.camera,current:frame.camera,baseline:sample(frame),moved:false,rotate:globe?.enabled(frame)??false};start();}
    else {
      if(gesture.rotate){applyRotation();gesture.frame=get().frame;gesture.current=gesture.frame.camera;gesture.rotate=false;}
      // Rebase at the second finger without discarding an in-progress pan.
      gesture.baseCamera=gesture.current;gesture.baseline=sample(gesture.frame);gesture.moved=true;capture();
    }
    // Keep taps on their original SVG targets. Capture starts with movement or
    // a second finger so pointer capture cannot turn a region tap into a blank click.
  });
  listen(window,'pointermove',event=>{
    const e=event as PointerEvent,p=pointers.get(e.pointerId),g=gesture;
    if(!p||!g||disposed)return;update(p,e);if(p.editing)return;const current=sample(g.frame);
    if(!g.moved&&!moved(g,current))return;
    g.moved=true;updateProposal(g,current);capture();
    if(e.cancelable)e.preventDefault();preview();
  },{passive:false});
  listen(window,'pointerup',event=>{
    const e=event as PointerEvent,p=pointers.get(e.pointerId),g=gesture;
    if(!p||!g)return;
    if(p.editing){cancel();return;}
    update(p,e);const current=sample(g.frame);
    if(g.moved||moved(g,current)){g.moved=true;updateProposal(g,current);}
    if(g.rotate)applyRotation();
    pointers.delete(e.pointerId);
    if(pointers.size){
      if(globe?.enabled(g.frame)){
        clearPreview();
        rotating=true;
        try{commit(g.current);}finally{rotating=false;}
        if(!gesture)return;
        g.frame=get().frame;
        g.current=g.frame.camera;
        g.rotate=true;
      }
      g.baseCamera=g.current;
      g.baseline=sample(g.frame);
      release([e.pointerId]);
      preview();
      return;
    }
    gesture=undefined;target.removeAttribute('data-map-grabbing');clearPreview();release([e.pointerId]);
    if(g.moved){suppressUntil=Date.now()+650;if(!g.rotate)commit(g.current);}
  });
  listen(window,'pointercancel',event=>{if(pointers.has((event as PointerEvent).pointerId))cancel();});
  listen(target,'lostpointercapture',event=>{
    const id=(event as PointerEvent).pointerId;
    // Touch implicitly captures the original SVG child. Transferring that
    // capture to this surface bubbles a loss from the child first; it does
    // not mean that the surface has lost its active gesture.
    if(event.target===target&&pointers.has(id)&&!target.hasPointerCapture?.(id))cancel();
  });
  listen(window,'blur',cancel);
  // Safari's native gesture events must not zoom the page over an active map.
  // In page mode the browser keeps ownership of these gestures.
  const nativeGesture=(event:Event)=>{if(get().touchEnabled&&event.cancelable)event.preventDefault();};
  listen(target,'gesturestart',nativeGesture,{passive:false});
  listen(target,'gesturechange',nativeGesture,{passive:false});

  return {
    synchronize(frame:MapFrame){if(!gesture||rotating)return;const before=gesture.frame;if(!get().touchEnabled||before.layout!==frame.layout||before.width!==frame.width||before.height!==frame.height||before.camera.zoom!==frame.camera.zoom||before.camera.panX!==frame.camera.panX||before.camera.panY!==frame.camera.panY||before.cameraLimits?.[0]!==frame.cameraLimits?.[0]||before.cameraLimits?.[1]!==frame.cameraLimits?.[1])cancel();},
    repaint(){if(gesture?.moved)preview();},
    active:()=>!!gesture,
    consumeClick:()=>Date.now()<suppressUntil,
    cancel,
    destroy(){if(disposed)return;cancel();disposed=true;for(const remove of removers)remove();},
  };
}
