import {isPreparedMap,parseCsv,readMapCsv} from '@neural-maps/core';
import type {CsvMapData,MapCsvOptions,MapResult,PreparedMap} from '@neural-maps/core';
import {createDataLoader} from './data.js';
import type {DataLoaderOptions,MapController,MapDataLoader} from './types.js';

export interface PublicSheetSourceOptions {
  /** Only a Google Sheets published /spreadsheets/d/e/2PACX-…/pub endpoint; no private document/account endpoints. */
  readonly url:string;readonly csv?:MapCsvOptions;readonly fetch?:typeof fetch;readonly maxBytes?:number;readonly timeoutMs?:number;
  readonly cache?:Exclude<RequestCache,'only-if-cached'>;
}
export interface PublicSheetLoadContext {readonly data:PreparedMap;readonly signal?:AbortSignal;}
export interface PublicSheetSource {load(context:PublicSheetLoadContext):Promise<MapResult<CsvMapData>>;}
export interface PublicSheetLoaderOptions extends PublicSheetSourceOptions {
  readonly intervalMs?:number;readonly onState?:DataLoaderOptions['onState'];readonly onError?:DataLoaderOptions['onError'];
}
const invalid=(code:string,message:string,path='publicSheet'):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:Object.freeze({code,message,path})});
function own(value:unknown):Record<string,unknown>|undefined{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return;const output:Record<string,unknown>=Object.create(null);for(const key of Object.getOwnPropertyNames(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!('value' in descriptor))return;output[key]=descriptor.value;}return output;}
function integer(value:unknown,fallback:number,maximum:number):number|undefined{return value===undefined?fallback:typeof value==='number'&&Number.isSafeInteger(value)&&value>=1&&value<=maximum?value:undefined;}
function endpoint(value:unknown):string|undefined{
  if(typeof value!=='string'||value.length>4096||value!==value.trim())return;
  try{const url=new URL(value);if(url.protocol!=='https:'||url.hostname!=='docs.google.com'||url.port||url.username||url.password||url.hash||!/^\/spreadsheets\/d\/e\/2PACX-[A-Za-z0-9_-]{8,512}\/pub$/.test(url.pathname))return;
    const seen=new Set<string>();for(const [key] of url.searchParams){if(!['gid','single','output'].includes(key)||seen.has(key))return;seen.add(key);}
    const gid=url.searchParams.get('gid')??'0';if(!/^\d{1,10}$/.test(gid)||Number(gid)>4294967295||url.searchParams.has('single')&&url.searchParams.get('single')!=='true'||url.searchParams.has('output')&&url.searchParams.get('output')!=='csv')return;
    url.search='';url.searchParams.set('gid',gid);url.searchParams.set('single','true');url.searchParams.set('output','csv');return url.href;
  }catch{return;}
}
function abortable<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{return new Promise((resolve,reject)=>{const aborted=()=>{signal.removeEventListener('abort',aborted);reject(new Error('Published sheet request cancelled.'));};work.then(value=>{signal.removeEventListener('abort',aborted);resolve(value);},()=>{signal.removeEventListener('abort',aborted);reject(new Error('Published sheet request failed.'));});if(signal.aborted)aborted();else signal.addEventListener('abort',aborted,{once:true});});}
function cancelBody(response:Response){try{void response.body?.cancel().catch(()=>{});}catch{}}
/** Public CSV acquisition only. No requests, account access or timers at construction. */
export function createPublicSheetSource(options:PublicSheetSourceOptions):MapResult<PublicSheetSource>{
  const input=own(options);if(!input)return invalid('INVALID_PUBLIC_SHEET_OPTIONS','Expected plain published-sheet options.');const url=endpoint(input.url);if(!url)return invalid('INVALID_PUBLIC_SHEET_URL','Expected an HTTPS Google Sheets published CSV endpoint with an explicit published ID.');
  const maximum=integer(input.maxBytes,8_388_608,67_108_864),timeout=integer(input.timeoutMs,15000,120000),cache=input.cache??'no-cache';
  if(maximum===undefined||timeout===undefined||typeof cache!=='string'||!['default','no-cache','no-store','reload','force-cache'].includes(cache)||input.fetch!==undefined&&typeof input.fetch!=='function')return invalid('INVALID_PUBLIC_SHEET_OPTIONS','Invalid response budget, timeout, cache policy or fetch implementation.');
  const config=own(input.csv??{});if(!config)return invalid('INVALID_PUBLIC_SHEET_CSV','Expected plain CSV mapping options.');
  for(const key of ['idColumn','valueColumn'])if(config[key]!==undefined&&!(typeof config[key]==='string'&&!!config[key].trim()&&config[key].length<=2048)&&!(typeof config[key]==='number'&&Number.isSafeInteger(config[key])&&config[key]>=0&&config[key]<4096))return invalid('INVALID_PUBLIC_SHEET_CSV','CSV columns must be names or bounded nonnegative indices.');
  if(config.mapKey!==undefined&&(typeof config.mapKey!=='string'||!config.mapKey.trim()||config.mapKey.length>2048)||config.decimalPoint!==undefined&&config.decimalPoint!=='.'&&config.decimalPoint!==',')return invalid('INVALID_PUBLIC_SHEET_CSV','Invalid source join key or decimal separator.');
  const csv:MapCsvOptions=Object.freeze({header:config.header as boolean|undefined,delimiter:config.delimiter as string|undefined,skipEmptyLines:config.skipEmptyLines as boolean|undefined,maxRows:config.maxRows as number|undefined,maxColumns:config.maxColumns as number|undefined,maxChars:(config.maxChars??Math.min(maximum,16_000_000)) as number,idColumn:config.idColumn as string|number|undefined,valueColumn:config.valueColumn as string|number|undefined,mapKey:config.mapKey as string|undefined,decimalPoint:config.decimalPoint as '.'|','|undefined});
  const probe=parseCsv('',csv);if(probe.status==='invalid')return invalid('INVALID_PUBLIC_SHEET_CSV','Invalid CSV syntax options or parsing budget.');const fetcher=(input.fetch??globalThis.fetch) as typeof fetch|undefined;
  async function load(context:PublicSheetLoadContext):Promise<MapResult<CsvMapData>>{
    const request=own(context),data=request?.data,signal=request?.signal as AbortSignal|undefined;
    if(!request||!isPreparedMap(data)||signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))return invalid('INVALID_PUBLIC_SHEET_CONTEXT','Expected prepared source geography and an optional AbortSignal.');
    if(signal?.aborted)return invalid('PUBLIC_SHEET_CANCELLED','Published-sheet loading was cancelled.');if(typeof fetcher!=='function')return invalid('PUBLIC_SHEET_FETCH_UNAVAILABLE','Provide a fetch implementation for published CSV.');
    const abort=new AbortController(),onAbort=()=>abort.abort();let timedOut=false,response:Response|undefined,reader:ReadableStreamDefaultReader<Uint8Array>|undefined,readerDone=false;
    signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)abort.abort();const timer=setTimeout(()=>{timedOut=true;abort.abort();},timeout);
    const cancelReader=()=>{try{void reader?.cancel().catch(()=>{});}catch{}};abort.signal.addEventListener('abort',cancelReader,{once:true});
    const cancelled=()=>abort.signal.aborted?invalid(timedOut?'PUBLIC_SHEET_TIMEOUT':'PUBLIC_SHEET_CANCELLED',timedOut?'Published-sheet loading exceeded its duration budget.':'Published-sheet loading was cancelled.'):undefined;
    try{
      if(abort.signal.aborted)return cancelled()!;
      const fetched=await abortable<Response>(Promise.resolve(fetcher(url!,{method:'GET',mode:'cors',credentials:'omit',cache:cache as RequestCache,redirect:'follow',referrerPolicy:'no-referrer',headers:{Accept:'text/csv'},signal:abort.signal})).then(result=>{if(abort.signal.aborted)cancelBody(result);return result;}),abort.signal);response=fetched;
      if(abort.signal.aborted)return cancelled()!;if(!fetched.ok)return invalid('PUBLIC_SHEET_HTTP_ERROR','Published CSV is unavailable; verify publication and browser access.');
      const type=fetched.headers.get('content-type')??'',mime=type.split(';')[0]!.trim().toLowerCase(),charset=/;\s*charset\s*=\s*"?([^;"\s]+)/i.exec(type)?.[1]?.toLowerCase();if(!['text/csv','application/csv'].includes(mime)||charset!==undefined&&!['utf-8','utf8'].includes(charset))return invalid('PUBLIC_SHEET_CONTENT_TYPE','Expected UTF-8 CSV, rather than an account page or another document format.');
      const length=fetched.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maximum!))return invalid('PUBLIC_SHEET_SIZE_LIMIT','Response content length is invalid or exceeds the byte budget.');
      if(!fetched.body||typeof fetched.body.getReader!=='function')return invalid('PUBLIC_SHEET_STREAM_REQUIRED','A streaming response is required to enforce the response byte budget.');reader=fetched.body.getReader();
      const decoder=new TextDecoder('utf-8',{fatal:true}),parts:string[]=[];let bytes=0,characters=0;
      function append(text:string):MapResult<never>|undefined{characters+=text.length;if(characters>csv.maxChars!)return invalid('PUBLIC_SHEET_SIZE_LIMIT','CSV exceeds the character budget.');if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text))return invalid('PUBLIC_SHEET_TEXT_CONTROL','CSV contains unsupported control characters.');parts.push(text);}
      while(true){const next=await abortable(reader.read(),abort.signal);if(abort.signal.aborted)return cancelled()!;if(next.done){readerDone=true;break;}if(!(next.value instanceof Uint8Array))return invalid('PUBLIC_SHEET_RESPONSE_ERROR','Expected a byte stream.');bytes+=next.value.byteLength;if(bytes>maximum!)return invalid('PUBLIC_SHEET_SIZE_LIMIT','CSV exceeds the response byte budget.');const rejected=append(decoder.decode(next.value,{stream:true}));if(rejected)return rejected;}
      const rejected=append(decoder.decode());if(rejected)return rejected;const parsed=readMapCsv(data,parts.join(''),csv);if(parsed.status==='invalid')return invalid('PUBLIC_SHEET_CSV_ERROR','Published CSV could not be parsed or joined to the original geography.','publicSheet.csv');return parsed;
    }catch{return cancelled()??invalid('PUBLIC_SHEET_LOAD_ERROR','Unable to acquire valid UTF-8 published CSV; verify publication and browser access.');}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);abort.signal.removeEventListener('abort',cancelReader);if(reader){if(!readerDone)cancelReader();try{reader.releaseLock();}catch{}}else if(response)cancelBody(response);abort.abort();}
  }
  return {status:'ok',value:Object.freeze({load})};
}
/** Manual-first published CSV owner. Geometry, latest refresh, polling and destruction remain owned by createDataLoader. */
export function createPublicSheetLoader(controller:MapController,options:PublicSheetLoaderOptions):MapResult<MapDataLoader>{
  if(!controller||typeof controller.isDestroyed!=='function'||controller.isDestroyed())return invalid('PUBLIC_SHEET_MAP_UNAVAILABLE','Expected a live map.');const input=own(options);if(!input)return invalid('INVALID_PUBLIC_SHEET_OPTIONS','Expected plain published-sheet loader options.');
  for(const callback of [input.onState,input.onError])if(callback!==undefined&&typeof callback!=='function')return invalid('INVALID_PUBLIC_SHEET_OPTIONS','Expected loader observer callbacks.');
  const source=createPublicSheetSource(options);if(source.status==='invalid')return source;const onState=options.onState,onError=options.onError;
  return createDataLoader(controller,{autoStart:false,intervalMs:options.intervalMs,load:async context=>{const result=await source.value.load(context);if(result.status==='invalid')throw new Error(result.diagnostic.message);return result.value.data;},onState:state=>{try{onState?.(state);}catch{}},onError:diagnostic=>{try{onError?.(diagnostic);}catch{}}});
}
