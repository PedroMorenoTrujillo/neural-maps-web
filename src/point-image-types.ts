import type {MapDiagnostic,MapResult,PreparedPointImage} from '@neural-maps/core';
import type {PointPngInfo} from './point-image-png.js';
export type PointImageSource=Readonly<{url:string;bytes?:never}>|Readonly<{bytes:Uint8Array;url?:never}>;
export interface PointImageBinding {readonly symbol:PreparedPointImage;readonly source:PointImageSource;}
export type PointImageStatus='idle'|'loading'|'ready'|'error'|'disposed';
export interface PointImageResourceState {readonly symbol:PreparedPointImage;readonly status:PointImageStatus;readonly width:number|undefined;readonly height:number|undefined;readonly diagnostic:MapDiagnostic|undefined;}
export interface PointImageResourcesState {
 readonly status:PointImageStatus;readonly destroyed:boolean;readonly revision:number;readonly loading:boolean;
 readonly resourceCount:number;readonly assetCount:number;readonly readyCount:number;
 readonly encodedBytes:number;readonly decodedPixels:number;readonly knownBufferBytes:number;readonly reservedBufferBytes:number;
 readonly resources:readonly PointImageResourceState[];
}
export interface PointImageDecodeContext {readonly bytes:Uint8Array;readonly info:PointPngInfo;readonly signal:AbortSignal;readonly document:Document|undefined;}
/** A host decoder owns its native image handle; dispose must be idempotent and release it. */
export interface DecodedPointImage {readonly image:CanvasImageSource;readonly dispose:()=>void;}
export type PointImageDecoder=(context:PointImageDecodeContext)=>Promise<DecodedPointImage>;
export interface PointImageResourcesOptions {
 readonly sources?:readonly PointImageBinding[];readonly baseURL?:string;readonly document?:Document;
 readonly fetch?:typeof fetch;readonly decode?:PointImageDecoder;
 readonly maxResources?:number;readonly maxEncodedBytes?:number;readonly maxTotalEncodedBytes?:number;
 readonly maxDimension?:number;readonly maxPixels?:number;readonly maxTotalPixels?:number;
 readonly maxKnownBufferBytes?:number;readonly concurrency?:number;readonly timeoutMs?:number;
 readonly onState?:(state:PointImageResourcesState)=>void;readonly onError?:(diagnostic:MapDiagnostic)=>void;
}
export interface PointImageLoadOptions {readonly reload?:boolean;}
/** Live platform resource store. Snapshots retain its identity, not historical pixel buffers. */
export interface PointImageResources {
 readonly schema:'neural-map-point-images/1';
 setSources(sources:readonly PointImageBinding[]):MapResult<PointImageResourcesState>;
 load(options?:PointImageLoadOptions):Promise<MapResult<PointImageResourcesState>>;
 whenReady():Promise<MapResult<PointImageResourcesState>>;
 get(symbol:PreparedPointImage):PointImageResourceState|undefined;
 getState():PointImageResourcesState;
 subscribe(listener:(state:PointImageResourcesState)=>void):()=>void;
 cancel():void;destroy():void;
}
/** Internal shared decoded asset; serializers embed pngDataUrl once per asset ID. */
export interface ResolvedPointImage {readonly assetId:number;readonly revision:number;readonly width:number;readonly height:number;readonly image:CanvasImageSource;readonly pngDataUrl:string;}
