import type {MapFrame,MapResult} from '@neural-maps/core';
import type {MapController} from './types.js';
import {inlineRasterSvg} from './raster.js';
import {bitmapExportSvg} from './bitmap-export-source.js';
import {MapRenderError} from './svg-budget.js';
import {getFrameMapAppearance} from './appearance.js';

export interface MapImageExportOptions {
  readonly type?:'image/png'|'image/jpeg'|'image/webp';
  /** Logical output size. A single dimension keeps the current map's aspect ratio. */
  readonly width?:number;readonly height?:number;readonly scale?:number;
  readonly quality?:number;readonly background?:string;
  /** Draws a literal heading in a reserved strip above the map. */
  readonly heading?:string;
  /** Cancels decoding, raster preparation or browser encoding. */
  readonly signal?:AbortSignal;
}
export interface MapImageExportPlan {
  readonly type:'image/png'|'image/jpeg'|'image/webp';readonly width:number;readonly height:number;
  readonly x:number;readonly y:number;readonly drawWidth:number;readonly drawHeight:number;
  readonly quality:number;readonly background:string;
  readonly heading?:string;readonly headingHeight?:number;
}
const fail=(code:string,message:string):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'imageExport'}});
const ok=<T>(value:T):MapResult<T>=>({status:'ok',value});
/** Output is bounded to the same 16-megapixel / 8192-side budget as the live Canvas renderer. */
export function planMapImageExport(frame:Pick<MapFrame,'width'|'height'>,options:MapImageExportOptions={}):MapResult<MapImageExportPlan>{
  if(!frame||!Number.isFinite(frame.width)||!Number.isFinite(frame.height)||frame.width<=0||frame.height<=0)return fail('INVALID_EXPORT_FRAME','Expected a finite, positive map size.');
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_IMAGE_EXPORT','Expected image export options.');
  const type=options.type??'image/png',scale=options.scale??2,quality=options.quality??.92;
  if(!['image/png','image/jpeg','image/webp'].includes(type))return fail('INVALID_IMAGE_TYPE','Expected PNG, JPEG or WebP.');
  if(!Number.isFinite(scale)||scale<=0||scale>16||!Number.isFinite(quality)||quality<0||quality>1)return fail('INVALID_IMAGE_EXPORT','Scale must be greater than zero and at most 16; quality must be between zero and one.');
  for(const size of [options.width,options.height])if(size!==undefined&&(!Number.isFinite(size)||size<=0))return fail('INVALID_IMAGE_SIZE','Output dimensions must be finite and positive.');
  const logicalWidth=options.width??(options.height===undefined?frame.width:options.height*frame.width/frame.height),logicalHeight=options.height??logicalWidth*frame.height/frame.width;
  const width=Math.round(logicalWidth*scale),height=Math.round(logicalHeight*scale);
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>8192||height>8192||width*height>16_777_216)return fail('IMAGE_EXPORT_BUDGET','Output must fit 8192 pixels per side and 16,777,216 total pixels.');
  const background=options.background??(type==='image/jpeg'?'#ffffff':'transparent');
  if(typeof background!=='string'||!(background==='transparent'||/^#[\da-f]{6}$/i.test(background))||type==='image/jpeg'&&background==='transparent')return fail('INVALID_IMAGE_BACKGROUND','Background must be a six-digit hex color; PNG/WebP also accept transparent.');
  const heading=options.heading;
  if(heading!==undefined&&(typeof heading!=='string'||!heading.trim()||heading.length>256||/[\r\n]/.test(heading)))return fail('INVALID_IMAGE_HEADING','Expected a nonempty, single-line export heading of at most 256 characters.');
  const headingHeight=heading===undefined?0:Math.max(1,Math.round(32*scale));
  if(headingHeight>height/2||headingHeight>width)return fail('INVALID_IMAGE_HEADING','Output is too small to include a heading.');
  const mapHeight=height-headingHeight;
  const ratio=Math.min(width/frame.width,mapHeight/frame.height),drawWidth=frame.width*ratio,drawHeight=frame.height*ratio;
  return ok(Object.freeze({
    type,width,height,x:(width-drawWidth)/2,y:headingHeight+(mapHeight-drawHeight)/2,
    drawWidth,drawHeight,quality,background,
    ...(heading===undefined?{}:{heading,headingHeight}),
  }));
}

/** Rasterizes a captured complete SVG, including insets, labels, annotations and current legend pages. */
export async function exportMapImage(controller:MapController,options:MapImageExportOptions={}):Promise<MapResult<Blob>>{
  if(controller.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  const frame=controller.getFrame(),planned=planMapImageExport(frame,options);if(planned.status==='invalid')return planned;
  const plan=planned.value,root=controller.getElement(),document=root.ownerDocument,window=document.defaultView;
  const headingAppearance=plan.heading===undefined?undefined:getFrameMapAppearance(frame,controller.captureState().options);
  if(!window)return fail('IMAGE_EXPORT_UNAVAILABLE','Image export requires a browser document.');
  let canvas:HTMLCanvasElement|undefined,image:HTMLImageElement|undefined,url:string|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  const rasterAbort=new AbortController();
  let remove=()=>{},cancelled:'MAP_DESTROYED'|'IMAGE_EXPORT_CANCELLED'|undefined,rejectCancellation:(error:Error)=>void=()=>{};
  const cancellation=new Promise<never>((_,reject)=>{rejectCancellation=reject;});
  // Attach a rejection observer before registering destruction; a synchronous callback is allowed.
  void cancellation.catch(()=>{});
  const signal=options.signal;
  const cancel=(code:NonNullable<typeof cancelled>,message:string)=>{
    if(cancelled)return;
    cancelled=code;
    const error=Error(message);
    rasterAbort.abort(error);
    rejectCancellation(error);
  };
  const abort=()=>cancel('IMAGE_EXPORT_CANCELLED','Image export was cancelled.');
  if(signal!==undefined&&(!signal||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'||typeof signal.aborted!=='boolean'))return fail('INVALID_IMAGE_EXPORT','Expected an AbortSignal.');
  if(signal?.aborted)return fail('IMAGE_EXPORT_CANCELLED','Image export was cancelled.');
  signal?.addEventListener('abort',abort,{once:true});
  remove=controller.onDestroy(()=>cancel('MAP_DESTROYED','Map was destroyed during export.'));
  try{
    const originalSvg=bitmapExportSvg(controller);
    const svg=await inlineRasterSvg(originalSvg,frame,document,window as Window&typeof globalThis,rasterAbort.signal);
    if(cancelled)throw rasterAbort.signal.reason;
    const objectUrls=window.URL??URL;
    url=objectUrls.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    image=new (window as Window&typeof globalThis).Image();image.src=url;
    await Promise.race([image.decode(),cancellation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('SVG image decoding timed out.')),15000);})]);
    if(cancelled)throw rasterAbort.signal.reason;
    canvas=document.createElement('canvas');canvas.width=plan.width;canvas.height=plan.height;
    const context=canvas.getContext('2d');if(!context)throw Error('Canvas export is unavailable.');
    if(plan.background!=='transparent'){context.fillStyle=plan.background;context.fillRect(0,0,plan.width,plan.height);}
    context.drawImage(image,plan.x,plan.y,plan.drawWidth,plan.drawHeight);
    if(plan.heading!==undefined&&headingAppearance){
      const height=plan.headingHeight!,padding=height*.35;
      context.fillStyle=headingAppearance.surface;
      context.fillRect(0,0,plan.width,height);
      context.fillStyle=headingAppearance.textColor;
      context.textBaseline='middle';
      context.font='600 '+Math.max(1,height/2)+'px '+headingAppearance.fontFamily;
      context.fillText(plan.heading,padding,height/2,plan.width-padding*2);
    }
    const blob=await Promise.race([new Promise<Blob>((resolve,reject)=>canvas!.toBlob(value=>value?resolve(value):reject(Error('Image encoding failed.')),plan.type,plan.quality)),cancellation]);
    if(blob.type!==plan.type)return fail('IMAGE_TYPE_UNSUPPORTED','The browser did not encode the requested image format.');
    return ok(blob);
  }catch(error){if(!cancelled&&error instanceof MapRenderError)return {status:'invalid',diagnostic:error.diagnostic};return fail(cancelled??'IMAGE_EXPORT_FAILED',error instanceof Error?error.message:'Image export failed.');}
  finally{remove();signal?.removeEventListener('abort',abort);if(timer!==undefined)clearTimeout(timer);if(image)image.removeAttribute('src');if(url)(window.URL??URL).revokeObjectURL(url);if(canvas){canvas.width=0;canvas.height=0;}}
}

