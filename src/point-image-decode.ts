import type {DecodedPointImage,PointImageDecodeContext} from './point-image-types.js';

export class PointImageDecodeError extends Error {
  readonly path='pointImages.decode';
  constructor(readonly code:string,message:string,cause?:unknown){super(message,cause===undefined?undefined:{cause});this.name='PointImageDecodeError';}
}
type ImageCanvas=HTMLCanvasElement|OffscreenCanvas;
type ImageContext=CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
interface CanvasSurface {readonly canvas:ImageCanvas;readonly context:ImageContext;}
const cancelled=()=>new PointImageDecodeError('POINT_IMAGE_CANCELLED','Point image decoding was cancelled.');
const unavailable=(message:string)=>new PointImageDecodeError('POINT_IMAGE_DECODE_UNAVAILABLE',message);
function releaseCanvas(canvas:ImageCanvas|undefined):void{if(!canvas)return;try{canvas.width=0;}catch{}try{canvas.height=0;}catch{}}
function closeBitmap(bitmap:ImageBitmap|undefined):void{if(bitmap)try{bitmap.close();}catch{/* A native cleanup failure must not prevent other resource cleanup. */}}
function failure(error:unknown,signal:AbortSignal):PointImageDecodeError{
  if(signal.aborted)return cancelled();if(error instanceof PointImageDecodeError)return error;
  return new PointImageDecodeError(error&&typeof error==='object'&&'name' in error&&error.name==='SecurityError'?'POINT_IMAGE_ORIGIN_UNCLEAN':'POINT_IMAGE_DECODE_FAILED',error&&typeof error==='object'&&'name' in error&&error.name==='SecurityError'?'The point image did not pass the origin-clean pixel probe.':'Unable to decode the validated point image.',error);
}
function dimensions(width:number,height:number,context:PointImageDecodeContext):void{if(width!==context.info.width||height!==context.info.height)throw new PointImageDecodeError('POINT_IMAGE_DIMENSION_MISMATCH','Decoded image dimensions differ from the validated PNG header.');}
/**
 * Default host decoder for already validated private PNG bytes. No network source is accepted.
 * A pending native createImageBitmap job retains this promise until native settlement, even on abort,
 * so its resource store can retain the concurrency slot and buffer reservation until actual cleanup.
 */
