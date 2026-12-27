import {pointEditTouchStarts} from './gestures.js';
import {mapInteractionRule,queryInteractionItems} from './interaction.js';
import {pixelToLonLat,lonLatToPixel,mapInsetAt,pointSymbolPath} from '@neural-maps/core';
import type {MapFrame,MapResult,PlannedPoint,Position,XY} from '@neural-maps/core';
import type {MapController,MapPointEditor,PointEditorOptions,PointEditProposal} from './types.js';
const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_POINT_EDITOR',message,path:'pointEditor'}});
const validPosition=(p:unknown):p is Position=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=-180&&p[0]<=180&&p[1]>=-90&&p[1]<=90;
interface Drag {readonly id:number;readonly point:PlannedPoint;readonly frame:MapFrame;readonly start:XY;readonly viewId:string;moved:boolean;proposal:PointEditProposal|undefined;}
const editors=new WeakMap<MapController,MapPointEditor>();
/** Optional controlled editor. A drag previews one glyph and proposes an edit; source data remains immutable. */
export function createPointEditor(map:MapController,options:PointEditorOptions):MapResult<MapPointEditor>{
  if(!map||map.isDestroyed())return invalid('Expected a live map.');if(map.getFrame().coordinateSpace!=='geographic')return {status:'invalid',diagnostic:{code:'POINT_EDITOR_COORDINATE_SPACE_UNSUPPORTED',message:'Point editing currently requires geographic coordinates; planar X/Y editing is not supported.',path:'pointEditor.coordinateSpace'}};if(!options||typeof options.onCommit!=='function')return invalid('An onCommit callback must apply accepted edits.');
  if(editors.has(map))return invalid('This map already has a point editor.');
  if(options.axis!==undefined&&!['both','longitude','latitude'].includes(options.axis)||options.touch!==undefined&&typeof options.touch!=='boolean'||options.layers!==undefined&&(!Array.isArray(options.layers)||options.layers.some((id:unknown)=>typeof id!=='string'||!id)))return invalid('Invalid editable layers, axis or touch policy.');
  const threshold=options.threshold??4,tolerance=options.tolerance??6,bounds={...(options.bounds??{west:-180,east:180,south:-90,north:90})},snap=typeof options.snap==='number'?[options.snap,options.snap]:options.snap;
  if(!Number.isFinite(threshold)||threshold<0||threshold>100||!Number.isFinite(tolerance)||tolerance<0||tolerance>100||![bounds.west,bounds.east,bounds.south,bounds.north].every(Number.isFinite)||bounds.west<-180||bounds.west>180||bounds.east<-180||bounds.east>180||bounds.south<-90||bounds.north>90||bounds.south>bounds.north||snap!==undefined&&(!Array.isArray(snap)||snap.length!==2||snap.some((n:unknown)=>typeof n!=='number'||!Number.isFinite(n)||n<=0||n>360)))return invalid('Invalid edit thresholds, bounds or snapping grid.');
  for(const callback of [options.onPreview,options.onCancel,options.constrain])if(callback!==undefined&&typeof callback!=='function')return invalid('Expected edit callbacks.');
  const root=map.getElement(),document=root.ownerDocument,window=document.defaultView;if(!window)return invalid('Expected a connected Web map.');
  const layers=options.layers?new Set(options.layers):undefined,axis=options.axis??'both',listeners:Array<()=>void>=[];let drag:Drag|undefined,ghost:SVGSVGElement|undefined,destroyed=false,suppressUntil=0,removeEvents=()=>{};
  const inside=(p:Position)=>p[1]>=bounds.south&&p[1]<=bounds.north&&(bounds.west<=bounds.east?p[0]>=bounds.west&&p[0]<=bounds.east:p[0]>=bounds.west||p[0]<=bounds.east);
  function listen(target:EventTarget,type:string,fn:EventListener){target.addEventListener(type,fn,{capture:true,passive:false});listeners.push(()=>target.removeEventListener(type,fn,true));}
  function geometry(){const svg=root.querySelector<SVGSVGElement>('svg[data-neural-map]')!;return {svg,box:svg.getBoundingClientRect()};}
  function pixel(e:PointerEvent,frame:MapFrame):XY|undefined{if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;const {box}=geometry();return {x:(e.clientX-box.left)*frame.width/(box.width||frame.width),y:(e.clientY-box.top)*frame.height/(box.height||frame.height)};}
  function removeGhost(){ghost?.remove();ghost=undefined;}
  function release(d:Drag){try{root.releasePointerCapture?.(d.id);}catch{}}
  function cancel(reason:Parameters<NonNullable<PointEditorOptions['onCancel']>>[0]='cancelled'){const current=drag;if(!current)return;drag=undefined;removeGhost();release(current);if(current.moved||reason==='multitouch')suppressUntil=Date.now()+650;options.onCancel?.(reason);}
  function proposal(d:Drag,event:PointerEvent):PointEditProposal|undefined{
    const p=pixel(event,d.frame);if(!p||p.x<0||p.y<0||p.x>d.frame.width||p.y>d.frame.height||(mapInsetAt(d.frame,p.x,p.y)?.id??'main')!==d.viewId)return;
    const raw=pixelToLonLat(d.frame,p.x,p.y,d.viewId);if(!raw||!validPosition(raw))return;let lon=axis==='latitude'?d.point.coordinate[0]:raw[0],lat=axis==='longitude'?d.point.coordinate[1]:raw[1];
    if(snap){if(axis!=='latitude')lon=Math.round(lon/snap[0]!)*snap[0]!;if(axis!=='longitude')lat=Math.round(lat/snap[1]!)*snap[1]!;}
    lon=bounds.west<=bounds.east?Math.max(bounds.west,Math.min(bounds.east,lon)):lon>=bounds.west||lon<=bounds.east?lon:Math.abs(lon-bounds.west)<=Math.abs(lon-bounds.east)?bounds.west:bounds.east;lat=Math.max(bounds.south,Math.min(bounds.north,lat));
    let coordinate:Position=Object.freeze([lon,lat]);let result:PointEditProposal=Object.freeze({point:d.point,original:d.point.coordinate,coordinate,pixel:Object.freeze(lonLatToPixel(d.frame,coordinate,d.viewId)),viewId:d.viewId});
    if(options.constrain){let adjusted:Position|null;try{adjusted=options.constrain(result);}catch{cancel('constraint');return;}if(adjusted===null)return;if(!validPosition(adjusted)||!inside(adjusted)){cancel('constraint');return;}coordinate=Object.freeze([adjusted[0],adjusted[1]]);result=Object.freeze({...result,coordinate,pixel:Object.freeze(lonLatToPixel(d.frame,coordinate,d.viewId))});}
    if(axis==='longitude'&&coordinate[1]!==d.point.coordinate[1]||axis==='latitude'&&coordinate[0]!==d.point.coordinate[0]||!validPosition(coordinate)||!inside(coordinate))return;return result;
  }
  function preview(d:Drag,value:PointEditProposal){
    if(!ghost){ghost=document.createElementNS('http://www.w3.org/2000/svg','svg');ghost.setAttribute('data-point-edit-preview','');ghost.setAttribute('viewBox',`0 0 ${d.frame.width} ${d.frame.height}`);ghost.setAttribute('aria-hidden','true');ghost.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:1';root.querySelector('[data-map-stage]')!.append(ghost);}
    const shape=document.createElementNS('http://www.w3.org/2000/svg','path');shape.setAttribute('fill-rule','evenodd');shape.setAttribute('d',pointSymbolPath(d.point.symbol,d.point.radius,d.point.rotation));shape.setAttribute('transform',`translate(${value.pixel.x},${value.pixel.y})`);shape.setAttribute('fill',d.point.color);shape.setAttribute('fill-opacity','.65');shape.setAttribute('stroke','#0f172a');shape.setAttribute('stroke-width','2');ghost.replaceChildren(shape);options.onPreview?.(value);
  }
  listen(root,'pointerdown',event=>{
    const e=event as PointerEvent;if(map.getFrame().coordinateSpace!=='geographic'){cancel('frame-changed');return;}suppressUntil=0;if(drag){if(drag.id!==e.pointerId){cancel('multitouch');if(e.pointerType!=='touch'){e.preventDefault();e.stopImmediatePropagation();}}return;}
    if(e.pointerType==='touch'&&e.isPrimary===false)return;
    const target=e.target as Element;
    if(target.closest?.('[data-annotation-edit-handle]'))return;
    const annotation=target.closest?.('[data-annotation]');if(annotation&&mapInteractionRule(map.captureState().options.interaction,{kind:'annotation',layerId:annotation.getAttribute('data-annotation-layer')??undefined}).tracking)return;if(target!==root&&!target.closest?.('.nm-map-surface'))return;
    if(e.button!==undefined&&e.button!==0||e.pointerType==='touch'&&(options.touch===false||root.querySelector<HTMLElement>('.nm-map-surface')?.style.touchAction==='auto'))return;
    const frame=map.getFrame(),p=pixel(e,frame),interaction=map.captureState().options.interaction;const found=p?queryInteractionItems(frame,p.x,p.y,{tolerance,maxItems:1},interaction,'tracking'):undefined,item=found?.status==='ok'?found.value.items[0]:undefined;
    if(!item||!('point' in item))return;
    const {point}=item;if(point.count!==1||point.placement||layers&&!layers.has(point.layerId)||!mapInteractionRule(interaction,{kind:item.kind,layerId:point.layerId}).tracking)return;
    if(e.pointerType==='touch')pointEditTouchStarts.add(event);else e.stopImmediatePropagation();
    map.hideTooltip();drag={id:e.pointerId,point,frame,start:{x:e.clientX,y:e.clientY},viewId:point.viewId??'main',moved:false,proposal:undefined};
  });
  listen(window,'pointermove',event=>{
    const e=event as PointerEvent,d=drag;if(!d||d.id!==e.pointerId)return;if(e.pointerType!=='touch')e.stopImmediatePropagation();if(map.getFrame()!==d.frame){cancel('frame-changed');return;}
    if(!d.moved&&Math.hypot(e.clientX-d.start.x,e.clientY-d.start.y)<threshold)return;if(!d.moved){try{root.setPointerCapture?.(e.pointerId);}catch{}}d.moved=true;e.preventDefault();const value=proposal(d,e);if(!value||drag!==d)return;d.proposal=value;preview(d,value);
  });
  listen(window,'pointerup',event=>{
    const e=event as PointerEvent,d=drag;if(!d||d.id!==e.pointerId)return;if(e.pointerType!=='touch')e.stopImmediatePropagation();if(map.getFrame()!==d.frame){cancel('frame-changed');return;}
    if(d.moved){const value=proposal(d,e);if(drag!==d)return;d.proposal=value??d.proposal;suppressUntil=Date.now()+650;e.preventDefault();}drag=undefined;removeGhost();release(d);if(d.moved&&d.proposal)options.onCommit(d.proposal);
  });
  listen(window,'pointercancel',event=>{if((event as PointerEvent).pointerId===drag?.id){if((event as PointerEvent).pointerType!=='touch')event.stopImmediatePropagation();cancel();}});
  listen(window,'blur',event=>{if(event.target===window)cancel();});
  listen(window,'keydown',event=>{if(drag&&(event as KeyboardEvent).key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel();}});
  listen(root,'lostpointercapture',event=>{
    const id=(event as PointerEvent).pointerId;
    // Touch transfers implicit capture from the marker to the editing surface.
    if(event.target===root && id===drag?.id && !root.hasPointerCapture?.(id))cancel();
  });
  listen(root,'click',event=>{if(map.getFrame().coordinateSpace!=='geographic')return;if(Date.now()<suppressUntil){event.preventDefault();event.stopImmediatePropagation();}});
  function destroy(){if(destroyed)return;destroyed=true;try{cancel('destroyed');}finally{removeGhost();for(const remove of listeners)remove();removeEvents();unwatch();editors.delete(map);}}
  removeEvents=map.subscribe(event=>{if(destroyed)return;if(drag&&event.frame!==drag.frame)cancel('frame-changed');if(event.frame.coordinateSpace!=='geographic')suppressUntil=0;},{types:['render','data']});
  const unwatch=map.onDestroy(destroy),editor:MapPointEditor=Object.freeze({isDragging:()=>!!drag,cancel:()=>cancel(),destroy});editors.set(map,editor);return {status:'ok',value:editor};
}
