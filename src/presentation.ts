import {stylePriority} from './style-priority.js';
import type {MapResult} from '@neural-maps/core';
import type {MapController} from './types.js';
import {inlineRasterSvg} from './raster.js';
import {escapeXml} from './xml.js';
import {bitmapExportSvg} from './bitmap-export-source.js';
import {MapRenderError} from './svg-budget.js';

export interface MapPresentationOptions {readonly printTitle?:string;readonly onError?:(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic'])=>void;}
export interface MapPresentationState {readonly fullscreen:boolean;readonly printing:boolean;readonly busy:boolean;readonly destroyed:boolean;}
export interface MapPresentation {
  enterFullscreen():Promise<MapResult<void>>;exitFullscreen():Promise<MapResult<void>>;
  /** Starts the browser's print dialog in an isolated frame; no popup and no source-map mutations. */
  print():Promise<MapResult<void>>;cancelPrint():void;getState():MapPresentationState;destroy():void;
}
const fail=(code:string,message:string):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'presentation'}}),done=():MapResult<void>=>({status:'ok',value:undefined});
/** Browser presentation is opt-in. Constructing this owner never enters fullscreen or opens printing. */
export function createMapPresentation(controller:MapController,options:MapPresentationOptions={}):MapResult<MapPresentation>{
  if(controller.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  if(!options||typeof options!=='object'||Array.isArray(options)||options.printTitle!==undefined&&(typeof options.printTitle!=='string'||options.printTitle.length>1000)||options.onError!==undefined&&typeof options.onError!=='function')return fail('INVALID_PRESENTATION_OPTIONS','Expected presentation options and a title of at most 1000 characters.');
  const root=controller.getElement(),document=root.ownerDocument,window=document.defaultView;
  if(!window)return fail('PRESENTATION_UNAVAILABLE','Presentation requires a browser document.');
  let printAbort:AbortController|undefined;
  let destroyed=false,busy=false,generation=0,iframe:HTMLIFrameElement|undefined,printTimer:ReturnType<typeof setTimeout>|undefined,removeAfterPrint=()=>{},removeDestroy=()=>{};
  let size:Readonly<{width:number|undefined;height:number|undefined}>|undefined,rootStyle:Readonly<{width:string;height:string;widthPriority:string;heightPriority:string;hadStyle:boolean}>|undefined;
  const report=(code:string,error:unknown):MapResult<never>=>{const result=fail(code,error instanceof Error?error.message:String(error));if(result.status==='invalid')options.onError?.(result.diagnostic);return result;};
  const restoreSize=()=>{if(!size)return;const previous=size;size=undefined;if(rootStyle){if(rootStyle.width)root.style.setProperty('width',rootStyle.width,rootStyle.widthPriority);else root.style.removeProperty('width');if(rootStyle.height)root.style.setProperty('height',rootStyle.height,rootStyle.heightPriority);else root.style.removeProperty('height');if(!rootStyle.hadStyle&&!root.getAttribute('style'))root.removeAttribute('style');}rootStyle=undefined;if(!controller.isDestroyed()){const result=controller.updateOptions(previous);if(result.status==='invalid'&&options.onError)options.onError(result.diagnostic);}};
  const resize=()=>{if(destroyed||document.fullscreenElement!==root||controller.isDestroyed())return;const width=Math.max(64,window.innerWidth||root.clientWidth||800),height=Math.max(64,window.innerHeight||root.clientHeight||500);const result=controller.updateOptions({width,height});if(result.status==='invalid'&&options.onError)options.onError(result.diagnostic);};
  const fullscreenChange=()=>{if(document.fullscreenElement===root){if(destroyed){void document.exitFullscreen?.().catch(()=>{});return;}resize();}else restoreSize();};
  document.addEventListener('fullscreenchange',fullscreenChange);window.addEventListener('resize',resize);
  const cancelPrint=()=>{printAbort?.abort();printAbort=undefined;if(printTimer!==undefined){clearTimeout(printTimer);printTimer=undefined;}removeAfterPrint();removeAfterPrint=()=>{};iframe?.remove();iframe=undefined;};
  const owner:MapPresentation={
    getState:()=>Object.freeze({fullscreen:document.fullscreenElement===root,printing:!!iframe,busy,destroyed}),
    async enterFullscreen(){
      if(destroyed)return fail('PRESENTATION_DESTROYED','Presentation owner was destroyed.');
      if(busy)return fail('PRESENTATION_BUSY','A presentation request is already pending.');
      if(document.fullscreenElement===root)return done();
      if(document.fullscreenElement)return fail('FULLSCREEN_OWNED_ELSEWHERE','Another element owns fullscreen.');
      if(typeof root.requestFullscreen!=='function')return fail('FULLSCREEN_UNAVAILABLE','Fullscreen is unavailable in this browser.');
      const epoch=++generation;busy=true;
      const current=controller.captureState().options;size=Object.freeze({width:current.width,height:current.height});rootStyle={width:root.style.width,height:root.style.height,widthPriority:stylePriority(root.style, 'width')??'',heightPriority:stylePriority(root.style, 'height')??'',hadStyle:root.hasAttribute('style')};
      try{
        // Invoke before any await so the original trusted user activation can be used by the browser.
        const pending=root.requestFullscreen();await pending;
        if(destroyed||epoch!==generation){if(document.fullscreenElement===root)await document.exitFullscreen();restoreSize();return fail('PRESENTATION_DESTROYED','Fullscreen request was cancelled.');}
        root.style.width='100%';root.style.height='100%';resize();return done();
      }catch(error){restoreSize();return report('FULLSCREEN_FAILED',error);}finally{busy=false;}
    },
    async exitFullscreen(){
      if(destroyed)return fail('PRESENTATION_DESTROYED','Presentation owner was destroyed.');
      if(busy)return fail('PRESENTATION_BUSY','A presentation request is already pending.');
      if(document.fullscreenElement!==root){restoreSize();return done();}
      if(typeof document.exitFullscreen!=='function')return fail('FULLSCREEN_UNAVAILABLE','Exiting fullscreen is unavailable in this browser.');
      busy=true;try{await document.exitFullscreen();restoreSize();return done();}catch(error){return report('FULLSCREEN_FAILED',error);}finally{busy=false;}
    },
    async print(){
      if(destroyed)return fail('PRESENTATION_DESTROYED','Presentation owner was destroyed.');
      if(busy||iframe)return fail('PRESENTATION_BUSY','A presentation request is already pending.');
      busy=true;const epoch=++generation;const abort=new AbortController();printAbort=abort;
      try{
        const frame=controller.getFrame(),title=options.printTitle??controller.captureState().options.title??'Neural Maps',svg=await inlineRasterSvg(bitmapExportSvg(controller),frame,document,window as Window&typeof globalThis,abort.signal);
        if(destroyed||epoch!==generation)return fail('PRESENTATION_DESTROYED','Print request was cancelled.');
        const node=document.createElement('iframe');node.setAttribute('title','Print '+title);node.setAttribute('sandbox','allow-same-origin allow-modals');node.setAttribute('aria-hidden','true');node.style.cssText='position:fixed;width:1px;height:1px;left:0;bottom:0;border:0;opacity:0;pointer-events:none';iframe=node;document.body.append(node);
        const printWindow=node.contentWindow,printDocument=node.contentDocument;if(!printWindow||!printDocument||typeof printWindow.print!=='function')throw Error('Browser printing is unavailable.');
        printDocument.open();printDocument.write('<!doctype html><html><head><meta charset="utf-8"><title>'+escapeXml(title)+'</title><style>@page{margin:12mm}html,body{margin:0}svg{display:block;width:100%;height:auto;max-height:95vh;break-inside:avoid}</style></head><body>'+svg+'</body></html>');printDocument.close();
        const after=()=>cancelPrint();printWindow.addEventListener('afterprint',after);removeAfterPrint=()=>printWindow.removeEventListener('afterprint',after);
        // Some browsers return before afterprint. Retain the frame until that event, explicit cancellation or timeout.
        printTimer=setTimeout(cancelPrint,60000);printWindow.focus();printWindow.print();return done();
      }catch(error){
        cancelPrint();
        if(destroyed||epoch!==generation)return fail('PRESENTATION_DESTROYED','Print request was cancelled.');
        if(error instanceof MapRenderError){options.onError?.(error.diagnostic);return {status:'invalid',diagnostic:error.diagnostic};}
        return report('PRINT_FAILED',error);
      }finally{if(printAbort===abort)printAbort=undefined;busy=false;}
    },
    cancelPrint(){generation++;cancelPrint();},
    destroy(){if(destroyed)return;destroyed=true;generation++;cancelPrint();document.removeEventListener('fullscreenchange',fullscreenChange);window.removeEventListener('resize',resize);removeDestroy();restoreSize();if(document.fullscreenElement===root&&typeof document.exitFullscreen==='function')void document.exitFullscreen().catch(error=>{report('FULLSCREEN_FAILED',error);});}
  };
  removeDestroy=controller.onDestroy(()=>owner.destroy());return {status:'ok',value:owner};
}
