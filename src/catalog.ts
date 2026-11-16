import {resolveCatalogMap,prepareMap} from '@neural-maps/core';
import type {MapCatalog,MapCatalogEntry,MapResult,PreparedMap} from '@neural-maps/core';

export interface MapCatalogLoaderOptions {
 readonly fetch?:typeof fetch;
 /** Return a lowercase/uppercase SHA-256 hex digest for these exact response bytes. */
 readonly digest?:(bytes:Uint8Array)=>Promise<string>;
 readonly baseURL?:string;readonly maxBytes?:number;readonly maxVertices?:number;readonly maxFeatures?:number;
 readonly maxCachedMaps?:number;readonly maxCacheBytes?:number;
}
export interface MapCatalogLoadOptions {readonly signal?:AbortSignal;/** Select an explicitly registered byte-identical mirror; no implicit failover. */readonly urlIndex?:number;}
export interface MapCatalogLoaderState {readonly loading:boolean;readonly destroyed:boolean;readonly id:string|undefined;readonly revision:number;readonly cachedMaps:number;readonly cachedBytes:number;}
export interface MapCatalogLoader {
 load(id:string,options?:MapCatalogLoadOptions):Promise<MapResult<PreparedMap>>;
 cancel():void;clear():void;destroy():void;getState():MapCatalogLoaderState;
}
const invalid=(code:string,message:string,path='catalog'):Extract<MapResult<never>,{status:'invalid'}>=>Object.freeze({status:'invalid',diagnostic:Object.freeze({code,message,path})});
function own(value:unknown):Record<string,unknown>|undefined {
 if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return;
 const out:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const d=Object.getOwnPropertyDescriptor(value,key);if(!d||!('value' in d))return;out[key]=d.value;}return out;
}
const bounded=(n:unknown,fallback:number,min:number,max:number):number|undefined=>n===undefined?fallback:typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max?n:undefined;
const CANCELLED=()=>invalid('CATALOG_LOAD_CANCELLED','Catalog loading was cancelled.');
function abortable<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{return new Promise((resolve,reject)=>{
 const aborted=()=>{signal.removeEventListener('abort',aborted);reject(new Error('Catalog request cancelled.'));};
 work.then(value=>{signal.removeEventListener('abort',aborted);resolve(value);},error=>{signal.removeEventListener('abort',aborted);reject(error);});
 if(signal.aborted)aborted();else signal.addEventListener('abort',aborted,{once:true});
});}
/** Explicit, latest-wins acquisition with byte integrity before JSON parsing or preparation. No automatic requests. */
export function createMapCatalogLoader(catalog:MapCatalog,options:MapCatalogLoaderOptions={}):MapResult<MapCatalogLoader>{
 const probe=resolveCatalogMap(catalog,'__catalog_validation__');if(probe.status==='invalid')return probe;
 const o=own(options);if(!o)return invalid('INVALID_CATALOG_LOADER','Expected plain loader options.');
 const maxBytes=bounded(o.maxBytes,16_777_216,1,536_870_912),maxVertices=bounded(o.maxVertices,2_000_000,1,5_000_000),maxFeatures=bounded(o.maxFeatures,100_000,1,100_000),maxCachedMaps=bounded(o.maxCachedMaps,8,0,1000),maxCacheBytes=bounded(o.maxCacheBytes,67_108_864,0,536_870_912);
 if(maxBytes===undefined||maxVertices===undefined||maxFeatures===undefined||maxCachedMaps===undefined||maxCacheBytes===undefined)return invalid('INVALID_CATALOG_BUDGET','Loader budgets must be bounded integers.');
 if(o.fetch!==undefined&&typeof o.fetch!=='function'||o.digest!==undefined&&typeof o.digest!=='function'||o.baseURL!==undefined&&typeof o.baseURL!=='string')return invalid('INVALID_CATALOG_LOADER','Expected fetch/digest functions and an optional absolute baseURL.');
 let baseURL:string|undefined;
 try{if(o.baseURL!==undefined){const parsed=new URL(o.baseURL as string);if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error();baseURL=parsed.href;}}catch{return invalid('INVALID_CATALOG_BASE_URL','baseURL must be an absolute HTTP(S) URL without credentials.');}
 const fetcher=(o.fetch??globalThis.fetch) as typeof fetch|undefined;
 const digest=o.digest as MapCatalogLoaderOptions['digest'];
 let revision=0,destroyed=false,loading=false,id:string|undefined,pending:AbortController|undefined,cacheBytes=0;
 const cache=new Map<string,{map:PreparedMap;bytes:number}>();
 function cancel(){revision++;pending?.abort();pending=undefined;loading=false;id=undefined;}
 function clear(){cache.clear();cacheBytes=0;}
 function state():MapCatalogLoaderState{return Object.freeze({loading,destroyed,id,revision,cachedMaps:cache.size,cachedBytes:cacheBytes});}
 function remember(entry:MapCatalogEntry,map:PreparedMap){if(!maxCachedMaps||entry.bytes>maxCacheBytes!)return;while(cache.size&&(cache.size>=maxCachedMaps!||cacheBytes+entry.bytes>maxCacheBytes!)){const oldest=cache.keys().next().value!,removed=cache.get(oldest)!;cache.delete(oldest);cacheBytes-=removed.bytes;}cache.set(entry.id,{map,bytes:entry.bytes});cacheBytes+=entry.bytes;}
 async function load(requestedId:string,settings:MapCatalogLoadOptions={}):Promise<MapResult<PreparedMap>>{
  if(destroyed)return invalid('CATALOG_LOADER_DESTROYED','The catalog loader has been destroyed.');
  const resolved=resolveCatalogMap(catalog,requestedId);if(resolved.status==='invalid')return resolved;if(!resolved.value)return invalid('CATALOG_MAP_NOT_FOUND','The requested map is absent from this catalog.','id');const entry=resolved.value;
  const settingsOwn=own(settings);if(!settingsOwn)return invalid('INVALID_CATALOG_LOAD','Expected plain load settings.');const mirror=settingsOwn.urlIndex??0,signal=settingsOwn.signal as AbortSignal|undefined;
  if(typeof mirror!=='number'||!Number.isInteger(mirror)||mirror<0||mirror>=entry.urls.length||signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))return invalid('INVALID_CATALOG_LOAD','Select a registered URL index and an AbortSignal.');
  cancel();const current=revision,abort=new AbortController();pending=abort;id=entry.id;loading=true;
  const cancelled=()=>destroyed||revision!==current||abort.signal.aborted;
  const onAbort=()=>abort.abort();signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)abort.abort();
  try{
   if(cancelled())return CANCELLED();
   if(entry.bytes>maxBytes!||entry.count.features>maxFeatures!||entry.count.positions>maxVertices!)return invalid('CATALOG_LOAD_BUDGET','Pinned metadata exceeds the configured byte, feature or vertex budget.');
   const cached=cache.get(entry.id);if(cached){cache.delete(entry.id);cache.set(entry.id,cached);return Object.freeze({status:'ok',value:cached.map});}
   if(typeof fetcher!=='function')return invalid('CATALOG_FETCH_UNAVAILABLE','Provide a fetch implementation.');
   if(!digest&&!globalThis.crypto?.subtle)return invalid('CATALOG_DIGEST_UNAVAILABLE','SHA-256 requires Web Crypto or an injected digest function.');
   let url=entry.urls[mirror]!;
   if(baseURL){try{url=new URL(url,baseURL).href;}catch{return invalid('INVALID_CATALOG_URL','Unable to resolve the registered asset URL.');}}
   const response=await abortable(fetcher(url,{signal:abort.signal}),abort.signal);if(cancelled())return CANCELLED();
   if(!response.ok)return invalid('CATALOG_HTTP_ERROR','The registered map asset could not be loaded.');
   const contentLength=response.headers.get('content-length');if(contentLength!==null&&(!/^\d+$/.test(contentLength)||Number(contentLength)>maxBytes!))return invalid('CATALOG_LOAD_BUDGET','Response content length exceeds the byte budget or is invalid.');
   // Stream with a hard response budget; cancellation also guards fetch implementations that ignore signals.
   const chunks:Uint8Array[]=[];let size=0;
   if(response.body){const reader=response.body.getReader();const cancelReader=()=>{void reader.cancel().catch(()=>{});};abort.signal.addEventListener('abort',cancelReader,{once:true});try{while(true){const next=await abortable(reader.read(),abort.signal);if(cancelled())return CANCELLED();if(next.done)break;size+=next.value.byteLength;if(size>maxBytes!||size>entry.bytes){await abortable(reader.cancel(),abort.signal);return invalid('CATALOG_BYTE_MISMATCH','Response bytes exceed the pinned length or configured budget.');}chunks.push(next.value);}}finally{abort.signal.removeEventListener('abort',cancelReader);reader.releaseLock();}}
   else {const buffer=await abortable(response.arrayBuffer(),abort.signal);size=buffer.byteLength;if(size>maxBytes!||size>entry.bytes)return invalid('CATALOG_BYTE_MISMATCH','Response bytes exceed the pinned length or configured budget.');chunks.push(new Uint8Array(buffer));}
   if(cancelled())return CANCELLED();if(size!==entry.bytes)return invalid('CATALOG_BYTE_MISMATCH','Response length differs from the pinned asset.');const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
   const hash=digest?await abortable(digest(bytes),abort.signal):Array.from(new Uint8Array(await abortable(globalThis.crypto.subtle.digest('SHA-256',bytes),abort.signal)),v=>v.toString(16).padStart(2,'0')).join('');if(cancelled())return CANCELLED();if(typeof hash!=='string'||hash.toLowerCase()!==entry.sha256)return invalid('CATALOG_HASH_MISMATCH','Response SHA-256 differs from the pinned asset.');
   let json:unknown;try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return invalid('CATALOG_JSON_ERROR','The pinned map asset is not valid UTF-8 JSON.');}
   const isTopology=!!json&&typeof json==='object'&&!Array.isArray(json)&&(json as {type?:unknown}).type==='Topology';if((entry.format==='topojson')!==isTopology)return invalid('CATALOG_FORMAT_MISMATCH','Response format differs from catalog metadata.');
   const prepared=prepareMap(json,{source:entry.source,coordinateSpace:entry.coordinateSpace,idProperty:entry.idProperty,nameProperty:entry.nameProperty,objectName:entry.objectName,maxVertices,maxFeatures});if(prepared.status==='invalid')return prepared;
   if(prepared.value.features.length!==entry.count.features||prepared.value.vertexCount!==entry.count.positions)return invalid('CATALOG_COUNT_MISMATCH','Prepared feature/position counts differ from catalog metadata.');
   const ids=new Set(prepared.value.features.map(f=>f.id));if(entry.insets.some(i=>i.featureIds?.some(id=>!ids.has(id))))return invalid('CATALOG_INSET_ID_MISMATCH','Inset metadata references an absent source feature.');
   if(cancelled())return CANCELLED();remember(entry,prepared.value);return Object.freeze({status:'ok',value:prepared.value});
  }catch{return cancelled()?CANCELLED():invalid('CATALOG_LOAD_ERROR','Unable to load or verify the registered map asset.');}
  finally{signal?.removeEventListener('abort',onAbort);abort.abort();if(current===revision){pending=undefined;loading=false;id=undefined;}}
 }
 return Object.freeze({status:'ok',value:Object.freeze({load,cancel,clear,destroy(){if(destroyed)return;cancel();clear();destroyed=true;},getState:state})});
}
