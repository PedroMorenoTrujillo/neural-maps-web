import {createHeatmapSampler,createHeatmapColorSampler,getMapView,mapInsetAt,pixelToLonLat,resolveMapAnchor} from '@neural-maps/core';
import type {PreparedHeatmapGrid,HeatmapSample,MapFrame,MapResult,ColorScale,Bounds} from '@neural-maps/core';
import {encodeScalarRaster,rasterizeScalarField,scalarFieldEdgeVisits,scalarFieldInsets,serializeScalarRaster} from './projected-scalar-raster.js';
import type {ScalarRasterFailure} from './projected-scalar-raster.js';
import {prepareHeatmapColorMask} from './heatmap-color-mask.js';
import type {HeatmapColorClassMask} from './heatmap-color-mask.js';
import {featherHeatmapEdges,heatmapBlurRadius,heatmapFeatherBudget,MAX_HEATMAP_EDGE_FEATHER,smoothHeatmapColors} from './heatmap-blur.js';

export interface HeatmapImageOptions {
  readonly viewId?:string;readonly method?:'bilinear'|'nearest';readonly colorScale?:ColorScale;
  /** Presentation-only mask using the original source palette, independently of image colors. */
  readonly colorClassMask?:HeatmapColorClassMask;
  readonly sourceIds?:readonly string[];
  /** Optional visual blur in logical view pixels, from zero through eight. */
  readonly blur?:number;
  /** Fade into unmeasured gaps from the measured side, in logical view pixels from zero through 36. */
  readonly edgeFeather?:number;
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
const fail:ScalarRasterFailure=(code,message)=>({status:'invalid',diagnostic:{code,message,path:'heatmapImage'}});

/** Pure numerical rasterization: no DOM, source geometry mutation, network image or automatic audio. */
export async function renderHeatmapImage(frame:MapFrame,grid:PreparedHeatmapGrid,options:HeatmapImageOptions={}):Promise<MapResult<ProjectedHeatmapImage>>{
  const owned=resolveMapAnchor(frame,{type:'pixel',x:0,y:0});if(owned.status==='invalid')return owned;
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Expected heatmap image options.');
  const viewId=options.viewId??'main',view=getMapView(frame,viewId);if(!view)return fail('UNKNOWN_INSET','Heatmap image view does not exist.');if(view.coordinateSpace==='planar')return fail('GEOGRAPHIC_HEATMAP_REQUIRED','Longitude/latitude heatmaps require a geographic view.');
  const resolution=options.resolution??1,maxPixels=options.maxPixels??1048576,maxBytes=options.maxBufferBytes??32*1024*1024,maxWork=options.maxWork??16777216,chunk=options.chunkRows??16,signal=options.signal,includeValues=options.includeValues??false,onProgress=options.onProgress;
  if(!Number.isFinite(resolution)||resolution<.125||resolution>4||!Number.isInteger(maxPixels)||maxPixels<1||maxPixels>4194304||!Number.isInteger(maxBytes)||maxBytes<4||maxBytes>128*1024*1024||!Number.isInteger(maxWork)||maxWork<1||maxWork>134217728||!Number.isInteger(chunk)||chunk<1||chunk>256||options.includeValues!==undefined&&typeof options.includeValues!=='boolean'||options.yieldControl!==undefined&&typeof options.yieldControl!=='function'||options.onProgress!==undefined&&typeof options.onProgress!=='function'||options.signal!==undefined&&typeof options.signal.aborted!=='boolean')return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Expected bounded resolution, pixel/byte/work/chunk budgets, callbacks and cancellation signal.');
  const blur=options.blur===undefined?0:options.blur;
  if(!Number.isFinite(blur)||blur<0||blur>8)return fail('INVALID_HEATMAP_IMAGE_OPTIONS','Blur must be from zero through eight logical view pixels.');
  const edgeFeather=options.edgeFeather??0;
  if(!Number.isFinite(edgeFeather)||edgeFeather<0||edgeFeather>MAX_HEATMAP_EDGE_FEATHER)return fail('INVALID_HEATMAP_IMAGE_OPTIONS',`Edge feather must be from zero through ${MAX_HEATMAP_EDGE_FEATHER} logical view pixels.`);
  const radius=heatmapBlurRadius(blur,resolution),feather=heatmapBlurRadius(edgeFeather,resolution),width=Math.max(1,Math.ceil(view.width*resolution)),height=Math.max(1,Math.ceil(view.height*resolution)),count=width*height,bufferBytes=count*(includeValues?12:4)+(options.sourceIds&&options.sourceIds.length<grid.cells.length?grid.cells.length:0);
  const featherBudget=feather?heatmapFeatherBudget(width,height):undefined;
  if(width>8192||height>8192||!Number.isSafeInteger(count)||count>maxPixels||bufferBytes+(radius?count*4:0)+(featherBudget?.bytes??0)>maxBytes)return fail('HEATMAP_IMAGE_BUDGET','Requested heatmap image exceeds its pixel or typed-buffer budget.');
  if(signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
  const edgeVisits=scalarFieldEdgeVisits(scalarFieldInsets(frame,viewId).insets,height);if(edgeVisits+count*(radius?7:1)+(featherBudget?.work??0)+(options.sourceIds?grid.cells.length+options.sourceIds.length:0)>maxWork)return fail('HEATMAP_WORK_BUDGET','Output pixels, smoothing, source ownership and scanline field-edge visits exceed the configured work budget.');
  const sampler=createHeatmapSampler(grid,{method:options.method,sourceIds:options.sourceIds});if(sampler.status==='invalid')return sampler;const palette=createHeatmapColorSampler(grid,options.colorScale);if(palette.status==='invalid')return palette;
  const maskProperty=Object.getOwnPropertyDescriptor(options,'colorClassMask');if('colorClassMask'in options&&(!maskProperty||!('value'in maskProperty)))return fail('INVALID_HEATMAP_COLOR_MASK','Color class masks must be own data properties.');
  const mask=prepareHeatmapColorMask(maskProperty?.value);if(mask.status==='invalid')return mask;const visibleValue=mask.value;
  const yieldControl=options.yieldControl??(()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  try{
    const result=await rasterizeScalarField(frame,view,viewId,{width,height,chunk,signal,includeValues,onProgress,yieldControl,visibleValue,valueAt:sampler.value.valueAt,writeColor:palette.value.write},fail,'HEATMAP');
    if(result.status==='invalid')return result;
    const {rgba,sampledCount}=result.value;
    if(radius&&sampledCount&&!(await smoothHeatmapColors(rgba,width,height,radius,chunk,signal,yieldControl)))return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
    if(feather&&sampledCount&&!(await featherHeatmapEdges(rgba,width,height,feather,chunk,signal,yieldControl)))return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
    if(signal?.aborted)return fail('HEATMAP_RENDER_CANCELLED','Heatmap rendering was cancelled.');
    return {status:'ok',value:Object.freeze({...result.value,schema:'neural-map-heatmap-image/1',kind:'derived-interpolation-image',source:grid,method:sampler.value.method,paletteDomain:palette.value.domain,paletteQuantization:palette.value.quantization,bufferBytes})};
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
  if(!image||image.schema!=='neural-map-heatmap-image/1')return fail('INVALID_HEATMAP_IMAGE','Expected a bounded heatmap image buffer.');
  const encoded=encodeScalarRaster(image,document,fail,'HEATMAP');
  return encoded.status==='invalid'?encoded:{status:'ok',value:Object.freeze({schema:'neural-map-heatmap-png/1',source:image,url:encoded.value})};
}

/** Safe SVG image element. Parent serializers choose the intended layer order and view clipping. */
export function serializeHeatmapImage(image:EncodedHeatmapImage,space:'root'|'view'='root'):MapResult<string>{
  if(!image||image.schema!=='neural-map-heatmap-png/1'||!image.source||image.source.schema!=='neural-map-heatmap-image/1')return fail('INVALID_HEATMAP_IMAGE','Expected an encoded local heatmap PNG.');
  return serializeScalarRaster(image.source,image.url,space,'HEATMAP',fail);
}
