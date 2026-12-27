import {prepareMap} from '@neural-maps/core';
import type {MapResult,PreparedMap,PrepareMapOptions} from '@neural-maps/core';
import {cancelSourceBytes,readSourceBytes,SourceByteLimitError,withSourceAbort} from './source-bytes.js';

export type MapSourceInput=Readonly<
  {kind:'data';data:unknown}|{kind:'url';url:string|URL}|{kind:'file';file:Blob}
>;
export type MapSourceDocumentInput=Exclude<MapSourceInput,{kind:'data'}>;
export interface LoadedMapSourceDocument {
  readonly map:PreparedMap;
  readonly originalText:string;
  /** Exact input bytes. This buffer is owned by the caller and is independent of the map. */
  readonly bytes:Uint8Array<ArrayBuffer>;
}

export interface MapSourceProgress {
  readonly loadedBytes:number;
  /** Size of the decoded response when available, or the local file size. */
  readonly totalBytes:number|undefined;
}

export interface MapSourceLoadOptions extends PrepareMapOptions {
  /** Maximum decoded response/file size. Defaults to 16 MiB. */
  readonly maxBytes?:number;
  readonly format?:'geojson'|'topojson';
  readonly baseURL?:string;
  readonly signal?:AbortSignal;
  readonly fetch?:typeof fetch;
  readonly onProgress?:(progress:MapSourceProgress)=>void;
}

const invalid=(code:string,message:string,path='source'):Extract<MapResult<never>,{status:'invalid'}>=>
  Object.freeze({status:'invalid',diagnostic:Object.freeze({code,message,path})});
const cancelled=()=>invalid('MAP_SOURCE_CANCELLED','Map source acquisition was cancelled.');
const limited=()=>invalid('MAP_SOURCE_SIZE_LIMIT','The map source exceeds the byte budget.','maxBytes');

function httpURL(value:string|URL,base?:string):URL|undefined{
  try{
    const url=new URL(value,base);
    if((url.protocol==='https:'||url.protocol==='http:')&&!url.username&&!url.password)return url;
  }catch{/* Report invalid URLs without exposing their contents. */}
}

function declaredSize(headers:Headers):number|undefined{
  const size=headers.get('content-length');
  if(size===null)return;
  return /^\d+$/.test(size)?Number(size):NaN;
}

/** Prepare the application's geography without changing the map or starting implicit requests. */
export function loadMapSource(input:MapSourceInput,options:MapSourceLoadOptions):Promise<MapResult<PreparedMap>>{
  return acquireMapSource(input,options,false);
}

/** Prepare geography and retain its original UTF-8 document for export or provenance. */
export function loadMapSourceDocument(
  input:MapSourceDocumentInput,options:MapSourceLoadOptions,
):Promise<MapResult<LoadedMapSourceDocument>>{
  return acquireMapSource(input,options,true);
}

