import {createContourFieldColorSampler,createContourFieldSampler,getMapView,mapInsetAt,pixelToSourceCoordinate,resolveMapAnchor} from '@neural-maps/core';
import type {ColorScale,MapFrame,MapResult,PreparedContourField} from '@neural-maps/core';
import {encodeScalarRaster,rasterizeScalarField,scalarFieldEdgeVisits,scalarFieldInsets,serializeScalarRaster} from './projected-scalar-raster.js';
import type {ProjectedScalarRaster,ScalarFieldRasterOptions,ScalarRasterFailure} from './projected-scalar-raster.js';

export interface ContourFieldImageOptions extends ScalarFieldRasterOptions {
  readonly colorScale?:ColorScale;
}
export interface ProjectedContourFieldImage extends ProjectedScalarRaster {
  readonly schema:'neural-map-contour-image/1';
  readonly kind:'derived-contour-field';
  readonly source:PreparedContourField;
  readonly paletteDomain:readonly [number,number]|undefined;
  readonly bufferBytes:number;
}
export interface EncodedContourFieldImage {
  readonly schema:'neural-map-contour-png/1';
  readonly source:ProjectedContourFieldImage;
  readonly url:string;
}
const fail:ScalarRasterFailure=(code,message)=>({status:'invalid',diagnostic:{code,message,path:'contourFieldImage'}});
const integer=(value:number,min:number,max:number)=>Number.isInteger(value)&&value>=min&&value<=max;

/** Project a source-owned scalar field without changing its vector bands, line geometry or measurements. */
export async function renderContourFieldImage(frame:MapFrame,field:PreparedContourField,options:ContourFieldImageOptions={}):Promise<MapResult<ProjectedContourFieldImage>>{
  const owned=resolveMapAnchor(frame,{type:'pixel',x:0,y:0});
  if(owned.status==='invalid')return owned;
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_CONTOUR_IMAGE_OPTIONS','Expected contour field image options.');
  const sampler=createContourFieldSampler(field);if(sampler.status==='invalid')return sampler;
  const viewId=options.viewId??'main',view=getMapView(frame,viewId);
  if(!view)return fail('UNKNOWN_INSET','Contour image view does not exist.');
  if(view.coordinateSpace!==field.coordinateSpace)return fail('CONTOUR_FIELD_SPACE_MISMATCH','Contour field and target view must use the same coordinate space.');
  const resolution=options.resolution??1,maxPixels=options.maxPixels??1048576,maxBytes=options.maxBufferBytes??32*1024*1024,maxWork=options.maxWork??16777216;
  const chunk=options.chunkRows??16,signal=options.signal,includeValues=options.includeValues??false;
  if(!Number.isFinite(resolution)||resolution<.125||resolution>4||!integer(maxPixels,1,4194304)||!integer(maxBytes,4,128*1024*1024)||!integer(maxWork,1,134217728)||!integer(chunk,1,256)||options.includeValues!==undefined&&typeof options.includeValues!=='boolean'||options.yieldControl!==undefined&&typeof options.yieldControl!=='function'||options.onProgress!==undefined&&typeof options.onProgress!=='function'||signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'))
    return fail('INVALID_CONTOUR_IMAGE_OPTIONS','Expected bounded resolution, pixel, byte, work and chunk budgets, callbacks and cancellation signal.');
  if(signal?.aborted)return fail('CONTOUR_RENDER_CANCELLED','Contour field rendering was cancelled.');
  const width=Math.max(1,Math.ceil(view.width*resolution)),height=Math.max(1,Math.ceil(view.height*resolution)),count=width*height,bufferBytes=count*(includeValues?12:4);
  if(width>8192||height>8192||!Number.isSafeInteger(count)||count>maxPixels||bufferBytes>maxBytes)
    return fail('CONTOUR_IMAGE_BUDGET','Requested contour image exceeds its pixel or typed-buffer budget.');
  const edges=scalarFieldEdgeVisits(scalarFieldInsets(frame,viewId).insets,height);
  if(edges+count>maxWork)return fail('CONTOUR_WORK_BUDGET','Output pixels and scanline field-edge visits exceed the configured work budget.');
  const palette=createContourFieldColorSampler(field,options.colorScale);
  if(palette.status==='invalid')return palette;
  const image=await rasterizeScalarField(frame,view,viewId,{width,height,chunk,signal,includeValues,yieldControl:options.yieldControl,onProgress:options.onProgress,valueAt:sampler.value.valueAt,writeColor:palette.value.write},fail,'CONTOUR');
  if(image.status==='invalid')return image;
  return {status:'ok',value:Object.freeze({...image.value,schema:'neural-map-contour-image/1',kind:'derived-contour-field',source:field,paletteDomain:palette.value.domain,bufferBytes})};
}

/** Sample the derived scalar at a root-map pixel, respecting the foremost owning view. */
export function sampleContourFieldPixel(frame:MapFrame,field:PreparedContourField,x:number,y:number,viewId?:string):MapResult<number|undefined>{
  const owned=resolveMapAnchor(frame,{type:'pixel',x:0,y:0});
  if(owned.status==='invalid')return owned;
  const sampler=createContourFieldSampler(field);if(sampler.status==='invalid')return sampler;
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>frame.width||y>frame.height)return {status:'ok',value:undefined};
  const viewAt=mapInsetAt(frame,x,y)?.id??'main',id=viewId??viewAt,view=getMapView(frame,id);
  if(!view)return fail('UNKNOWN_INSET','Contour sample view does not exist.');
  if(view.coordinateSpace!==field.coordinateSpace)return fail('CONTOUR_FIELD_SPACE_MISMATCH','Contour field and target view must use the same coordinate space.');
  if(id!==viewAt)return {status:'ok',value:undefined};
  try{
    const coordinate=pixelToSourceCoordinate(frame,x,y,id);
    return {status:'ok',value:coordinate&&view.projectionModel.visible(coordinate)?sampler.value.valueAt(coordinate):undefined};
  }catch(error){return fail('CONTOUR_SAMPLE_FAILED',error instanceof Error?error.message:'Contour field sampling failed.');}
}

export function encodeContourFieldImage(image:ProjectedContourFieldImage,document:Document):MapResult<EncodedContourFieldImage>{
  if(!image||image.schema!=='neural-map-contour-image/1')return fail('INVALID_CONTOUR_IMAGE','Expected a bounded contour image buffer.');
  const encoded=encodeScalarRaster(image,document,fail,'CONTOUR');
  return encoded.status==='invalid'?encoded:{status:'ok',value:Object.freeze({schema:'neural-map-contour-png/1',source:image,url:encoded.value})};
}

export function serializeContourFieldImage(image:EncodedContourFieldImage,space:'root'|'view'='root'):MapResult<string>{
  if(!image||image.schema!=='neural-map-contour-png/1'||!image.source||image.source.schema!=='neural-map-contour-image/1')
    return fail('INVALID_CONTOUR_IMAGE','Expected a local encoded contour PNG.');
  return serializeScalarRaster(image.source,image.url,space,'CONTOUR',fail);
}
