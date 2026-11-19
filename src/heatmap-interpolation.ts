import {createHeatmapSampler,createHeatmapColorSampler,getMapView,mapInsetAt,pixelToLonLat,resolveMapAnchor} from '@neural-maps/core';
import type {PreparedHeatmapGrid,HeatmapSample,MapFrame,MapResult,ColorScale,Bounds,Position,MapInsetFrame} from '@neural-maps/core';
import {escapeXml} from './xml.js';
import {prepareHeatmapColorMask} from './heatmap-color-mask.js';
import type {HeatmapColorClassMask} from './heatmap-color-mask.js';
import {heatmapBlurRadius,smoothHeatmapColors} from './heatmap-blur.js';

export interface HeatmapImageOptions {
  readonly viewId?:string;readonly method?:'bilinear'|'nearest';readonly colorScale?:ColorScale;
  /** Presentation-only mask using the original source palette, independently of image colors. */
  readonly colorClassMask?:HeatmapColorClassMask;
  readonly sourceIds?:readonly string[];
  /** Optional visual blur in logical view pixels, from zero through eight. */
  readonly blur?:number;
  /** Output pixels per logical view pixel. No silent downsampling. */
  readonly resolution?:number;readonly maxPixels?:number;readonly maxBufferBytes?:number;readonly includeValues?:boolean;
  /** Estimated output pixels plus scanline field-edge visits; checked before allocating the output. */
  readonly maxWork?:number;
  readonly signal?:AbortSignal;readonly chunkRows?:number;readonly yieldControl?:()=>Promise<void>;
  readonly onProgress?:(progress:Readonly<{completedRows:number;totalRows:number}>)=>void;
}
export interface ProjectedHeatmapImage {
  readonly schema:'neural-map-heatmap-image/1';readonly kind:'derived-interpolation-image';readonly source:PreparedHeatmapGrid;
  readonly frame:MapFrame;readonly viewId:string;readonly width:number;readonly height:number;
  readonly logicalWidth:number;readonly logicalHeight:number;readonly placement:Bounds;
  readonly method:'bilinear'|'nearest';readonly paletteDomain:readonly[number,number]|undefined;readonly paletteQuantization:number;
  /** Fresh caller-owned buffers. Transparent pixels have no value, even if their values slot is zero. */
  readonly rgba:Uint8ClampedArray;readonly values:Float64Array|undefined;
  readonly bufferBytes:number;readonly sampledCount:number;readonly transparentCount:number;
}
export interface EncodedHeatmapImage {readonly schema:'neural-map-heatmap-png/1';readonly source:ProjectedHeatmapImage;readonly url:string;}
const fail=(code:string,message:string):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'heatmapImage'}});
type Interval=readonly[number,number];
interface Field {left:number;right:number;top:number;bottom:number;shape:MapInsetFrame['shape'];points:readonly Readonly<{x:number;y:number}>[];}
async function field(inset:MapInsetFrame,signal:AbortSignal|undefined,yieldControl:()=>Promise<void>):Promise<Field|undefined>{const b=inset.bounds,points:{x:number;y:number}[]=[];if(inset.shape==='polygon')for(let i=0;i<inset.field.length;i++){if(signal?.aborted)return;const p=inset.field[i]!;points.push({x:b.left+p.x*(b.right-b.left)/inset.frame.width,y:b.top+p.y*(b.bottom-b.top)/inset.frame.height});if((i+1)%256===0)await yieldControl();}return {...b,shape:inset.shape,points};}
/** Scanline masks avoid testing every pixel against every vertex of an inset field. */
function intersections(field:Field,y:number):Interval[]{
  if(y<field.top||y>field.bottom)return [];
  if(field.shape==='rectangle')return [[field.left,field.right]];
  if(field.shape==='ellipse'){const center=(field.left+field.right)/2,dy=(y-(field.top+field.bottom)/2)/((field.bottom-field.top)/2),radius=(field.right-field.left)/2*Math.sqrt(Math.max(0,1-dy*dy));return [[center-radius,center+radius]];}
  const xs:number[]=[];for(let i=0,j=field.points.length-1;i<field.points.length;j=i++){const a=field.points[j]!,b=field.points[i]!;if((a.y>y)!==(b.y>y))xs.push(a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y));}xs.sort((a,b)=>a-b);const intervals:Interval[]=[];for(let i=0;i+1<xs.length;i+=2)intervals.push([xs[i]!,xs[i+1]!]);return intervals;
}
function subtract(allowed:readonly Interval[],holes:readonly Interval[]):Interval[]{
  const sorted=holes.slice().sort((a,b)=>a[0]-b[0]),result:Interval[]=[];for(const [left,right]of allowed){let cursor=left;for(const [start,end]of sorted){if(end<cursor||start>right)continue;if(start>cursor)result.push([cursor,Math.min(start,right)]);cursor=Math.max(cursor,end);if(cursor>=right)break;}if(cursor<right)result.push([cursor,right]);}return result;
}

