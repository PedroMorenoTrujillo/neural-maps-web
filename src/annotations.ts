import {prepareMapAnchor,resolveMapAnchor,estimateLabelWidth} from '@neural-maps/core';
import type {MapAnchor,MapFrame,MapResult,ResolvedMapAnchor,XY,Bounds} from '@neural-maps/core';
import type {MapAnnotation,PreparedAnnotation,PreparedAnnotationLayer,AnnotationLayerOptions,MapOptions,MapAnnotationScene,PlannedAnnotation} from './types.js';
const owned=new WeakSet<PreparedAnnotationLayer>(),invalid=(message:string,path='annotationLayers'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_ANNOTATION',message,path}});
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const hex=(value:unknown)=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
function number(value:unknown,fallback:number,min:number,max:number):number{const n=value===undefined?fallback:value;if(!finite(n)||n<min||n>max)throw Error('Annotation dimensions are outside their supported range.');return n;}
function text(value:unknown,fallback:string,max=1024):string{if(value===undefined)return fallback;if(typeof value!=='string'||value.length>max)throw Error('Invalid annotation text.');return value;}
function color(value:unknown,fallback:string,none=false):string{if(value===undefined)return fallback;if(!hex(value)&&!(none&&value==='none'))throw Error('Annotation colors require six-digit HEX or an allowed none fill.');return value as string;}
/** Owned annotations are overlays, never administrative map features. */
export function prepareAnnotationLayer(input:readonly MapAnnotation[],options:AnnotationLayerOptions={id:'annotations'}):MapResult<PreparedAnnotationLayer>{
  try{
    if(!options||!Array.isArray(input))return invalid('Expected annotation data and layer options.');const id=text(options.id,'',256);if(!id)return invalid('Annotation layers require a nonempty ID.');if(options.enabled!==undefined&&typeof options.enabled!=='boolean')return invalid('enabled must be boolean.');const max=number(options.maxAnnotations,1000,1,10000);if(!Number.isInteger(max)||input.length>max)return invalid('Annotation count exceeds the configured budget.');
    const ids=new Set<string>(),annotations:PreparedAnnotation[]=[];let anchorsCount=0;
    for(const [index,raw] of input.entries()){
      if(!raw||typeof raw!=='object')return invalid('Invalid annotation record.');const row=raw as MapAnnotation,id=text(row.id,'',256);if(!id||ids.has(id))return invalid('Annotation IDs must be nonempty and unique.',`annotations[${index}].id`);ids.add(id);if(!['label','circle','rectangle','polyline','polygon'].includes(row.kind))return invalid('Unsupported annotation kind.');
      const many=row.kind==='polyline'||row.kind==='polygon',values=many?row.anchors:[row.anchor];if(!Array.isArray(values)||values.length<(row.kind==='polygon'?3:many?2:1)||values.length>1000||!many&&values.length!==1)return invalid('Invalid annotation anchor count.');anchorsCount+=values.length;if(anchorsCount>20000)return invalid('Annotation layer exceeds its anchor budget.');
      const anchors:MapAnchor[]=[];for(const anchor of values){const prepared=prepareMapAnchor(anchor);if(prepared.status==='invalid')return prepared;anchors.push(prepared.value);}const screen=anchors.filter(anchor=>anchor.type==='pixel').length;if(screen&&screen!==anchors.length)return invalid('A shape must use either screen anchors or map anchors.');
      if(row.interactive!==undefined&&typeof row.interactive!=='boolean')return invalid('interactive must be boolean.');const offset=row.offset??{x:row.kind==='label'?12:0,y:row.kind==='label'?-12:0};if(!offset||!finite(offset.x)||!finite(offset.y)||Math.abs(offset.x)>10000||Math.abs(offset.y)>10000)return invalid('Invalid annotation offset.');
      const style=row.style??{};if(typeof style!=='object'||Array.isArray(style))return invalid('Expected annotation styles.');const dash=style.dash??[];if(!Array.isArray(dash)||dash.length>32||dash.some((n:unknown)=>!finite(n)||n<0||n>1000))return invalid('Invalid annotation dash pattern.');
      const label=row.kind==='label',content=label?text(row.text,'',2048):'';if(label&&(typeof row.text!=='string'||content.split(/\r\n|\n|\r/).length>32))return invalid('Labels require text with at most 32 lines.');
      const align=label?row.align??'left':'left',verticalAlign=label?row.verticalAlign??'bottom':'middle';if(!['left','center','right'].includes(align)||!['top','middle','bottom'].includes(verticalAlign))return invalid('Invalid annotation alignment.');if(label&&row.connector!==undefined&&typeof row.connector!=='boolean')return invalid('connector must be boolean.');
      annotations.push(Object.freeze({id,name:text(row.name,label?content:id),kind:row.kind,anchors:Object.freeze(anchors),space:screen?'screen':'map',offset:Object.freeze({x:offset.x,y:offset.y}),interactive:row.interactive!==false,
        style:Object.freeze({fill:color(style.fill,label?'#ffffff':'none',true),stroke:color(style.stroke,'#0d74d6',true),strokeWidth:number(style.strokeWidth,1.5,0,32),opacity:number(style.opacity,1,0,1),dash:Object.freeze([...dash])}),
        text:content,color:color(label?row.color:undefined,'#1b365e'),fontSize:number(label?row.fontSize:undefined,12,1,128),fontFamily:label?text(row.fontFamily,'Inter,system-ui,sans-serif',256):'Inter,system-ui,sans-serif',padding:number(label?row.padding:undefined,6,0,100),
        radius:number(row.kind==='circle'?row.radius:row.kind==='rectangle'||label?row.radius:undefined,row.kind==='circle'?8:4,row.kind==='circle'?Number.MIN_VALUE:0,4096),width:number(row.kind==='rectangle'?row.width:undefined,0,row.kind==='rectangle'?Number.MIN_VALUE:0,8192),height:number(row.kind==='rectangle'?row.height:undefined,0,row.kind==='rectangle'?Number.MIN_VALUE:0,8192),align,verticalAlign,connector:label&&row.connector!==false}));
    }
    const layer:PreparedAnnotationLayer=Object.freeze({schema:'neural-map-annotations/1',id,name:text(options.name,id),enabled:options.enabled!==false,annotations:Object.freeze(annotations)});owned.add(layer);return {status:'ok',value:layer};
  }catch(error){return invalid(error instanceof Error?error.message:'Annotation preparation failed.');}
}
const cache=new WeakMap<MapFrame,{layers:readonly PreparedAnnotationLayer[];scene:MapAnnotationScene}[]>();
/** Replace one owned annotation without revalidating or copying the others. */
export function replaceAnnotationInLayer(layer:PreparedAnnotationLayer,original:PreparedAnnotation,replacement:PreparedAnnotationLayer):MapResult<PreparedAnnotationLayer>{
  if(!owned.has(layer)||!owned.has(replacement))return invalid('Expected prepared annotation layers.');
  const index=layer.annotations.indexOf(original),next=replacement.annotations.find(annotation=>annotation.id===original.id);
  if(index<0||!next)return invalid('The annotation is no longer in the expected state.');
  const annotations=layer.annotations.slice();
  annotations[index]=next;
  const result=Object.freeze({...layer,annotations:Object.freeze(annotations)});
  owned.add(result);
  return {status:'ok',value:result};
}
/** Geometry remains in each view's logical pixel space, with root-space anchors retained for callbacks. */
export function getMapAnnotations(frame:MapFrame,options:MapOptions={}):MapResult<MapAnnotationScene>{
  const input=options.annotationLayers??[];if(!Array.isArray(input)||input.length>32)return invalid('At most 32 annotation layers are supported.');const layers:readonly PreparedAnnotationLayer[]=input;const entries=cache.get(frame)??[],prior=entries.find(entry=>entry.layers.length===layers.length&&entry.layers.every((layer,i)=>layer===layers[i]));if(prior)return {status:'ok',value:prior.scene};
  const ids=new Set<string>(),items:PlannedAnnotation[]=[],unresolved:Array<{layerId:string;id:string;reason:'anchor-unavailable'|'mixed-views'}>=[];let totalCount=0,hiddenCount=0;
  for(const layer of layers){
    if(!owned.has(layer)||ids.has(layer.id))return invalid('Expected owned annotation layers with unique IDs.');ids.add(layer.id);totalCount+=layer.annotations.length;if(totalCount>20000)return invalid('Map annotation count exceeds 20000.');if(!layer.enabled){hiddenCount+=layer.annotations.length;continue;}
    for(const source of layer.annotations){
      const anchors:ResolvedMapAnchor[]=[];for(const anchor of source.anchors){const result=resolveMapAnchor(frame,anchor);if(result.status==='invalid')return result;if(result.value)anchors.push(result.value);}
      if(anchors.length!==source.anchors.length){unresolved.push({layerId:layer.id,id:source.id,reason:'anchor-unavailable'});continue;}const viewId=anchors[0]!.viewId;if(anchors.some(anchor=>anchor.viewId!==viewId)){unresolved.push({layerId:layer.id,id:source.id,reason:'mixed-views'});continue;}
      const inset=frame.insets.find(view=>view.id===viewId),scale=inset?(inset.bounds.right-inset.bounds.left)/inset.frame.width:1,points:XY[]=anchors.map(anchor=>({x:(anchor.x-(inset?.bounds.left??0))/scale+source.offset.x,y:(anchor.y-(inset?.bounds.top??0))/scale+source.offset.y})),anchor=points[0]!;
      let path='',rectangle:PlannedAnnotation['rectangle'],ellipse:PlannedAnnotation['ellipse'];const texts:Array<{x:number;y:number;text:string}>=[];let bounds:Bounds;
      if(source.kind==='label'){
        const lines=source.text.split(/\r\n|\n|\r/),lineHeight=source.fontSize*1.25,width=Math.max(1,...lines.map(line=>estimateLabelWidth(line,source.fontSize)))+2*source.padding,height=lines.length*lineHeight+2*source.padding,x=anchor.x-(source.align==='center'?width/2:source.align==='right'?width:0),y=anchor.y-(source.verticalAlign==='middle'?height/2:source.verticalAlign==='bottom'?height:0);rectangle=Object.freeze({x,y,width,height,radius:source.radius});
        lines.forEach((line,i)=>texts.push(Object.freeze({x:x+source.padding,y:y+source.padding+source.fontSize+i*lineHeight,text:line})));const origin={x:anchor.x-source.offset.x,y:anchor.y-source.offset.y};if(source.connector)path=`M${origin.x},${origin.y}L${Math.max(x,Math.min(x+width,origin.x))},${Math.max(y,Math.min(y+height,origin.y))}`;bounds=Object.freeze({left:Math.min(x,origin.x),top:Math.min(y,origin.y),right:Math.max(x+width,origin.x),bottom:Math.max(y+height,origin.y)});
      }else if(source.kind==='circle'){ellipse=Object.freeze({cx:anchor.x,cy:anchor.y,rx:source.radius,ry:source.radius});bounds=Object.freeze({left:anchor.x-source.radius,top:anchor.y-source.radius,right:anchor.x+source.radius,bottom:anchor.y+source.radius});}
      else if(source.kind==='rectangle'){rectangle=Object.freeze({x:anchor.x,y:anchor.y,width:source.width,height:source.height,radius:source.radius});bounds=Object.freeze({left:anchor.x,top:anchor.y,right:anchor.x+source.width,bottom:anchor.y+source.height});}
      else{path=points.map((point,i)=>(i?'L':'M')+point.x+','+point.y).join('')+(source.kind==='polygon'?'Z':'');bounds=Object.freeze({left:Math.min(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),right:Math.max(...points.map(p=>p.x)),bottom:Math.max(...points.map(p=>p.y))});}
      items.push(Object.freeze({layerId:layer.id,id:source.id,name:source.name,viewId,space:source.space,source,anchors:Object.freeze(anchors),bounds,path,rectangle,ellipse,texts:Object.freeze(texts)}));
    }
  }
  const scene:MapAnnotationScene=Object.freeze({items:Object.freeze(items),totalCount,hiddenCount,unresolved:Object.freeze(unresolved.map(entry=>Object.freeze(entry)))});entries.push({layers:Object.freeze([...layers]),scene});if(entries.length>4)entries.shift();cache.set(frame,entries);return {status:'ok',value:scene};
}
/** Bounded text import for the normalized annotation export; geometry remains separate. */
export function readAnnotationsJson(input:string,options:Readonly<{maxCharacters?:number}>={}):MapResult<readonly PreparedAnnotationLayer[]>{
  const limit=options.maxCharacters??2_000_000;if(typeof input!=='string'||!Number.isInteger(limit)||limit<1||limit>32_000_000||input.length>limit)return invalid('Annotation JSON exceeds its character budget.');
  try{
    const root=JSON.parse(input) as {schema?:unknown;layers?:unknown};if(!root||root.schema!=='neural-map-annotations-export/1'||!Array.isArray(root.layers)||root.layers.length>32)return invalid('Expected a Neural annotation export.');
    const layers:PreparedAnnotationLayer[]=[],ids=new Set<string>();let count=0;
    for(const value of root.layers){if(!value||typeof value!=='object'||!Array.isArray(value.annotations))return invalid('Invalid annotation layer record.');count+=value.annotations.length;if(count>20000)return invalid('Imported annotation count exceeds 20000.');
      const rows=value.annotations.map((row:PreparedAnnotation)=>{if(!row||!Array.isArray(row.anchors))throw Error('Invalid normalized annotation.');return row.kind==='polyline'||row.kind==='polygon'?row:{...row,anchor:row.anchors[0]};});
      const next=prepareAnnotationLayer(rows,{id:value.id,name:value.name,enabled:value.enabled,maxAnnotations:10000});if(next.status==='invalid')return next;if(ids.has(next.value.id))return invalid('Duplicate annotation layer ID.');ids.add(next.value.id);layers.push(next.value);
    }
    return {status:'ok',value:Object.freeze(layers)};
  }catch(error){return invalid(error instanceof Error?error.message:'Invalid annotation JSON.');}
}
