import {isPreparedPointImage,visitPointLayer} from '@neural-maps/core';
import type {MapFrame,MapResult,PlannedPoint,PreparedPointImage} from '@neural-maps/core';
import {getBubbleLegends} from './bubble-legends.js';
import {isPointImageResources,resolvePointImage} from './point-image-resources.js';
import type {PointImageResources,PointImageStatus} from './point-image-types.js';
import {PointImageError,imageInvalid} from './point-image-source.js';
import type {MapOptions} from './types.js';
import {baselineItemPaint} from './item-appearance-svg.js';

export type PointImageGlyphInput=Pick<PlannedPoint,'symbol'|'radius'|'rotation'|'opacity'|'stroke'|'strokeWidth'>;
export interface PointImageDefinition {readonly id:string;readonly href:string;}
export interface PointImageGlyph {
  readonly status:PointImageStatus|'missing';readonly definitionId:string|undefined;
  readonly left:number;readonly top:number;readonly width:number;readonly height:number;
  readonly rotation:number;readonly opacity:number;readonly stroke:string;readonly strokeWidth:number;
  readonly placeholderStroke:string;readonly title:string;
}
const escape=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]!));
function namespace(value:string):string {
  if(typeof value!=='string'||!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(value))throw new PointImageError('INVALID_POINT_IMAGE_NAMESPACE','Image definition namespaces require 1–128 XML-safe identifier characters.');
  return value;
}
const definitionId=(root:string,assetId:number)=>root+'-point-image-'+assetId;
function revision(resources:PointImageResources|undefined):number|undefined{return isPointImageResources(resources)?resources.getState().revision:undefined;}
function unchanged(resources:PointImageResources|undefined,before:number|undefined):void {
  if(revision(resources)!==before)throw new PointImageError('POINT_IMAGE_STORE_CHANGED','Image resources changed while preparing SVG image output.');
}
/** Collect actual drawable glyph resources without materializing PointLayerFrame.points. */
function visibleImages(frame:MapFrame,options:MapOptions):Set<PreparedPointImage> {
  const symbols=new Set<PreparedPointImage>();
  for(const view of [frame,...frame.insets.map(inset=>inset.frame)])for(const layer of view.pointLayers){if(layer.hasImageSymbols===false||layer.drawCount===0)continue;visitPointLayer(layer,(_x,_y,radius,_color,_opacity,_stroke,_strokeWidth,_count,symbol)=>{
    if(radius>0&&isPreparedPointImage(symbol))symbols.add(symbol);
  });}
  const legends=getBubbleLegends(frame,options);
  if(legends.status==='invalid')throw new PointImageError(legends.diagnostic.code,legends.diagnostic.message,legends.diagnostic.path);
  for(const panel of legends.value.panels)if(isPreparedPointImage(panel.description.symbol)&&panel.glyphs.some(glyph=>glyph.radius>0))symbols.add(panel.description.symbol);
  return symbols;
}
/** Export requires pixels for every visible image, including size-reference legends. */
export function pointImageExportReady(frame:MapFrame,resources:PointImageResources|undefined,options:MapOptions={}):MapResult<Readonly<{revision:number}>> {
  const before=revision(resources);
  try {
    for(const symbol of visibleImages(frame,options)){const result=resolvePointImage(resources,symbol);if(result.status==='invalid')return result;}
    return {status:'ok',value:Object.freeze({revision:before??0})};
  }catch(error){if(error instanceof PointImageError&&error.code==='POINT_IMAGE_STORE_CHANGED')throw error;return imageInvalid(error);}
  finally{unchanged(resources,before);}
}
/** One self-contained PNG definition per ready asset, shared by root/inset/legend glyphs. */
export function getPointImageDefinitions(frame:MapFrame,resources:PointImageResources|undefined,rootNamespace:string,options:MapOptions={}):readonly PointImageDefinition[] {
  const root=namespace(rootNamespace),before=revision(resources),definitions=new Map<number,PointImageDefinition>();
  try {
    for(const symbol of visibleImages(frame,options)){
      const result=resolvePointImage(resources,symbol);if(result.status==='invalid')continue;
      const asset=result.value;if(!definitions.has(asset.assetId))definitions.set(asset.assetId,Object.freeze({id:definitionId(root,asset.assetId),href:asset.pngDataUrl}));
    }
    return Object.freeze([...definitions.values()]);
  }finally{unchanged(resources,before);}
}
export function serializePointImageDefinitions(frame:MapFrame,resources:PointImageResources|undefined,rootNamespace:string,options:MapOptions={}):string {
  const definitions=getPointImageDefinitions(frame,resources,rootNamespace,options);return definitions.length?'<defs data-point-image-definitions="">'+definitions.map(definition=>'<image id="'+definition.id+'" href="'+escape(definition.href)+'" width="1" height="1" preserveAspectRatio="none"/>').join('')+'</defs>':'';
}
/** Primitive metadata for DOM/Angular hosts; coordinates are relative to the point anchor. */
export function getPointImageGlyph(point:PointImageGlyphInput,resources:PointImageResources|undefined,rootNamespace:string):PointImageGlyph|undefined {
  if(!isPreparedPointImage(point.symbol))return;
  if(!Number.isFinite(point.radius)||point.radius<0||!Number.isFinite(point.rotation)||!Number.isFinite(point.opacity)||point.opacity<0||point.opacity>1||!Number.isFinite(point.strokeWidth)||point.strokeWidth<0||typeof point.stroke!=='string')throw new PointImageError('INVALID_POINT_IMAGE_GLYPH','Image glyph dimensions and styles must contain finite planned values.');
  if(point.radius===0)return;
  const root=namespace(rootNamespace),symbol=point.symbol,result=resolvePointImage(resources,symbol);
  const left=symbol.bounds.left*point.radius,top=symbol.bounds.top*point.radius,width=symbol.width*point.radius,height=symbol.height*point.radius;
  if(![left,top,width,height].every(Number.isFinite))throw new PointImageError('INVALID_POINT_IMAGE_GLYPH','Image glyph bounds must remain finite.');
  const resource=result.status==='invalid'&&isPointImageResources(resources)?resources.get(symbol):undefined;
  const status:PointImageGlyph['status']=result.status==='ok'?'ready':resource?.status??(result.status==='invalid'&&result.diagnostic.code==='POINT_IMAGE_STORE_DISPOSED'?'disposed':'missing');
  const detail=result.status==='invalid'?result.diagnostic.message:'',title=(symbol.name??'Imagen')+(status==='ready'?'':' · '+detail);
  return Object.freeze({status,definitionId:result.status==='ok'?definitionId(root,result.value.assetId):undefined,left,top,width,height,rotation:point.rotation,opacity:point.opacity,stroke:point.stroke,strokeWidth:point.strokeWidth,placeholderStroke:status==='error'||status==='disposed'?'#b91c1c':'#64748b',title});
}
/** PNG color is intrinsic; point.color and fill patterns never recolor image pixels. */
export function serializePointImageGlyph(point:PointImageGlyphInput,resources:PointImageResources|undefined,rootNamespace:string,styled=false):string {
  const glyph=getPointImageGlyph(point,resources,rootNamespace);if(!glyph)return '';
  const box='x="'+glyph.left+'" y="'+glyph.top+'" width="'+glyph.width+'" height="'+glyph.height+'"',rotation=glyph.rotation?' transform="rotate('+glyph.rotation+')"':'',open='<g data-point-image-state="'+glyph.status+'"'+rotation+'>';
  if(glyph.status!=='ready')return open+'<title>'+escape(glyph.title)+'</title><rect '+box+' fill="none" stroke="'+glyph.placeholderStroke+'" stroke-width="'+Math.max(1,glyph.strokeWidth)+'" stroke-dasharray="4 3" opacity="'+glyph.opacity+'"'+(styled?' data-map-item-stroke="" data-map-item-image=""'+baselineItemPaint('none',glyph.placeholderStroke,Math.max(1,glyph.strokeWidth),glyph.opacity):'')+'/></g>';
  const pixels='<use href="#'+glyph.definitionId+'" transform="translate('+glyph.left+' '+glyph.top+') scale('+glyph.width+' '+glyph.height+')" opacity="'+glyph.opacity+'"'+(styled?' data-map-item-image=""'+baselineItemPaint('none','none',0,glyph.opacity):'')+'/>',border=styled||glyph.strokeWidth>0?'<rect '+box+' fill="none" stroke="'+escape(glyph.stroke)+'" stroke-width="'+glyph.strokeWidth+'" stroke-linejoin="round"'+(styled?' data-map-item-stroke=""'+baselineItemPaint('none',glyph.stroke,glyph.strokeWidth):'')+'/>':'';
  return open+pixels+border+'</g>';
}
