import type {MapResult,MapFrame,DataTable} from '@neural-maps/core';
import type {MapController,DataLoaderOptions,MapDataLoader,DataRefreshState} from './types.js';
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:{code,message,path:'data'}});
/** Read cell text without interpreting markup. Merged cells and nested tables require caller mapping. */
export function readHtmlTable(table:HTMLTableElement,options:Readonly<{header?:boolean;maxRows?:number;maxColumns?:number}>={}):MapResult<DataTable>{
  if(!table||table.tagName?.toLowerCase()!=='table'||typeof table.querySelectorAll!=='function')return invalid('INVALID_HTML_TABLE','Expected an HTML table element.');
  if(!options||typeof options!=='object'||Array.isArray(options))return invalid('INVALID_TABLE_OPTIONS','Expected table options.');
  if(table.querySelector('table'))return invalid('NESTED_HTML_TABLE','Nested tables require explicit caller mapping.');
  const maxRows=options.maxRows??100000,maxColumns=options.maxColumns??256;if(!Number.isInteger(maxRows)||maxRows<1||maxRows>1_000_000||!Number.isInteger(maxColumns)||maxColumns<1||maxColumns>4096||options.header!==undefined&&typeof options.header!=='boolean')return invalid('INVALID_TABLE_OPTIONS','Table budgets must be bounded positive integers.');
  const rows:string[][]=[];let chars=0;
  for(const row of table.querySelectorAll('tr')){if(rows.length>=maxRows+(options.header===false?0:1))return invalid('TABLE_ROW_LIMIT','Table row budget exceeded.');const cells=[...row.children].filter(cell=>['th','td'].includes(cell.tagName.toLowerCase()));if(!cells.length)continue;if(cells.length>maxColumns)return invalid('TABLE_COLUMN_LIMIT','Table column budget exceeded.');const values:string[]=[];for(const cell of cells){if(Number(cell.getAttribute('colspan')??1)!==1||Number(cell.getAttribute('rowspan')??1)!==1)return invalid('MERGED_HTML_CELLS','Merged table cells require explicit caller mapping.');const value=cell.textContent??'';chars+=value.length;if(chars>16_000_000)return invalid('TABLE_SIZE_LIMIT','Table text budget exceeded.');values.push(value);}rows.push(values);}
  const columns=rows.length?(options.header===false?rows[0]!.map((_,i)=>String(i)):rows.shift()!):[];if(new Set(columns).size!==columns.length||columns.some(c=>!c))return invalid('TABLE_COLUMN_NAMES','Column names must be nonempty and unique.');if(rows.some(row=>row.length!==columns.length))return invalid('TABLE_ROW_WIDTH','Table rows must match the number of columns.');return {status:'ok',value:Object.freeze({columns:Object.freeze(columns),rows:Object.freeze(rows.map(row=>Object.freeze(row)))})};
}
/** Optional acquisition owner. Loading never changes geometry and latest refresh wins. */
export function createDataLoader(controller:MapController,options:DataLoaderOptions):MapResult<MapDataLoader>{
  if(controller.isDestroyed())return invalid('MAP_DESTROYED','Cannot load data into a destroyed map.');if(!options||typeof options.load!=='function')return invalid('INVALID_DATA_LOADER','Expected a data loading callback.');
  const interval=options.intervalMs;if(interval!==undefined&&(!Number.isInteger(interval)||interval<250||interval>2_147_483_647)||options.autoStart!==undefined&&typeof options.autoStart!=='boolean')return invalid('INVALID_DATA_INTERVAL','Polling interval must be an integer from 250 to 2147483647 ms.');
  let running=false,loading=false,destroyed=false,revision=0,timer:ReturnType<typeof setTimeout>|undefined,pending:AbortController|undefined;
  const state=():DataRefreshState=>Object.freeze({running,loading,destroyed,revision}),emit=()=>options.onState?.(state());
  function cancel(){revision++;if(timer!==undefined)clearTimeout(timer);timer=undefined;pending?.abort();pending=undefined;loading=false;}
  function schedule(){if(running&&!destroyed&&interval!==undefined){const request=revision;timer=setTimeout(()=>{timer=undefined;if(running&&!destroyed&&request===revision)void refresh();},interval);}}
  function failure(result:Extract<MapResult<never>,{status:'invalid'}>){options.onError?.(result.diagnostic);return result;}
  async function refresh():Promise<MapResult<MapFrame>>{
    if(destroyed)return invalid('DATA_LOADER_DESTROYED','Data loading has been destroyed.');cancel();const request=revision,abort=new AbortController(),data=controller.getData();pending=abort;loading=true;emit();
    try{const measurements=await options.load({signal:abort.signal,data});if(destroyed||request!==revision||abort.signal.aborted)return invalid('DATA_LOAD_CANCELLED','Data loading was cancelled.');if(controller.getData()!==data)return failure(invalid('DATA_SOURCE_CHANGED','The source geometry changed while measurements were loading.'));if(!Array.isArray(measurements))return failure(invalid('INVALID_MEASUREMENTS','Data loading must return an array of measurements.'));const result=controller.updateOptions({data:measurements});return result.status==='invalid'?failure(result):result;}
    catch(error){if(destroyed||request!==revision||abort.signal.aborted)return invalid('DATA_LOAD_CANCELLED','Data loading was cancelled.');return failure(invalid('DATA_LOAD_ERROR',error instanceof Error?error.message:'Unable to load measurements.'));}
    finally{if(request===revision){pending=undefined;loading=false;emit();if(request===revision)schedule();}}
  }
  let unsubscribe=()=>{};
  const loader:MapDataLoader={refresh,getState:state,start(){if(destroyed||running)return;running=true;emit();void refresh();},stop(){if(destroyed)return;running=false;cancel();emit();},destroy(){if(destroyed)return;running=false;cancel();destroyed=true;unsubscribe();emit();}};
  unsubscribe=controller.onDestroy(()=>loader.destroy());if(options.autoStart!==false){const initialRevision=revision;queueMicrotask(()=>{if(!destroyed&&revision===initialRevision)loader.start();});}return {status:'ok',value:loader};
}
