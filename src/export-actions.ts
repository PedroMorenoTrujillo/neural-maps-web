import type {MapDiagnostic,MapResult} from '@neural-maps/core';
import type {MapController} from './types.js';
import {exportMapImage,exportMapPdf} from './image-export.js';
import type {MapImageExportOptions,MapPdfExportOptions} from './image-export.js';
import {createMapPresentation} from './presentation.js';
import {inlineRasterSvg} from './raster.js';
import {MapRenderError} from './svg-budget.js';

type BitmapKind='png'|'jpeg'|'webp';
type DownloadKind=BitmapKind|'pdf'|'svg'|'csv';
type NativeKind=DownloadKind|'fullscreen'|'print';

interface ActionLabel {
  readonly id:string;
  readonly label:string;
}
interface DownloadLabel extends ActionLabel {
  /** Filename stem. The format supplies its extension. */
  readonly fileName?:string;
}
export interface MapExportArtifact {readonly blob:Blob;readonly fileName:string;}
export interface MapExportActionContext {readonly map:MapController;readonly signal:AbortSignal;}
export type MapExportAction = Readonly<
  (DownloadLabel&{kind:BitmapKind;options?:Omit<MapImageExportOptions,'type'|'signal'>})|
  (DownloadLabel&{kind:'pdf';options?:Omit<MapPdfExportOptions,'signal'>})|
  (DownloadLabel&{kind:'svg'|'csv'})|
  (ActionLabel&{kind:'fullscreen'|'print'})|
  (ActionLabel&{kind:'custom';run:(context:MapExportActionContext)=>void|Promise<void>})
>;
export interface MapExportActionsOptions {
  readonly items:readonly MapExportAction[];
  readonly printTitle?:string;
  readonly onError?:(diagnostic:MapDiagnostic)=>void;
}
export interface MapExportActions {
  readonly items:readonly Readonly<{id:string;kind:MapExportAction['kind'];label:string}>[];
  /** Returns the artifact to the application. It owns the menu, URL and download. */
  invoke(id:string):Promise<MapResult<MapExportArtifact|undefined>>;
  isBusy():boolean;
  destroy():void;
}

const imageTypes={png:'image/png',jpeg:'image/jpeg',webp:'image/webp'} as const;
const supported=new Set<NativeKind|'custom'>(['png','jpeg','webp','pdf','svg','csv','fullscreen','print','custom']);
const fail=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:Object.freeze({code,message,path:'exportActions'})});
const ok=<T>(value:T):MapResult<T>=>({status:'ok',value});
const boundedText=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max;
function own(value:unknown):Record<string,unknown>|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const prototype=Object.getPrototypeOf(value);
  if(prototype!==Object.prototype&&prototype!==null)return;
  const output:Record<string,unknown>=Object.create(null);
  const keys=Reflect.ownKeys(value);
  if(keys.length>12)return;
  for(const key of keys){
    const descriptor=Object.getOwnPropertyDescriptor(value,key);
    if(typeof key!=='string'||!descriptor||!('value' in descriptor))return;
    output[key]=descriptor.value;
  }
  return output;
}
function bitmap(kind:MapExportAction['kind']):kind is BitmapKind{return Object.hasOwn(imageTypes,kind);}
function readActions(value:unknown):MapResult<ReadonlyMap<string,MapExportAction>>{
  if(!Array.isArray(value)||!value.length||value.length>32)return fail('INVALID_EXPORT_ACTIONS','Provide between 1 and 32 export actions.');
  const actions=new Map<string,MapExportAction>();
  for(let index=0;index<value.length;index++){
    const entry=Object.getOwnPropertyDescriptor(value,String(index));
    const row=entry&&'value' in entry?own(entry.value):undefined;
    if(!row||!boundedText(row.id,128)||!boundedText(row.label,256)||actions.has(row.id)||typeof row.kind!=='string'||!supported.has(row.kind as NativeKind|'custom'))return fail('INVALID_EXPORT_ACTION','Export actions need a known kind, a unique ID and a label.');
    const {id,label}=row,kind=row.kind as MapExportAction['kind'];
    const keys=['id','label','kind'];
    let action:MapExportAction;
    if(kind==='custom'){
      keys.push('run');
      if(typeof row.run!=='function')return fail('INVALID_EXPORT_ACTION','Custom export actions need a callback.');
      action={id,label,kind,run:row.run as (context:MapExportActionContext)=>void|Promise<void>};
    }else if(kind==='fullscreen'||kind==='print'){
      action={id,label,kind};
    }else{
      keys.push('fileName');
      if(row.fileName!==undefined&&(!boundedText(row.fileName,180)||/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(row.fileName)))return fail('INVALID_EXPORT_ACTION','Export filenames require a bounded, portable file name.');
      const fileName=row.fileName as string|undefined;
      if(bitmap(kind)||kind==='pdf'){
        keys.push('options');
        const options=row.options===undefined?undefined:own(row.options);
        const fields=kind==='pdf'?['width','height','scale','quality','background','heading','title','description','language']:['width','height','scale','quality','background','heading'];
        if(row.options!==undefined&&(!options||Object.keys(options).some(key=>!fields.includes(key))||Object.values(options).some(item=>item!==undefined&&typeof item!=='number'&&typeof item!=='string')))return fail('INVALID_EXPORT_ACTION','Expected image or PDF options with scalar values.');
        action={id,label,kind,fileName,options:options&&Object.freeze({...options})};
      }else action={id,label,kind,fileName};
    }
    if(Object.keys(row).some(key=>!keys.includes(key)))return fail('INVALID_EXPORT_ACTION','Unexpected field on export action.');
    actions.set(id,Object.freeze(action));
  }
  return ok(actions);
}
function artifact(blob:Blob,action:DownloadLabel,extension:string):MapResult<MapExportArtifact>{
  return ok(Object.freeze({blob,fileName:(action.fileName??'neural-map')+'.'+extension}));
}