function acquireMapSource(input:MapSourceInput,options:MapSourceLoadOptions,retainOriginal:false):Promise<MapResult<PreparedMap>>;
function acquireMapSource(input:MapSourceDocumentInput,options:MapSourceLoadOptions,retainOriginal:true):Promise<MapResult<LoadedMapSourceDocument>>;
async function acquireMapSource(
  input:MapSourceInput,options:MapSourceLoadOptions,retainOriginal:boolean,
):Promise<MapResult<PreparedMap|LoadedMapSourceDocument>>{
  let body:ReadableStream<Uint8Array>|null=null;
  let signal:AbortSignal|undefined;
  try{
    if(!options||typeof options!=='object'||Array.isArray(options)){
      return invalid('INVALID_MAP_SOURCE_OPTIONS','Supply source attribution and map preparation options.','options');
    }
    const {format,fetch:customFetch,baseURL,onProgress,maxBytes=16_777_216,signal:requestedSignal,...preparation}=options;
    signal=requestedSignal;
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>536_870_912||
        format!==undefined&&format!=='geojson'&&format!=='topojson'||
        customFetch!==undefined&&typeof customFetch!=='function'||
        onProgress!==undefined&&typeof onProgress!=='function'||
        signal!==undefined&&(typeof signal?.aborted!=='boolean'||typeof signal.addEventListener!=='function'||
          typeof signal.removeEventListener!=='function')){
      return invalid('INVALID_MAP_SOURCE_OPTIONS','Invalid map source budget, format, signal, fetch or observer.','options');
    }
    if(signal?.aborted)return cancelled();
    if(!input||typeof input!=='object')return invalid('INVALID_MAP_SOURCE_INPUT','Supply map data, a URL or a file.');

    let data:unknown,originalText:string|undefined,originalBytes:Uint8Array<ArrayBuffer>|undefined;
    if(input.kind==='data'){
      if(retainOriginal)return invalid('INVALID_MAP_SOURCE_INPUT','Supply a URL or file to retain the original document.');
      data=input.data;
    }
    else{
      let totalBytes:number|undefined;
      if(input.kind==='file'){
        const file=input.file;
        if(!file||typeof file.stream!=='function'||!Number.isSafeInteger(file.size)||file.size<0){
          return invalid('INVALID_MAP_SOURCE_INPUT','Supply a Blob or File containing GeoJSON or TopoJSON.','file');
        }
        totalBytes=file.size;
        if(totalBytes>maxBytes)return limited();
        body=file.stream();
      }else if(input.kind==='url'){
        const base=typeof baseURL==='string'?httpURL(baseURL)?.href:undefined;
        if(baseURL!==undefined&&base===undefined){
          return invalid('INVALID_MAP_SOURCE_URL','baseURL must be an absolute HTTP(S) URL without credentials.','baseURL');
        }
        const inputURL=input.url;
        const validInput=typeof inputURL==='string'&&inputURL.trim()!==''||inputURL instanceof URL;
        const url=validInput?(httpURL(inputURL)??httpURL(inputURL,base??globalThis.document?.baseURI)):undefined;
        if(!url)return invalid('INVALID_MAP_SOURCE_URL','Supply an HTTP(S) URL without credentials.','url');
        const fetchSource=customFetch??globalThis.fetch;
        if(typeof fetchSource!=='function')return invalid('MAP_SOURCE_FETCH_UNAVAILABLE','Supply a fetch implementation.','fetch');
        const response=await withSourceAbort(fetchSource(url.href,{
          signal,mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',
          headers:{Accept:'application/geo+json, application/topo+json, application/json'},
        }),signal,fetched=>cancelSourceBytes(fetched.body));
        body=response.body;
        if(signal?.aborted)return cancelled();
        if(response.url&&!httpURL(response.url))return invalid('INVALID_MAP_SOURCE_URL','The final response URL must use HTTP(S).','url');
        if(!response.ok)return invalid('MAP_SOURCE_HTTP_ERROR','Map source unavailable. Check the URL and its browser access.','url');
        const encoding=response.headers.get('content-encoding');
        totalBytes=encoding&&encoding!=='identity'?undefined:declaredSize(response.headers);
        if(totalBytes!==undefined&&(!Number.isSafeInteger(totalBytes)||totalBytes>maxBytes))return limited();
      }else return invalid('INVALID_MAP_SOURCE_INPUT','Supply map data, a URL or a file.');

      if(!body||typeof body.getReader!=='function')return invalid('MAP_SOURCE_STREAM_REQUIRED','A readable byte stream is required for map sources.');
      const progress=(loadedBytes:number)=>{
        if(signal?.aborted)return;
        if(totalBytes!==undefined&&loadedBytes>totalBytes)totalBytes=undefined;
        try{onProgress?.(Object.freeze({loadedBytes,totalBytes}));}catch{/* Ignore observer errors. */}
      };
      progress(0);
      if(signal?.aborted)return cancelled();
      const bytes=await readSourceBytes(body,maxBytes,signal,onProgress?progress:undefined);
      body=null;
      if(signal?.aborted)return cancelled();
      try{
        const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        data=JSON.parse(text);
        if(retainOriginal){originalText=text;originalBytes=bytes;}
      }
      catch{return invalid('MAP_SOURCE_JSON_ERROR','Expected valid UTF-8 JSON in the map source.');}
    }

    if(signal?.aborted)return cancelled();
    if(format!==undefined&&data&&typeof data==='object'){
      const topology=Object.getOwnPropertyDescriptor(data,'type')?.value==='Topology';
      if((format==='topojson')!==topology){
        return invalid('MAP_SOURCE_FORMAT_MISMATCH','The map source differs from the expected format.','format');
      }
    }
    const result=prepareMap(data,preparation);
    if(result.status==='invalid'||!retainOriginal)return result;
    return Object.freeze({
      status:'ok',value:Object.freeze({map:result.value,originalText:originalText!,bytes:originalBytes!}),
    });
  }catch(error){
    if(signal?.aborted)return cancelled();
    if(error instanceof SourceByteLimitError)return limited();
    return invalid('MAP_SOURCE_LOAD_ERROR','Unable to read the map source.');
  }finally{
    try{cancelSourceBytes(body);}catch{/* A failed source may already be closed. */}
  }
}
