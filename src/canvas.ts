import {isPointImageResources,resolvePointImage} from './point-image-resources.js';
import type {PointImageResources} from './point-image-types.js';
import {orderedPointLayers} from './point-layer-order.js';
import {visitPointLayer,pointSymbolContours,isPreparedPointImage} from '@neural-maps/core';
import type {MapFrame,PointSymbol,XY} from '@neural-maps/core';
import {createMapCanvasPatterns,getFrameMapPatterns,getFramePattern} from './patterns.js';
import type {MapCanvasPatterns,PreparedMapPatterns} from './patterns.js';
import {getFrameMapAppearance} from './appearance.js';
import {getItemPaintStyle,getMapItemPaintScene,itemPaintScope} from './item-appearance.js';
import type {MapItemPaintScene} from './item-appearance.js';
const owners=new WeakMap<HTMLCanvasElement,{readonly registry:PreparedMapPatterns;readonly context:CanvasRenderingContext2D;readonly patterns:MapCanvasPatterns}>();
/** Release both pattern tiles and the disposable point bitmap. */
export function releasePointCanvas(canvas:HTMLCanvasElement):void{owners.get(canvas)?.patterns.destroy();owners.delete(canvas);canvas.width=0;canvas.height=0;}
/** A disposable drawing surface; geographic planning and picking stay in Core. */
export function paintPointCanvas(canvas:HTMLCanvasElement,frame:MapFrame,pixelRatio:number,viewId='main',orderedLayerIds?:readonly string[],pointImages?:PointImageResources,scene:MapItemPaintScene=getMapItemPaintScene(frame)):boolean{
  const ordered=orderedPointLayers(frame,orderedLayerIds);if(ordered.status==='invalid')return false;
  let context:CanvasRenderingContext2D|null;
  try{context=canvas.getContext?.('2d')??null;}catch{return false;}if(!context)return false;
  const registry=getFrameMapPatterns(frame),previous=owners.get(canvas);let patternOwner:MapCanvasPatterns|undefined;
  if(previous&&(previous.registry!==registry||previous.context!==context||!registry.enabled)){previous.patterns.destroy();owners.delete(canvas);}
  let patternsPrepared=false;const ensurePatterns=()=>{if(patternsPrepared)return;patternsPrepared=true;if(registry.enabled){const saved=owners.get(canvas);if(saved)patternOwner=saved.patterns;else{const created=createMapCanvasPatterns(registry,context!, (width,height)=>{const tile=canvas.ownerDocument.createElement('canvas');tile.width=width;tile.height=height;return tile;});if(created.status==='invalid')throw created.diagnostic;patternOwner=created.value;owners.set(canvas,{registry,context:context!,patterns:patternOwner});}}};
  // Bound bitmap allocation independently of source-point counts and logical view size.
  const requested=Number.isFinite(pixelRatio)&&pixelRatio>0?pixelRatio:1;
  const ratio=Math.min(3,requested,8192/Math.max(frame.width,frame.height),Math.sqrt(16_777_216/(frame.width*frame.height)));
  canvas.width=Math.max(1,Math.floor(frame.width*ratio));canvas.height=Math.max(1,Math.floor(frame.height*ratio));
  context.setTransform(canvas.width/frame.width,0,0,canvas.height/frame.height,0,0);context.clearRect(0,0,frame.width,frame.height);
  const imageState=isPointImageResources(pointImages)?pointImages.getState():undefined,imageRevision=imageState?.revision;const imageCache=new Map<import('@neural-maps/core').PreparedPointImage,ReturnType<typeof resolvePointImage>>();const ctx=context,appearance=getFrameMapAppearance(frame);ctx.lineJoin='round';
  let lastSymbol:PointSymbol|undefined,lastRotation:number|undefined,contours:readonly (readonly XY[])[]=[];
  try{
    for(const layer of ordered.value){
      const pointStyles=itemPaintScope(frame,layer.type,layer.id),clusterStyles=layer.clustered?itemPaintScope(frame,'cluster',layer.id):undefined;
      visitPointLayer(layer,(x,y,radius,color,opacity,stroke,strokeWidth,count,symbol='circle',rotation=0,id,name,value,_colorValue,presentation)=>{
      if(radius<=0)return;
      const kind=count>1?'cluster':layer.type,style=getItemPaintStyle(count>1?clusterStyles:pointStyles,scene,kind,layer.id,id!,viewId,presentation?.className);
      const alpha=style?.opacity??1,scale=style?.radiusScale??1;
      if(alpha===0)return;
      radius*=scale;
      opacity=style?.fillOpacity??opacity;
      stroke=style?.stroke??stroke;
      strokeWidth=stroke==='none'?0:(style?.strokeWidth??strokeWidth)*scale;
      if(isPreparedPointImage(symbol)){
        let resource=imageCache.get(symbol);if(!resource){resource=resolvePointImage(pointImages,symbol);imageCache.set(symbol,resource);}const left=symbol.bounds.left*radius,top=symbol.bounds.top*radius,width=symbol.width*radius,height=symbol.height*radius;
        ctx.save();try{ctx.translate(x,y);if(rotation)ctx.rotate(rotation*Math.PI/180);ctx.globalAlpha=opacity*alpha;
          if(resource.status==='ok'){ctx.drawImage(resource.value.image,left,top,width,height);if(strokeWidth){ctx.globalAlpha=alpha;ctx.strokeStyle=stroke;ctx.lineWidth=strokeWidth;ctx.strokeRect(left,top,width,height);}}
          else if(stroke!=='none'){const state=imageState?.destroyed?'disposed':imageState?pointImages!.get(symbol)?.status:undefined;ctx.strokeStyle=style?.stroke??(state==='error'||state==='disposed'?'#b91c1c':'#64748b');ctx.lineWidth=style?.strokeWidth===undefined?Math.max(1,strokeWidth):strokeWidth;ctx.setLineDash([4,3]);if(ctx.lineWidth>0)ctx.strokeRect(left,top,width,height);}
        }finally{ctx.restore();}
      }else{let fill:string|CanvasPattern=style?.fill??color;
      if(style?.fill===undefined){ensurePatterns();if(patternOwner){const resolved=getFramePattern(frame,{kind,id:id!,name,value:value??null,layerId:layer.id,viewId});if(resolved.status==='invalid')throw resolved.diagnostic;if(resolved.value){const native=patternOwner.get(resolved.value.id,{x,y});if(native.status==='invalid')throw native.diagnostic;fill=native.value;}}}
      ctx.beginPath();if(symbol==='circle')ctx.arc(x,y,radius,0,Math.PI*2);else{if(symbol!==lastSymbol||rotation!==lastRotation){contours=pointSymbolContours(symbol,rotation);lastSymbol=symbol;lastRotation=rotation;}for(const vertices of contours){for(let i=0;i<vertices.length;i++){const p=vertices[i]!;if(i===0)ctx.moveTo(x+p.x*radius,y+p.y*radius);else ctx.lineTo(x+p.x*radius,y+p.y*radius);}ctx.closePath();}}if(fill!=='none'&&opacity>0){ctx.fillStyle=fill;ctx.globalAlpha=opacity*alpha;if(symbol==='circle')ctx.fill();else ctx.fill('evenodd');}
      if(strokeWidth){ctx.globalAlpha=alpha;ctx.strokeStyle=stroke;ctx.lineWidth=strokeWidth;ctx.stroke();}}
      const label=presentation?.clusterLabel,labelColor=style?.labelColor??(label===false?undefined:label?.color)??appearance.contrastText;if(count>1&&label!==false&&labelColor!=='none'){ctx.globalAlpha=alpha;ctx.font=(label?.fontSize??11)+'px '+appearance.fontFamily;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=labelColor;ctx.fillText(String(count),x+(label?.offset?.[0]??0),y+(label?.offset?.[1]??0));}
      });
    }
  }catch{releasePointCanvas(canvas);return false;}
  if((isPointImageResources(pointImages)?pointImages.getState().revision:undefined)!==imageRevision){releasePointCanvas(canvas);return false;}context.globalAlpha=1;return true;
}