/** Configurable export and presentation actions for an application-owned menu. */
export function createMapExportActions(map:MapController,options:MapExportActionsOptions):MapResult<MapExportActions>{
  if(map.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  const config=own(options);
  if(!config||Object.keys(config).some(key=>!['items','printTitle','onError'].includes(key))||
     config.printTitle!==undefined&&!boundedText(config.printTitle,1000)||
     config.onError!==undefined&&typeof config.onError!=='function')return fail('INVALID_EXPORT_ACTIONS','Expected ordered actions and optional print title and error observer.');
  const checked=readActions(config.items);
  if(checked.status==='invalid')return checked;
  const actions=checked.value,onError=config.onError as MapExportActionsOptions['onError'];
  const items=Object.freeze([...actions.values()].map(({id,label,kind})=>Object.freeze({id,label,kind})));
  let destroyed=false,pending:AbortController|undefined,unsubscribe=()=>{};
  let presentation:ReturnType<typeof createMapPresentation>|undefined;
  function report<T>(result:MapResult<T>):MapResult<T>{
    if(result.status==='invalid'&&!destroyed)try{onError?.(result.diagnostic);}catch{/* Observer cannot change the action result. */}
    return result;
  }
  async function execute(action:MapExportAction,signal:AbortSignal):Promise<MapResult<MapExportArtifact|undefined>>{
    if(action.kind==='fullscreen'||action.kind==='print'){
      presentation??=createMapPresentation(map,{printTitle:config!.printTitle as string|undefined});
      if(presentation.status==='invalid')return presentation;
      const owner=presentation.value;
      const result=await (action.kind==='print'?owner.print():owner.getState().fullscreen?owner.exitFullscreen():owner.enterFullscreen());
      return result.status==='invalid'?result:ok(undefined);
    }
    if(action.kind==='custom'){
      await action.run(Object.freeze({map,signal}));
      return ok(undefined);
    }
    switch(action.kind){
      case 'svg':{
        const frame=map.getFrame(),svg=map.exportSvg(),document=map.getElement().ownerDocument,window=document.defaultView;
        if(!window)return fail('EXPORT_SVG_UNAVAILABLE','Exporting the complete scene requires a browser document.');
        const embedded=await inlineRasterSvg(svg,frame,document,window,signal);
        return artifact(new Blob([embedded],{type:'image/svg+xml;charset=utf-8'}),action,'svg');
      }
      case 'csv':return artifact(new Blob([map.exportCsv()],{type:'text/csv;charset=utf-8'}),action,'csv');
      case 'pdf':{
        const result=await exportMapPdf(map,{...action.options,signal});
        return result.status==='invalid'?result:artifact(result.value,action,'pdf');
      }
      case 'png':case 'jpeg':case 'webp':{
        const result=await exportMapImage(map,{...action.options,type:imageTypes[action.kind],signal});
        return result.status==='invalid'?result:artifact(result.value,action,action.kind==='jpeg'?'jpg':action.kind);
      }
      default:return fail('INVALID_EXPORT_ACTION','The action format is unavailable.');
    }
  }
  const owner:MapExportActions={
    items,
    isBusy:()=>pending!==undefined,
    async invoke(id){
      if(destroyed)return fail('EXPORT_ACTIONS_DESTROYED','Export actions were destroyed.');
      if(pending)return fail('EXPORT_ACTION_BUSY','An export action is already running.');
      const action=actions.get(id);
      if(!action)return report(fail('UNKNOWN_EXPORT_ACTION','No export action has that ID.'));
      const abort=new AbortController();
      pending=abort;
      const cancelled=fail('EXPORT_ACTION_CANCELLED','Export action was cancelled.');
      let onAbort=()=>{};
      const cancellation=new Promise<typeof cancelled>(resolve=>{
        onAbort=()=>resolve(cancelled);
        abort.signal.addEventListener('abort',onAbort,{once:true});
      });
      try{
        const result=await Promise.race([execute(action,abort.signal),cancellation]);
        return report(abort.signal.aborted?cancelled:result);
      }catch(error){
        if(abort.signal.aborted)return cancelled;
        if(error instanceof MapRenderError)return report({status:'invalid',diagnostic:error.diagnostic});
        return report(fail('EXPORT_ACTION_FAILED',error instanceof Error?error.message:'Unable to run the export action.'));
      }finally{
        abort.signal.removeEventListener('abort',onAbort);
        pending=undefined;
      }
    },
    destroy(){
      if(destroyed)return;
      destroyed=true;
      pending?.abort();
      if(presentation?.status==='ok')presentation.value.destroy();
      unsubscribe();
    },
  };
  unsubscribe=map.onDestroy(owner.destroy);
  return ok(Object.freeze(owner));
}
