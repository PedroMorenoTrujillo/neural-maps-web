import {mapInsetAt,mapViewPixel} from '@neural-maps/core';
import type {MapFrame,MapResult,XY} from '@neural-maps/core';
import {getMapAnnotations,prepareAnnotationLayer,replaceAnnotationInLayer} from './annotations.js';
import type {MapAnnotation,MapController,PlannedAnnotation,PreparedAnnotation,PreparedAnnotationLayer} from './types.js';

export interface AnnotationEditReference {readonly layerId:string;readonly id:string;}
export type AnnotationEditTarget=Readonly<{kind:'annotation'}|{kind:'anchor';index:number}>;
export interface AnnotationEditProposal extends AnnotationEditReference {
  readonly target:AnnotationEditTarget;
  readonly viewId:string;
  /** Movement in logical root-map pixels, after clamping. */
  readonly delta:XY;
  readonly original:PreparedAnnotation;
  readonly annotation:PreparedAnnotation;
}

interface Edit {readonly map:MapController;readonly data:ReturnType<MapController['getData']>;readonly before:PreparedAnnotationLayer;readonly after:PreparedAnnotationLayer;}
const proposals=new WeakMap<AnnotationEditProposal,Edit>();
export const annotationEditError=(message:string,code='INVALID_ANNOTATION_EDIT'):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'annotationEditor'}});

export function annotationHandlePosition(frame:MapFrame,item:PlannedAnnotation,target:AnnotationEditTarget):XY|undefined{
  const inset=frame.insets.find(view=>view.id===item.viewId);
  const scale=inset?(inset.bounds.right-inset.bounds.left)/inset.frame.width:1;
  if(target.kind==='anchor'){
    if(!Number.isInteger(target.index)||target.index<0)return;
    const anchor=item.anchors[target.index];
    return anchor?{x:anchor.x+item.source.offset.x*scale,y:anchor.y+item.source.offset.y*scale}:undefined;
  }
  const {rectangle,ellipse,bounds}=item;
  const position=rectangle?{x:rectangle.x+rectangle.width/2,y:rectangle.y+rectangle.height/2}:
    ellipse?{x:ellipse.cx,y:ellipse.cy}:{x:(bounds.left+bounds.right)/2,y:(bounds.top+bounds.bottom)/2};
  return mapViewPixel(frame,item.viewId,position);
}

export function proposeAnnotationEdit(map:MapController,item:PlannedAnnotation,target:AnnotationEditTarget,requested:XY):MapResult<{proposal:AnnotationEditProposal;preview:PlannedAnnotation}>{
  const frame=map.getFrame(),layer=map.captureState().options.annotationLayers?.find(layer=>layer.id===item.layerId);
  if(!layer||!layer.annotations.includes(item.source)||!requested||!Number.isFinite(requested.x)||!Number.isFinite(requested.y))
    return annotationEditError('Expected a current annotation and a finite movement.');
  const point=annotationHandlePosition(frame,item,target);
  if(!point)return annotationEditError('The requested annotation control is missing.');
  const inset=frame.insets.find(view=>view.id===item.viewId),bounds=inset?.bounds??{left:0,top:0,right:frame.width,bottom:frame.height};
  const scale=inset?(bounds.right-bounds.left)/inset.frame.width:1;
  const x=Math.max(bounds.left,Math.min(bounds.right,point.x+requested.x)),y=Math.max(bounds.top,Math.min(bounds.bottom,point.y+requested.y));
  if((mapInsetAt(frame,x,y)?.id??'main')!==item.viewId)
    return annotationEditError('Keep the annotation control within its current map view.','ANNOTATION_EDIT_OUTSIDE_VIEW');
  const delta=Object.freeze({x:x-point.x,y:y-point.y});
  if(delta.x===0&&delta.y===0)return annotationEditError('The annotation control has not moved.','ANNOTATION_EDIT_NO_MOVEMENT');
  const original=item.source;
  const offset=target.kind==='annotation'?{x:original.offset.x+delta.x/scale,y:original.offset.y+delta.y/scale}:original.offset;
  const anchors=target.kind==='anchor'?original.anchors.map((anchor,index)=>index===target.index?{
    ...anchor,offset:{x:(anchor.offset?.x??0)+delta.x,y:(anchor.offset?.y??0)+delta.y},
  }:anchor):original.anchors;
  const row={...original,offset,anchors,anchor:anchors[0]} as MapAnnotation;
  const prepared=prepareAnnotationLayer([row],{id:layer.id,name:layer.name,enabled:layer.enabled});
  if(prepared.status==='invalid')return prepared;
  const scene=getMapAnnotations(frame,{annotationLayers:[prepared.value]});
  if(scene.status==='invalid')return scene;
  const preview=scene.value.items[0];
  if(!preview||preview.viewId!==item.viewId)return annotationEditError('The edited annotation is outside its current map view.','ANNOTATION_EDIT_OUTSIDE_VIEW');
  const proposal:AnnotationEditProposal=Object.freeze({
    layerId:item.layerId,id:item.id,viewId:item.viewId,target:Object.freeze({...target}),delta,original,annotation:prepared.value.annotations[0]!,
  });
  proposals.set(proposal,{map,data:map.getData(),before:layer,after:prepared.value});
  return {status:'ok',value:{proposal,preview}};
}

/** Apply or reverse a proposal against the same map and the expected annotation revision. */
export function applyAnnotationEdit(map:MapController,proposal:AnnotationEditProposal,direction:'apply'|'undo'='apply'):MapResult<MapFrame>{
  const edit=proposals.get(proposal);
  if(!edit||edit.map!==map||map.isDestroyed()||edit.data!==map.getData()||(direction!=='apply'&&direction!=='undo'))
    return annotationEditError('This edit belongs to a different or unavailable map.','STALE_ANNOTATION_EDIT');
  const layers=map.captureState().options.annotationLayers??[],layer=layers.find(layer=>layer.id===proposal.layerId);
  const undo=direction==='undo',expected=undo?proposal.annotation:proposal.original;
  if(!layer?.annotations.includes(expected))
    return annotationEditError('The annotation has changed since this edit was proposed.','STALE_ANNOTATION_EDIT');
  const result=replaceAnnotationInLayer(layer,expected,undo?edit.before:edit.after);
  if(result.status==='invalid')return result;
  return map.updateOptions({annotationLayers:layers.map(entry=>entry===layer?result.value:entry)});
}