export interface MapPdfExportOptions extends Omit<MapImageExportOptions,'type'> {
  readonly title?:string;
  /** Alternative text for the map figure. Defaults to the map description or title. */
  readonly description?:string;
  /** Optional language tag for readers of the document. */
  readonly language?:string;
}
/** One raster page with a Unicode title and a tagged map figure. */
export async function exportMapPdf(controller:MapController,options:MapPdfExportOptions={}):Promise<MapResult<Blob>>{
  if(!options||typeof options!=='object'||Array.isArray(options))return fail('INVALID_PDF_EXPORT','Expected PDF export options.');
  if(options.title!==undefined&&(typeof options.title!=='string'||options.title.length>1000)||options.description!==undefined&&
     (typeof options.description!=='string'||!options.description.trim()||options.description.length>1000)){
    return fail('INVALID_PDF_EXPORT','Expected title and alternative text of at most 1000 characters.');
  }
  const language=options.language;
  if(language!==undefined&&(typeof language!=='string'||language.length>60||!/^([A-Za-z]{2,8})(-[A-Za-z0-9]{1,8})*$/.test(language))){
    return fail('INVALID_PDF_EXPORT','Expected a language tag, such as en or es-ES.');
  }
  if(controller.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  const frame=controller.getFrame(),plan=planMapImageExport(frame,{...options,type:'image/jpeg'});
  if(plan.status==='invalid')return plan;
  const current=controller.captureState().options,title=options.title??current.title??'Neural Maps',scale=options.scale??2;
  const description=options.description??(current.description?.trim()||frame.source?.attribution?.trim()||title||'Neural Maps');
  const image=await exportMapImage(controller,{...options,type:'image/jpeg'});
  if(image.status==='invalid')return image;
  const bytes=new Uint8Array(await image.value.arrayBuffer());
  if(options.signal?.aborted)return fail('IMAGE_EXPORT_CANCELLED','PDF export was cancelled.');
  if(controller.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed during export.');
  return ok(encodeRasterPdf(bytes,plan.value.width,plan.value.height,{title,description,language},scale));
}
function pdfUnicode(text:string):string{
  let hex='feff';
  for(let index=0;index<text.length;index++)hex+=text.charCodeAt(index).toString(16).padStart(4,'0');
  return '<'+hex+'>';
}
function encodeRasterPdf(
  jpeg:Uint8Array,width:number,height:number,metadata:Readonly<{title:string;description:string;language?:string}>,scale:number,
):Blob{
  const encoder=new TextEncoder(),chunks:Uint8Array[]=[],offsets:number[]=[0];let length=0;
  const write=(part:string|Uint8Array)=>{
    const bytes=typeof part==='string'?encoder.encode(part):part;
    chunks.push(bytes);
    length+=bytes.byteLength;
  };
  const object=(id:number,text:string)=>{
    offsets[id]=length;
    write(id+' 0 obj\n'+text+'\nendobj\n');
  };
  // Pixels map to 72/96 points. Scale sets raster resolution.
  const pageWidth=width/scale*.75,pageHeight=height/scale*.75;
  const lang=metadata.language?' /Lang ('+metadata.language+')':'';
  write('%PDF-1.4\n%Neural Maps\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R /MarkInfo << /Marked true >> /StructTreeRoot 7 0 R'+lang+' >>');
  object(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /StructParents 0 /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4]=length;
  write(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  write(jpeg);
  write('\nendstream\nendobj\n');
  const command=`/Figure <</MCID 0>> BDC\nq\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\nEMC\n`;
  object(5,`<< /Length ${encoder.encode(command).length} >>\nstream\n${command}endstream`);
  object(6,`<< /Title ${pdfUnicode(metadata.title)} /Producer (Neural Maps) >>`);
  // MCID 0 belongs to the single figure on the page, with accessible alternative text.
  object(7,'<< /Type /StructTreeRoot /K [8 0 R] /ParentTree << /Nums [0 [8 0 R]] >> /ParentTreeNextKey 1 >>');
  object(8,`<< /Type /StructElem /S /Figure /P 7 0 R /Pg 3 0 R /K 0 /Alt ${pdfUnicode(metadata.description)} >>`);
  const xref=length,size=offsets.length;
  write("xref\n0 "+size+"\n0000000000 65535 f \n");
  for(let id=1;id<size;id++)write(String(offsets[id]).padStart(10,'0')+' 00000 n \n');
  write(`trailer\n<< /Size ${size} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const result=new Uint8Array(length);
  let cursor=0;
  for(const chunk of chunks){
    result.set(chunk,cursor);
    cursor+=chunk.length;
  }
  return new Blob([result],{type:'application/pdf'});
}
