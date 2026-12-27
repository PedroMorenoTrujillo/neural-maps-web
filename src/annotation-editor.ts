import {replaceMapContent} from './render-fragment.js';
import type {MapFrame,MapResult,XY} from '@neural-maps/core';
import {annotationEditError,annotationHandlePosition,proposeAnnotationEdit} from './annotation-edit.js';
import type {AnnotationEditProposal,AnnotationEditReference,AnnotationEditTarget} from './annotation-edit.js';
import {serializeAnnotation} from './annotation-svg.js';
import {getMapAnnotations} from './annotations.js';
import {mapInteractionRule} from './interaction.js';
import type {MapController,PlannedAnnotation} from './types.js';
import {getMapViewTargets} from './view-registry.js';

export interface AnnotationEditorOptions {
  readonly layers?:readonly string[];
  /** Logical root-map pixels per keyboard arrow press. */
  readonly keyboardStep?:number;
  readonly touch?:boolean;
  readonly onPreview?:(proposal:AnnotationEditProposal)=>void;
  readonly onCommit:(proposal:AnnotationEditProposal)=>void;
  readonly onCancel?:(reason:'cancelled'|'frame-changed'|'multitouch'|'destroyed')=>void;
}

export interface MapAnnotationEditor {
  select(reference:AnnotationEditReference|null):MapResult<true>;
  nudge(target:AnnotationEditTarget,delta:XY):MapResult<AnnotationEditProposal>;
  isDragging():boolean;
  cancel():void;
  destroy():void;
}

interface Gesture {
  readonly id:number;
  readonly frame:MapFrame;
  readonly item:PlannedAnnotation;
  readonly target:AnnotationEditTarget;
  readonly pointer:XY;
  readonly button:HTMLButtonElement;
  last?:AnnotationEditProposal;
}

const editors=new WeakMap<MapController,MapAnnotationEditor>();
const positionTarget=Object.freeze({kind:'annotation' as const});
const svgNamespace='http://www.w3.org/2000/svg';
const keyOf=(target:AnnotationEditTarget)=>target.kind==='annotation'?'annotation':String(target.index);
const arrowDelta:Readonly<Record<string,XY>>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}};