export async function decodePointImage(context:PointImageDecodeContext):Promise<DecodedPointImage>{
  const {bytes,info,signal,document}=context;
  if(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function')throw new PointImageDecodeError('INVALID_POINT_IMAGE_DECODE','Expected an owning job abort signal.');
  if(signal.aborted)throw cancelled();
  if(!(bytes instanceof Uint8Array)||!bytes.byteLength||bytes.byteLength>16_777_216||!info||!Number.isSafeInteger(info.width)||!Number.isSafeInteger(info.height)||info.width<1||info.height<1||info.width>8192||info.height>8192||info.width*info.height>33_554_432)throw new PointImageDecodeError('INVALID_POINT_IMAGE_DECODE','Expected bounded private PNG bytes and validated positive dimensions.');
  if(document!==undefined&&(!document||typeof document.createElement!=='function'))throw unavailable('The point image decoder requires a canvas-capable host.');
  const view=document?.defaultView as (Window&typeof globalThis)|null|undefined;
  const Offscreen=typeof view?.OffscreenCanvas==='function'?view.OffscreenCanvas:globalThis.OffscreenCanvas;
  if(!document&&typeof Offscreen!=='function')throw unavailable('A browser canvas or OffscreenCanvas is required for the origin-clean probe.');
  const canvas=(width:number,height:number):CanvasSurface=>{
    let surface:ImageCanvas|undefined;
    try{surface=document?document.createElement('canvas'):new Offscreen(width,height);surface.width=width;surface.height=height;const context=surface.getContext('2d',{willReadFrequently:true}) as ImageContext|null;if(!context)throw unavailable('Canvas2D is unavailable for point image decoding.');return {canvas:surface,context};}
    catch(error){releaseCanvas(surface);if(error instanceof PointImageDecodeError)throw error;throw unavailable('Unable to allocate a point image canvas.');}
  };
  const probe=(image:CanvasImageSource)=>{let surface:CanvasSurface|undefined;try{surface=canvas(1,1);surface.context.drawImage(image,0,0,1,1);surface.context.getImageData(0,0,1,1);}finally{releaseCanvas(surface?.canvas);}};
  const BlobType=typeof view?.Blob==='function'?view.Blob:globalThis.Blob;if(typeof BlobType!=='function')throw unavailable('Blob creation is unavailable for validated point image bytes.');
  let blob:Blob;try{blob=new BlobType([bytes as Uint8Array<ArrayBuffer>],{type:'image/png'});}catch(error){throw new PointImageDecodeError('POINT_IMAGE_DECODE_FAILED','Unable to own the validated PNG byte blob.',error);}
  const bitmapFactory=typeof view?.createImageBitmap==='function'?view.createImageBitmap.bind(view):typeof globalThis.createImageBitmap==='function'?globalThis.createImageBitmap.bind(globalThis):undefined;
  if(bitmapFactory){
    let bitmap:ImageBitmap|undefined,retained=false;
    try{
      if(signal.aborted)throw cancelled();
      // No abort race here: the store waits for real native settlement before releasing its slot.
      bitmap=await bitmapFactory(blob);if(signal.aborted)throw cancelled();if(!bitmap||typeof bitmap.close!=='function')throw new PointImageDecodeError('POINT_IMAGE_DECODE_FAILED','The host bitmap decoder returned an invalid native handle.');dimensions(bitmap.width,bitmap.height,context);probe(bitmap);if(signal.aborted)throw cancelled();
      const result=bitmap;let disposed=false;retained=true;return Object.freeze({image:result,dispose(){if(disposed)return;disposed=true;closeBitmap(result);}});
    }catch(error){throw failure(error,signal);}finally{if(!retained)closeBitmap(bitmap);}
  }
  const ImageType=typeof view?.Image==='function'?view.Image:globalThis.Image;
  const ownUrls=view?.URL??globalThis.URL;
  if(typeof ImageType!=='function'||!ownUrls||typeof ownUrls.createObjectURL!=='function'||typeof ownUrls.revokeObjectURL!=='function')throw unavailable('ImageBitmap and the owned Image/Blob URL fallback are unavailable.');
  let image:HTMLImageElement|undefined,url:string|undefined,inputReleased=false,output:ImageCanvas|undefined,retained=false,removeAbort=()=>{};
  const cleanupInput=()=>{if(!inputReleased){inputReleased=true;if(image){image.onload=null;image.onerror=null;try{image.removeAttribute('src');}catch{try{image.src='';}catch{}}}}if(url!==undefined){const owned=url;url=undefined;try{ownUrls.revokeObjectURL(owned);}catch{}}};
  try{
    if(signal.aborted)throw cancelled();image=new ImageType();image.crossOrigin='anonymous';image.decoding='async';
    let resolveLoaded:()=>void=()=>{},rejectLoaded:(error:unknown)=>void=()=>{};const loaded=new Promise<void>((resolve,reject)=>{resolveLoaded=resolve;rejectLoaded=reject;});void loaded.catch(()=>{});
    image.onload=()=>resolveLoaded();image.onerror=()=>rejectLoaded(new PointImageDecodeError('POINT_IMAGE_DECODE_FAILED','The owned PNG image failed to load.'));
    let rejectAbort:(error:unknown)=>void=()=>{};const abort=new Promise<never>((_,reject)=>{rejectAbort=reject;});void abort.catch(()=>{});
    const onAbort=()=>{cleanupInput();rejectAbort(cancelled());};signal.addEventListener('abort',onAbort,{once:true});removeAbort=()=>signal.removeEventListener('abort',onAbort);
    if(signal.aborted)throw cancelled();url=ownUrls.createObjectURL(blob);if(signal.aborted)throw cancelled();image.src=url;if(signal.aborted)throw cancelled();
    let decoded:Promise<void>|undefined;if(typeof image.decode==='function'){try{decoded=Promise.resolve(image.decode());}catch(error){throw new PointImageDecodeError('POINT_IMAGE_DECODE_FAILED','The owned image decoder failed.',error);}void decoded.catch(()=>{});}
    await Promise.race([decoded===undefined?loaded:Promise.race([loaded,decoded]),abort]);if(signal.aborted)throw cancelled();dimensions(image.naturalWidth,image.naturalHeight,context);probe(image);if(signal.aborted)throw cancelled();
    const target=canvas(info.width,info.height);output=target.canvas;target.context.drawImage(image,0,0,info.width,info.height);if(signal.aborted)throw cancelled();cleanupInput();if(signal.aborted)throw cancelled();
    const result=output;let disposed=false;retained=true;return Object.freeze({image:result,dispose(){if(disposed)return;disposed=true;releaseCanvas(result);}});
  }catch(error){throw failure(error,signal);}finally{removeAbort();cleanupInput();if(!retained)releaseCanvas(output);}
}