/** Pure numerical rasterization: no DOM, source geometry mutation, network image or automatic audio. */
export async function renderHeatmapImage(frame:MapFrame,grid:PreparedHeatmapGrid,options:HeatmapImageOptions={}):Promise<MapResult<ProjectedHeatmapImage>>{
  const owned=resolveMapAnchor(frame,{type:'pixel',x:0,y:0});if(owned.status==='invalid')return owned;
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Expected heatmap image options.');
  const viewId=options.viewId??'main',view=getMapView(frame,viewId);if(!view)return fail('UNKNOWN_INSET','Heatmap image view does not exist.');if(view.coordinateSpace==='planar')return fail('GEOGRAPHIC_HEATMAP_REQUIRED','Longitude/latitude heatmaps require a geographic view.');
  const resolution=options.resolution??1,maxPixels=options.maxPixels??1048576,maxBytes=options.maxBufferBytes??32*1024*1024,maxWork=options.maxWork??16777216,chunk=options.chunkRows??16,signal=options.signal,includeValues=options.includeValues??false,onProgress=options.onProgress;
  if(!Number.isFinite(resolution)||resolution<.125||resolution>4||!Number.isInteger(maxPixels)||maxPixels<1||maxPixels>4194304||!Number.isInteger(maxBytes)||maxBytes<4||maxBytes>128*1024*1024||!Number.isInteger(maxWork)||maxWork<1||maxWork>134217728||!Number.isInteger(chunk)||chunk<1||chunk>256||options.includeValues!==undefined&&typeof options.includeValues!=='boolean'||options.yieldControl!==undefined&&typeof options.yieldControl!=='function'||options.onProgress!==undefined&&typeof options.onProgress!=='function'||options.signal!==undefined&&typeof options.signal.aborted!=='boolean')return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Expected bounded resolution, pixel/byte/work/chunk budgets, callbacks and cancellation signal.');
  const blur=options.blur===undefined?0:options.blur;
  if(!Number.isFinite(blur)||blur<0||blur>8)return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Blur must be from zero through eight logical view pixels.');
  const radius=heatmapBlurRadius(blur,resolution),width=Math.max(1,Math.ceil(view.width*resolution)),height=Math.max(1,Math.ceil(view.height*resolution)),count=width*height,bufferBytes=count*(includeValues?12:4)+(options.sourceIds&&options.sourceIds.length<grid.cells.length?grid.cells.length:0);
  if(width>8192||height>8192||!Number.isSafeInteger(count)||count>maxPixels||bufferBytes+(radius?count*4:0)>maxBytes)return fail('HEATMAP_IMAGE_BUDGET','Requested heatmap image exceeds its pixel or typed-buffer budget.');
  if(signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
  const insetIndex=frame.insets.findIndex(inset=>inset.id===viewId),selected=insetIndex>=0?frame.insets[insetIndex]:undefined,insets=frame.insets.slice(Math.max(0,insetIndex)),edgeVisits=insets.reduce((sum,inset)=>sum+(inset.shape==='polygon'?inset.field.length:1),0)*(height+1);if(edgeVisits+count*(radius?7:1)+(options.sourceIds?grid.cells.length+options.sourceIds.length:0)>maxWork)return fail('HEATMAP_WORK_BUDGET','Output pixels, blur, source ownership and scanline field-edge visits exceed the configured work budget.');
  const sampler=createHeatmapSampler(grid,{method:options.method,sourceIds:options.sourceIds});if(sampler.status==='invalid')return sampler;const palette=createHeatmapColorSampler(grid,options.colorScale);if(palette.status==='invalid')return palette;
  const maskProperty=Object.getOwnPropertyDescriptor(options,'colorClassMask');if('colorClassMask'in options&&(!maskProperty||!('value'in maskProperty)))return fail('INVALID_HEATMAP_COLOR_MASK','Color class masks must be own data properties.');
  const mask=prepareHeatmapColorMask(maskProperty?.value);if(mask.status==='invalid')return mask;const visibleValue=mask.value;
  const yieldControl=options.yieldControl??(()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  try{
    const fields:Field[]=[];for(const inset of insets){const prepared=await field(inset,signal,yieldControl);if(!prepared||signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');fields.push(prepared);}const placement:Bounds=Object.freeze(selected?{...selected.bounds}:{left:0,top:0,right:frame.width,bottom:frame.height}),selectedField=selected?fields[0]:undefined,occluders=selected?fields.slice(1):fields;
    const rgba=new Uint8ClampedArray(count*4),values=includeValues?new Float64Array(count):undefined,projected:[number,number]=[0,0];let sampledCount=0;
    for(let row=0;row<height;row++){
      if(signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');const localY=(row+.5)*view.height/height,rootY=placement.top+(row+.5)*(placement.bottom-placement.top)/height,allowed=selectedField?intersections(selectedField,rootY):[[0,frame.width] as const],holes=occluders.flatMap(field=>intersections(field,rootY)),intervals=subtract(allowed,holes);let interval=0;
      projected[1]=(localY-view.transform.offsetY)/view.transform.scale;
      for(let column=0;column<width;column++){
        const rootX=placement.left+(column+.5)*(placement.right-placement.left)/width;while(interval<intervals.length&&rootX>intervals[interval]![1])interval++;if(interval>=intervals.length||rootX<intervals[interval]![0])continue;
        projected[0]=((column+.5)*view.width/width-view.transform.offsetX)/view.transform.scale;const coordinate=view.projectionModel.inverse(projected);if(!coordinate||!view.projectionModel.visible(coordinate))continue;
        const value=sampler.value.valueAt(coordinate);if(value===undefined||visibleValue&&!visibleValue(value))continue;const index=row*width+column,offset=index*4;if(!palette.value.write(value,rgba,offset))continue;if(values)values[index]=value;sampledCount++;
      }
      if((row+1)%chunk===0||row+1===height){onProgress?.(Object.freeze({completedRows:row+1,totalRows:height}));if(row+1<height)await yieldControl();}
    }
    if(radius&&sampledCount&&!(await smoothHeatmapColors(rgba,width,height,radius,chunk,signal,yieldControl)))return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
    if(signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
    return {status:'ok',value:Object.freeze({schema:'neural-map-heatmap-image/1',kind:'derived-interpolation-image',source:grid,frame,viewId,width,height,logicalWidth:view.width,logicalHeight:view.height,placement,method:sampler.value.method,paletteDomain:palette.value.domain,paletteQuantization:palette.value.quantization,rgba,values,bufferBytes,sampledCount,transparentCount:count-sampledCount})};
  }catch(error){return fail('HEATMAP_RENDER_FAILED',error instanceof Error?error.message:'Heatmap projection or rendering failed.');}
}

/** Derived-value inspection is separate from original-cell hitTestArea picking. Pixels are root-map coordinates. */
export function sampleHeatmapPixel(frame:MapFrame,grid:PreparedHeatmapGrid,x:number,y:number,options:Readonly<{viewId?:string;method?:'bilinear'|'nearest';sourceIds?:readonly string[]}>={}):MapResult<HeatmapSample|undefined>{
  const owned=resolveMapAnchor(frame,{type:'pixel',x:0,y:0});if(owned.status==='invalid')return owned;
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Expected heatmap sampling options.');
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>frame.width||y>frame.height)return {status:'ok',value:undefined};
  const selected=mapInsetAt(frame,x,y),viewId=options.viewId??selected?.id??'main',view=getMapView(frame,viewId);if(!view)return fail('UNKNOWN_INSET','Heatmap sample view does not exist.');if(view.coordinateSpace==='planar')return fail('GEOGRAPHIC_HEATMAP_REQUIRED','Longitude/latitude heatmaps require a geographic view.');
  if((selected?.id??'main')!==viewId)return {status:'ok',value:undefined};const sampler=createHeatmapSampler(grid,{method:options.method,sourceIds:options.sourceIds});if(sampler.status==='invalid')return sampler;
  try{const coordinate=pixelToLonLat(frame,x,y,viewId);return {status:'ok',value:coordinate&&view.projectionModel.visible(coordinate)?sampler.value.sample(coordinate):undefined};}catch(error){return fail('HEATMAP_SAMPLE_FAILED',error instanceof Error?error.message:'Heatmap pixel sampling failed.');}
}

/** Explicit browser boundary: Canvas encodes only this derived buffer and releases its temporary bitmap. */
export function encodeHeatmapImage(image:ProjectedHeatmapImage,document:Document):MapResult<EncodedHeatmapImage>{
  if(!image||image.schema!=='neural-map-heatmap-image/1'||!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>8192||image.height>8192||image.width*image.height>4194304||!(image.rgba instanceof Uint8ClampedArray)||image.rgba.length!==image.width*image.height*4)return fail('INVALID_HEATMAP_IMAGE','Expected a bounded heatmap image buffer.');
  let canvas:HTMLCanvasElement|undefined;try{canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');if(!context)throw Error('Canvas image encoding is unavailable.');const pixels=context.createImageData(image.width,image.height);pixels.data.set(image.rgba);context.putImageData(pixels,0,0);const url=canvas.toDataURL('image/png');if(!url.startsWith('data:image/png;base64,')||url.length>32000000)throw Error('Heatmap PNG encoding failed or exceeded the encoded-size budget.');return {status:'ok',value:Object.freeze({schema:'neural-map-heatmap-png/1',source:image,url})};}catch(error){return fail('HEATMAP_ENCODE_FAILED',error instanceof Error?error.message:'Heatmap encoding failed.');}finally{if(canvas){canvas.width=0;canvas.height=0;}}
}

/** Safe SVG image element. Parent serializers choose the intended layer order and view clipping. */
export function serializeHeatmapImage(image:EncodedHeatmapImage,space:'root'|'view'='root'):MapResult<string>{
  if(!image||image.schema!=='neural-map-heatmap-png/1'||!image.source||image.source.schema!=='neural-map-heatmap-image/1'||typeof image.url!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/u.test(image.url)||image.url.length>32000000||space!=='root'&&space!=='view')return fail('INVALID_HEATMAP_IMAGE','Expected an encoded local heatmap PNG.');
  const source=image.source,b=space==='root'?source.placement:{left:0,top:0,right:source.logicalWidth,bottom:source.logicalHeight};if(!b||typeof source.viewId!=='string'||![b.left,b.top,b.right,b.bottom].every(Number.isFinite)||b.right<=b.left||b.bottom<=b.top)return fail('INVALID_HEATMAP_PLACEMENT','Heatmap image placement must be finite and increasing.');
  return {status:'ok',value:`<image data-heatmap-interpolation="${escapeXml(source.viewId)}" x="${b.left}" y="${b.top}" width="${b.right-b.left}" height="${b.bottom-b.top}" href="${escapeXml(image.url)}" preserveAspectRatio="none" aria-label="Interpolated measurement image; original cells retained"/>`};
}
