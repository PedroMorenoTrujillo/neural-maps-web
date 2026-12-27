import {readMapTable,readMapTextTable} from '@neural-maps/core';
import type {MapResult,MapFrame,DataTable,CsvMapData,MapTableData,MapTableInput,MapTableOptions,MapTextTableOptions,PreparedMap} from '@neural-maps/core';
import type {MapCatalogLoader,MapCatalogLoadOptions} from './catalog.js';
import type {MapController,DataLoaderOptions,MapDataLoader,DataRefreshState} from './types.js';
import {updateMapLayers} from './layer-updates.js';
import type {MapLayerChange,MapLayerUpdateOptions} from './layer-updates.js';
import {withSourceAbort} from './source-bytes.js';
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:{code,message,path:'data'}});
export interface HtmlTableOptions {
  readonly header?:boolean;
  readonly maxRows?:number;
  readonly maxColumns?:number;
}
export interface MapHtmlTableOptions extends HtmlTableOptions,MapTextTableOptions {}
export interface MapDataBundleOptions {
  readonly table?:MapTableOptions;
  readonly load?:MapCatalogLoadOptions;
}
export interface MapDataBundle extends MapTableData {readonly map:PreparedMap;}

function tableOptions(value:unknown):Record<string,unknown>|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const prototype=Object.getPrototypeOf(value);
  if(prototype!==null&&prototype!==Object.prototype)return;
  const own:Record<string,unknown>=Object.create(null);
  for(const [key,descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))){
    if(!('value' in descriptor))return;
    own[key]=descriptor.value;
  }
  return own;
}

/** Read cell text without interpreting markup. Merged cells and nested tables require caller mapping. */
export function readHtmlTable(table:HTMLTableElement,options:HtmlTableOptions={}):MapResult<DataTable>{
  if(!table||table.tagName?.toLowerCase()!=='table'||typeof table.querySelectorAll!=='function'){
    return invalid('INVALID_HTML_TABLE','Expected an HTML table element.');
  }
  const input=tableOptions(options);
  if(!input)return invalid('INVALID_TABLE_OPTIONS','Expected plain options without accessors.');
  if(table.querySelector('table'))return invalid('NESTED_HTML_TABLE','Nested tables require explicit caller mapping.');
  const header=input.header;
  const maxRows=input.maxRows??100000,maxColumns=input.maxColumns??256;
  if(typeof maxRows!=='number'||!Number.isInteger(maxRows)||maxRows<1||maxRows>1_000_000
    ||typeof maxColumns!=='number'||!Number.isInteger(maxColumns)||maxColumns<1||maxColumns>4096
    ||header!==undefined&&typeof header!=='boolean'){
    return invalid('INVALID_TABLE_OPTIONS','Expected a boolean header flag and bounded table budgets.');
  }
  const rows:string[][]=[];
  let chars=0,cellsRead=0;
  for(const row of table.querySelectorAll('tr')){
    const cells=[...row.children].filter(cell=>['th','td'].includes(cell.tagName.toLowerCase()));
    if(!cells.length)continue;
    if(rows.length>=maxRows+(header===false?0:1))return invalid('TABLE_ROW_LIMIT','Table row budget exceeded.');
    if(cells.length>maxColumns)return invalid('TABLE_COLUMN_LIMIT','Table column budget exceeded.');
    cellsRead+=cells.length;
    if(cellsRead>16_000_000)return invalid('TABLE_CELL_LIMIT','Table cell budget exceeded.');
    const values:string[]=[];
    for(const cell of cells){
      if(Number(cell.getAttribute('colspan')??1)!==1||Number(cell.getAttribute('rowspan')??1)!==1){
        return invalid('MERGED_HTML_CELLS','Merged table cells require explicit caller mapping.');
      }
      const value=cell.textContent??'';
      chars+=value.length;
      if(chars>16_000_000)return invalid('TABLE_SIZE_LIMIT','Table text budget exceeded.');
      values.push(value);
    }
    rows.push(values);
  }
  const columns=rows.length?(header===false?rows[0]!.map((_,i)=>String(i)):rows.shift()!):[];
  if(new Set(columns).size!==columns.length||columns.some(column=>!column)){
    return invalid('TABLE_COLUMN_NAMES','Column names must be nonempty and unique.');
  }
  if(rows.some(row=>row.length!==columns.length))return invalid('TABLE_ROW_WIDTH','Table rows must match the number of columns.');
  return {status:'ok',value:Object.freeze({columns:Object.freeze(columns),rows:Object.freeze(rows.map(row=>Object.freeze(row)))})};
}
/** Use the CSV column and decimal rules directly on HTML cell text. */
export function readMapHtmlTable(map:PreparedMap,table:HTMLTableElement,options:MapHtmlTableOptions={}):MapResult<CsvMapData>{
  const parsed=readHtmlTable(table,options);
  return parsed.status==='invalid'?parsed:readMapTextTable(map,parsed.value,options);
}