export function createAnnotationEditor(map:MapController,options:AnnotationEditorOptions):MapResult<MapAnnotationEditor>{
  if(!map||map.isDestroyed()||editors.has(map))return annotationEditError('Expected a live map without an annotation editor.');
  if(!options||typeof options.onCommit!=='function'||options.onPreview!==undefined&&typeof options.onPreview!=='function'||
    options.onCancel!==undefined&&typeof options.onCancel!=='function'||options.touch!==undefined&&typeof options.touch!=='boolean'||
    options.layers!==undefined&&(!Array.isArray(options.layers)||options.layers.some(id=>typeof id!=='string'||!id)))
    return annotationEditError('Expected an edit commit callback and valid annotation editor options.');
  const step=options.keyboardStep??8;
  if(!Number.isFinite(step)||step<=0||step>100)return annotationEditError('Keyboard movement must be greater than zero and at most 100 pixels.');
  const root=map.getElement(),document=root.ownerDocument,window=document.defaultView;
  if(!window)return annotationEditError('Expected a Web map connected to a document.');
  const layers=options.layers?new Set(options.layers):undefined;
  const overlay=document.createElement('div'),status=document.createElement('div'),handles=new Map<string,HTMLButtonElement>();
  overlay.setAttribute('data-annotation-editor','');
  overlay.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:2';
  status.setAttribute('role','status');
  status.style.cssText='position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
  overlay.append(status);
  let selected:AnnotationEditReference|undefined,gesture:Gesture|undefined,ghost:SVGGElement|undefined,destroyed=false;
  const cleanup:Array<()=>void>=[];
  const stage=()=>root.querySelector<HTMLElement>('[data-map-stage]');
  const acceptsTouch=()=>options.touch!==false&&map.captureState().options.touchInteraction!=='page';
  function listen(target:EventTarget,type:string,handler:EventListener){
    target.addEventListener(type,handler,{capture:true,passive:false});
    cleanup.push(()=>target.removeEventListener(type,handler,true));
  }
  function resolve(reference:AnnotationEditReference|undefined):PlannedAnnotation|undefined{
    if(!reference||layers&&!layers.has(reference.layerId))return;
    const options=map.captureState().options;
    if(!mapInteractionRule(options.interaction,{kind:'annotation',layerId:reference.layerId}).tracking)return;
    const result=getMapAnnotations(map.getFrame(),options);
    if(result.status==='ok')return result.value.items.find(item=>item.source.interactive&&item.layerId===reference.layerId&&item.id===reference.id);
  }
  function layout(item:PlannedAnnotation|undefined){
    const container=stage();
    if(!container)return;
    if(overlay.parentNode!==container)container.append(overlay);
    const frame=map.getFrame();
    const vertices:AnnotationEditTarget[]=item&&item.anchors.length>1?item.anchors.map((_anchor,index)=>({kind:'anchor',index})):[];
    const targets=item?[positionTarget,...vertices]:[];
    const active=new Set<string>();
    for(const target of targets){
      const key=keyOf(target),point=annotationHandlePosition(frame,item!,target);
      if(!point)continue;
      active.add(key);
      let button=handles.get(key);
      if(!button){
        button=document.createElement('button');
        button.type='button';
        button.setAttribute('data-annotation-edit-handle',key);
        button.style.cssText='position:absolute;transform:translate(-50%,-50%);width:28px;height:28px;padding:0;border:1px solid var(--neu-border,#94a3b8);border-radius:50%;background:var(--neu-surface,#fff);color:var(--neu-text,#1b365e);font:600 14px/1 system-ui;cursor:grab;pointer-events:auto;-webkit-user-select:none;user-select:none';
        button.textContent=target.kind==='annotation'?'↔':String(target.index+1);
        handles.set(key,button);
        button.addEventListener('pointerdown',start);
        button.addEventListener('lostpointercapture',event=>{if(event.pointerId===gesture?.id)cancel();});
        button.addEventListener('keydown',keyDown);
        button.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();});
        overlay.append(button);
      }
      let {x,y}=point;
      if(target.kind==='annotation'&&vertices.some(vertex=>{
        const p=annotationHandlePosition(frame,item!,vertex);
        return p&&Math.hypot(x-p.x,y-p.y)<22;
      }))y-=24;
      button.style.left=`clamp(14px, ${100*x/frame.width}%, calc(100% - 14px))`;
      button.style.top=`clamp(14px, ${100*y/frame.height}%, calc(100% - 14px))`;
      button.style.touchAction=acceptsTouch()?'none':'auto';
      button.setAttribute('aria-label',`${item!.name}. ${target.kind==='annotation'?'Mover anotación':'Mover vértice '+(target.index+1)} con las flechas`);
    }
    for(const [key,button] of handles)if(!active.has(key)){button.remove();handles.delete(key);}
  }
  function control(event:Event):AnnotationEditTarget|undefined{
    const element=(event.target as Element|undefined)?.closest?.('[data-annotation-edit-handle]');
    const key=element?.getAttribute('data-annotation-edit-handle');
    if(!key||handles.get(key)!==element)return;
    return key==='annotation'?positionTarget:{kind:'anchor',index:Number(key)};
  }
  function logicalPointer(event:PointerEvent,frame:MapFrame):XY|undefined{
    const box=stage()?.getBoundingClientRect();
    if(!box||!Number.isFinite(event.clientX)||!Number.isFinite(event.clientY))return;
    return {x:(event.clientX-box.left)*frame.width/(box.width||frame.width),y:(event.clientY-box.top)*frame.height/(box.height||frame.height)};
  }
  function clearPreview(){
    ghost?.remove();
    ghost=undefined;
  }
  function release(current:Gesture){
    try{current.button.releasePointerCapture?.(current.id);}catch{}
  }
  function cancel(reason:Parameters<NonNullable<AnnotationEditorOptions['onCancel']>>[0]='cancelled'){
    const current=gesture;
    if(!current)return;
    gesture=undefined;
    clearPreview();
    release(current);
    if(!destroyed)layout(resolve(selected));
    options.onCancel?.(reason);
  }
  function announce(proposal:AnnotationEditProposal){
    const target=proposal.target.kind==='annotation'?'Anotación':'Vértice '+(proposal.target.index+1);
    status.textContent=`Movimiento de ${target.toLowerCase()} propuesto. ${proposal.annotation.name}`;
  }
  function nudge(target:AnnotationEditTarget,delta:XY):MapResult<AnnotationEditProposal>{
    const item=destroyed?undefined:resolve(selected);
    if(!item||gesture||!target||target.kind!=='annotation'&&target.kind!=='anchor')
      return annotationEditError('Select an available annotation before moving it.');
    const result=proposeAnnotationEdit(map,item,target,delta);
    if(result.status==='invalid')return result;
    const {proposal}=result.value;
    options.onCommit(proposal);
    announce(proposal);
    return {status:'ok',value:proposal};
  }
  listen(window,'pointerdown',event=>{
    if(gesture&&(event as PointerEvent).pointerId!==gesture.id)cancel('multitouch');
  });
  function start(pointer:PointerEvent){
    const target=control(pointer);
    if(destroyed||!target||gesture||pointer.button!==0||pointer.isPrimary===false||!Number.isFinite(pointer.pointerId)||
      pointer.pointerType==='touch'&&!acceptsTouch())return;
    const item=resolve(selected),frame=map.getFrame(),position=logicalPointer(pointer,frame);
    if(!item||!position)return;
    pointer.stopImmediatePropagation();
    map.hideTooltip();
    const button=handles.get(keyOf(target))!;
    gesture={id:pointer.pointerId,frame,item,target,pointer:position,button};
    try{button.setPointerCapture?.(pointer.pointerId);}catch{}
  }
  listen(window,'pointermove',event=>{
    const current=gesture,pointer=event as PointerEvent;
    if(!current||pointer.pointerId!==current.id)return;
    event.stopImmediatePropagation();
    if(map.getFrame()!==current.frame){cancel('frame-changed');return;}
    const point=logicalPointer(pointer,current.frame);
    if(!point)return;
    const delta={x:point.x-current.pointer.x,y:point.y-current.pointer.y};
    if(!current.last&&Math.hypot(delta.x,delta.y)<4)return;
    event.preventDefault();
    const result=proposeAnnotationEdit(map,current.item,current.target,delta);
    if(result.status==='invalid'){
      if(result.diagnostic.code==='ANNOTATION_EDIT_NO_MOVEMENT'){current.last=undefined;clearPreview();layout(current.item);}
      return;
    }
    const {proposal,preview}=result.value,foreground=getMapViewTargets(root,preview.viewId)?.foreground;
    current.last=proposal;
    if(foreground){
      if(!ghost){
        ghost=document.createElementNS(svgNamespace,'g');
        ghost.setAttribute('data-annotation-edit-preview','');
        ghost.setAttribute('aria-hidden','true');
        ghost.setAttribute('opacity','.7');
        foreground.append(ghost);
      }
      replaceMapContent(ghost,serializeAnnotation(preview,false,current.frame));
    }
    layout(preview);
    options.onPreview?.(proposal);
  });
  listen(window,'pointerup',event=>{
    const current=gesture,pointer=event as PointerEvent;
    if(!current||pointer.pointerId!==current.id)return;
    event.stopImmediatePropagation();
    if(map.getFrame()!==current.frame){cancel('frame-changed');return;}
    gesture=undefined;
    clearPreview();
    release(current);
    layout(resolve(selected));
    if(!current.last)return;
    event.preventDefault();
    const point=logicalPointer(pointer,current.frame);
    const final=point?proposeAnnotationEdit(map,current.item,current.target,{x:point.x-current.pointer.x,y:point.y-current.pointer.y}):undefined;
    const proposal=final?.status==='ok'?final.value.proposal:final?.diagnostic.code==='ANNOTATION_EDIT_NO_MOVEMENT'?undefined:current.last;
    if(proposal){options.onCommit(proposal);announce(proposal);}
  });
  listen(window,'pointercancel',event=>{if((event as PointerEvent).pointerId===gesture?.id)cancel();});
  listen(window,'blur',event=>{if(event.target===window)cancel();});
  listen(window,'keydown',event=>{
    if(gesture&&(event as KeyboardEvent).key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel();}
  });
  function keyDown(event:KeyboardEvent){
    const key=event.key,target=control(event),movement=Object.hasOwn(arrowDelta,key)?arrowDelta[key]:undefined;
    if(!target||!movement)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    nudge(target,{x:movement.x*step,y:movement.y*step});
  }
  const unsubscribe=map.subscribe(event=>{
    if(destroyed)return;
    if(gesture&&gesture.frame!==event.frame)cancel('frame-changed');
    else if(!gesture&&selected)layout(resolve(selected));
  },{types:['render','data']});
  function destroy(){
    if(destroyed)return;
    destroyed=true;
    try{cancel('destroyed');}
    finally{
      clearPreview();
      overlay.remove();
      for(const remove of cleanup)remove();
      unsubscribe();
      unwatch();
      editors.delete(map);
    }
  }
  const unwatch=map.onDestroy(destroy);
  const editor:MapAnnotationEditor=Object.freeze({
    select(reference:AnnotationEditReference|null):MapResult<true>{
      const item=destroyed?undefined:resolve(reference??undefined);
      if(destroyed||reference!==null&&!item)return annotationEditError('Select an available interactive annotation.');
      cancel();
      selected=reference?Object.freeze({layerId:reference.layerId,id:reference.id}):undefined;
      layout(item);
      return {status:'ok',value:true};
    },
    nudge,isDragging:()=>!!gesture,cancel:()=>cancel(),destroy,
  });
  editors.set(map,editor);
  return {status:'ok',value:editor};
}