/** Load one pinned GeoJSON/TopoJSON source and join a table without altering a live map. */
export async function loadMapData(
  loader:MapCatalogLoader,id:string,readings:readonly unknown[]|MapTableInput,options:MapDataBundleOptions={},
):Promise<MapResult<MapDataBundle>>{
  if(!loader||typeof loader.load!=='function'||typeof loader.getState!=='function'){
    return invalid('INVALID_MAP_SOURCE_LOADER','Expected a catalog loader.');
  }
  const input=tableOptions(options);
  if(!input)return invalid('INVALID_MAP_DATA_OPTIONS','Expected plain bundle options without accessors.');
  const load=input.load as MapCatalogLoadOptions|undefined;
  const table=input.table as MapTableOptions|undefined;
  try{
    const request=loader.load(id,load);
    const revision=loader.getState().revision;
    const loaded=await request;
    if(loaded.status==='invalid')return loaded;
    const state=loader.getState();
    if(state.destroyed||state.revision!==revision||load?.signal?.aborted){
      return invalid('CATALOG_LOAD_CANCELLED','Catalog loading was cancelled.');
    }
    const measurements=readMapTable(loaded.value,readings,table);
    return measurements.status==='invalid'?measurements:{
      status:'ok',value:Object.freeze({map:loaded.value,...measurements.value}),
    };
  }catch{
    return invalid('MAP_DATA_LOAD_ERROR','Unable to load or join the catalog data.');
  }
}

interface RefreshOptions<T> extends Omit<DataLoaderOptions,'load'> {
  readonly load:(context:Parameters<DataLoaderOptions['load']>[0])=>T|Promise<T>;
}

export interface MapLayerDataRefresh extends MapLayerUpdateOptions {readonly changes?:readonly MapLayerChange[];}
export interface MapLayerDataLoaderOptions extends RefreshOptions<MapLayerDataRefresh> {}

/** Optional acquisition owner. Loading never changes geometry and latest refresh wins. */
export function createDataLoader(controller:MapController,options:DataLoaderOptions):MapResult<MapDataLoader>{
  return createRefreshLoader(controller,options,measurements=>Array.isArray(measurements)?
    controller.updateOptions({data:measurements}):invalid('INVALID_MEASUREMENTS','Data loading must return an array of measurements.'));
}

/** Load observations and prepared layer edits from one feed and apply them in one map transaction. */
export function createMapLayerDataLoader(controller:MapController,options:MapLayerDataLoaderOptions):MapResult<MapDataLoader>{
  return createRefreshLoader(controller,options,value=>{
    if(!value||typeof value!=='object'||Array.isArray(value))return invalid('INVALID_LAYER_DATA','Expected a refresh with measurements or layer changes.');
    return updateMapLayers(controller,value.changes??[],{data:value.data});
  });
}

function createRefreshLoader<T>(controller:MapController,options:RefreshOptions<T>,apply:(data:T)=>MapResult<MapFrame>):MapResult<MapDataLoader>{
  if(controller.isDestroyed())return invalid('MAP_DESTROYED','Cannot load data into a destroyed map.');if(!options||typeof options.load!=='function')return invalid('INVALID_DATA_LOADER','Expected a data loading callback.');
  const interval=options.intervalMs;if(interval!==undefined&&(!Number.isInteger(interval)||interval<250||interval>2_147_483_647)||options.autoStart!==undefined&&typeof options.autoStart!=='boolean')return invalid('INVALID_DATA_INTERVAL','Polling interval must be an integer from 250 to 2147483647 ms.');
  let running=false,loading=false,destroyed=false,revision=0,timer:ReturnType<typeof setTimeout>|undefined,pending:AbortController|undefined;
  const state=():DataRefreshState=>Object.freeze({running,loading,destroyed,revision});
  const emit=()=>{try{options.onState?.(state());}catch{/* Task ownership does not depend on observers. */}};
  const cancelled=(request:number,abort:AbortController)=>destroyed||request!==revision||abort.signal.aborted;
  function cancel(){revision++;if(timer!==undefined)clearTimeout(timer);timer=undefined;pending?.abort();pending=undefined;loading=false;}
  function schedule(){if(running&&!destroyed&&interval!==undefined){const request=revision;timer=setTimeout(()=>{timer=undefined;if(running&&!destroyed&&request===revision)void refresh();},interval);}}
  function failure(result:Extract<MapResult<never>,{status:'invalid'}>){try{options.onError?.(result.diagnostic);}catch{/* The original diagnostic is returned. */}return result;}
  async function refresh():Promise<MapResult<MapFrame>>{
    if(destroyed)return invalid('DATA_LOADER_DESTROYED','Data loading has been destroyed.');cancel();const request=revision,abort=new AbortController(),data=controller.getData();pending=abort;loading=true;emit();
    try{
      if(cancelled(request,abort))return invalid('DATA_LOAD_CANCELLED','Data loading was cancelled.');
      const payload=await withSourceAbort(Promise.resolve(options.load({signal:abort.signal,data})),abort.signal);
      if(cancelled(request,abort))return invalid('DATA_LOAD_CANCELLED','Data loading was cancelled.');
      if(controller.getData()!==data)return failure(invalid('DATA_SOURCE_CHANGED','The source geometry changed while measurements were loading.'));
      const result=apply(payload);
      return result.status==='invalid'?failure(result):result;
    }
    catch(error){if(cancelled(request,abort))return invalid('DATA_LOAD_CANCELLED','Data loading was cancelled.');return failure(invalid('DATA_LOAD_ERROR',error instanceof Error?error.message:'Unable to load measurements.'));}
    finally{if(request===revision){pending=undefined;loading=false;emit();if(request===revision)schedule();}}
  }
  let unsubscribe=()=>{};
  const loader:MapDataLoader={refresh,getState:state,start(){if(destroyed||running)return;running=true;const request=revision;emit();if(running&&!destroyed&&revision===request)void refresh();},stop(){if(destroyed)return;running=false;cancel();emit();},destroy(){if(destroyed)return;running=false;cancel();destroyed=true;unsubscribe();emit();}};
  unsubscribe=controller.onDestroy(()=>loader.destroy());if(options.autoStart!==false){const initialRevision=revision;queueMicrotask(()=>{if(!destroyed&&revision===initialRevision)loader.start();});}return {status:'ok',value:loader};
}
