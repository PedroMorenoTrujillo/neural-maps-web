import type {MapFrame,MapResult} from '@neural-maps/core';
import {getMapViewTargets} from './view-registry.js';
import type {MapPointOutput,MapViewTargets} from './view-registry.js';
import {isPointImageResources} from './point-image-resources.js';
import type {PointImageResources} from './point-image-types.js';
import {paintPointCanvas,releasePointCanvas} from './canvas.js';
import {getStableItemPaintScene} from './item-appearance.js';

export interface PointBitmapExportSettings {
  readonly maxPixels?:number;readonly maxEncodedCharacters?:number;
  /** Invoked around each native encoder call. False or a changed owner aborts the entire snapshot. */
  readonly isCurrent?:()=>boolean;
  /** Capture selected/inactive styling without transient pointer or keyboard hover. */
  readonly stableItemStates?:boolean;
}
export interface PointBitmapFragment {
  readonly viewId:string;readonly target:Readonly<{kind:'point';layerId:string}>;
  readonly placement:'after';readonly svg:string;
}
interface ViewSnapshot {readonly id:string;readonly frame:MapFrame;readonly targets:MapViewTargets;readonly outputs:readonly MapPointOutput[];readonly outputCount:number;}
interface OutputSnapshot {
  readonly view:ViewSnapshot;readonly index:number;readonly output:MapPointOutput;readonly canvas:HTMLCanvasElement;
  readonly ids:readonly string[];readonly layerIds:readonly string[];readonly width:number;readonly height:number;
  readonly generation:number;readonly renderer:MapPointOutput['renderer'];
  readonly resources:PointImageResources|undefined;readonly imageRevision:number;
}
class BitmapError extends Error {constructor(readonly code:string,message:string){super(message);}}
function fail(code:string,message:string):never{throw new BitmapError(code,message);}
const active=new WeakSet<HTMLElement>();
const plain=(value:unknown):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return fail('INVALID_POINT_BITMAP_OPTIONS','Expected plain bitmap export settings.');
  const result:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!('value'in descriptor))fail('INVALID_POINT_BITMAP_OPTIONS','Bitmap export settings do not support accessors.');result[key]=descriptor.value;}return result;
};
const positiveInteger=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const crcTable=(()=>{const table=new Uint32Array(256);for(let i=0;i<256;i++){let value=i;for(let bit=0;bit<8;bit++)value=value&1?value>>>1^0xedb88320:value>>>1;table[i]=value>>>0;}return table;})();
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',base64=new Uint8Array(128).fill(255);for(let i=0;i<alphabet.length;i++)base64[alphabet.charCodeAt(i)]=i;
/** Check native Canvas PNG structure without allocating another decoded byte or pixel buffer.
 * This is not a general image decoder/sanitizer: accepted Canvas pixels and the host PNG encoder are trusted. */
function png(uri:unknown,width:number,height:number,remaining:number):string {
  if(typeof uri!=='string'||!uri.startsWith('data:image/png;base64,'))return fail('INVALID_POINT_BITMAP_PNG','The Canvas encoder must return a PNG base64 data URI.');
  if(uri.length>remaining)return fail('POINT_BITMAP_ENCODED_BUDGET','Point bitmaps exceed the aggregate encoded-character budget.');
  const offset=22,length=uri.length-offset;if(!length||length%4)return fail('INVALID_POINT_BITMAP_PNG','PNG base64 length is invalid.');
  const padding=uri.endsWith('==')?2:uri.endsWith('=')?1:0,end=uri.length-padding;
  for(let i=offset;i<end;i++){const code=uri.charCodeAt(i);if(code>=128||base64[code]===255)return fail('INVALID_POINT_BITMAP_PNG','PNG base64 contains invalid characters.');}
  const last=base64[uri.charCodeAt(end-1)]!;if(padding===2&&(last&15)!==0||padding===1&&(last&3)!==0)return fail('INVALID_POINT_BITMAP_PNG','PNG base64 padding is not canonical.');
  const byteLength=length/4*3-padding;let cached=-1,bits=0;
  const at=(index:number)=>{const group=Math.floor(index/3);if(group!==cached){cached=group;const start=offset+group*4;bits=(base64[uri.charCodeAt(start)]!<<18)|(base64[uri.charCodeAt(start+1)]!<<12)|((uri[start+2]==='='?0:base64[uri.charCodeAt(start+2)]!)<<6)|(uri[start+3]==='='?0:base64[uri.charCodeAt(start+3)]!);}return bits>>((2-index%3)*8)&255;};
  const u32=(index:number)=>at(index)*0x1000000+(at(index+1)<<16)+(at(index+2)<<8)+at(index+3);
  if(byteLength<57||[137,80,78,71,13,10,26,10].some((value,index)=>at(index)!==value))return fail('INVALID_POINT_BITMAP_PNG','Canvas output has an invalid PNG signature.');
  let cursor=8,chunks=0,header=false,data=false,dataEnded=false,palette=false,compressed=0,ended=false;
  while(cursor<byteLength){
    if(++chunks>4096)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG exceeds the chunk structure budget.');
    if(byteLength-cursor<12)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG has a truncated chunk.');const size=u32(cursor);if(size>0x7fffffff||size>byteLength-cursor-12)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG chunk exceeds its encoded bounds.');
    const start=cursor+4,payload=cursor+8,finish=payload+size,type=String.fromCharCode(at(start),at(start+1),at(start+2),at(start+3));if(!/^[A-Za-z]{4}$/.test(type)||(at(start+2)&32))return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG chunk type is invalid.');
    let crc=0xffffffff;for(let i=start;i<finish;i++)crc=crcTable[(crc^at(i))&255]!^(crc>>>8);if(((crc^0xffffffff)>>>0)!==u32(finish))return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG checksum is invalid.');
    if(!header&&type!=='IHDR')return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG must begin with IHDR.');if(data&&type!=='IDAT')dataEnded=true;
    if(type==='IHDR'){
      if(header||cursor!==8||size!==13)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG requires one 13-byte IHDR.');header=true;
      const depth=at(payload+8),color=at(payload+9),depths=color===0?[1,2,4,8,16]:color===3?[1,2,4,8]:[2,4,6].includes(color)?[8,16]:[];
      if(u32(payload)!==width||u32(payload+4)!==height||!depths.includes(depth)||at(payload+10)!==0||at(payload+11)!==0||at(payload+12)>1)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG dimensions or header format do not match the accepted bitmap.');
    }else if(type==='PLTE'){if(palette||data||!size||size>768||size%3)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG palette is invalid.');palette=true;
    }else if(type==='IDAT'){if(dataEnded||at(25)===3&&!palette)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG image chunks are invalid.');data=true;compressed+=size;
    }else if(type==='IEND'){if(size||!data||!compressed||finish+4!==byteLength)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG must end after complete image data.');ended=true;
    }else if(['acTL','fcTL','fdAT'].includes(type)||!(at(start)&32))return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG contains an unsupported critical or animation chunk.');
    cursor=finish+4;if(ended)break;
  }
  if(!ended)return fail('INVALID_POINT_BITMAP_PNG','Canvas PNG is missing its final IEND.');return uri;
}
/** Capture committed disposable point outputs, never GPU scratch or source point arrays.
 * Returned fragments use local view pixels: the accepted painter already applied the camera.
 * Budgets bound source pixels/retained encoded text, not browser-internal encoder/cache allocations.
 * A store snapshot is its current revision; no historical native image handles escape this helper. */
export function snapshotPointBitmaps(root:HTMLElement,frame:MapFrame,settings:PointBitmapExportSettings={}):MapResult<readonly PointBitmapFragment[]> {
  let leased=false;
  try{
    const options=plain(settings);if(Object.keys(options).some(key=>!['maxPixels','maxEncodedCharacters','isCurrent','stableItemStates'].includes(key)))fail('INVALID_POINT_BITMAP_OPTIONS','Unknown bitmap export setting.');
    const maxPixels=options.maxPixels??33_554_432,maxCharacters=options.maxEncodedCharacters??32_000_000,current=options.isCurrent;
    if(!positiveInteger(maxPixels)||maxPixels>134_217_728||!positiveInteger(maxCharacters)||maxCharacters>128_000_000||current!==undefined&&typeof current!=='function'||options.stableItemStates!==undefined&&typeof options.stableItemStates!=='boolean')fail('INVALID_POINT_BITMAP_OPTIONS','Expected bounded bitmap budgets and supported capture settings.');
    if(!root||typeof root!=='object'||!frame||frame.schema!=='neural-map-scene/1')fail('INVALID_POINT_BITMAP_FRAME','Expected a registered root and an accepted map frame.');
    if(active.has(root))fail('POINT_BITMAP_EXPORT_BUSY','This map already has an active bitmap snapshot.');active.add(root);leased=true;
    const expected=[{id:'main',frame},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame}))],views:ViewSnapshot[]=[],outputs:OutputSnapshot[]=[],viewIds=new Set<string>(),canvases=new Set<HTMLCanvasElement>(),resources=new Map<PointImageResources,number>();let pixels=0;
    for(const expectedView of expected){
      const {id,frame:viewFrame}=expectedView;if(viewIds.has(id))fail('INVALID_POINT_BITMAP_FRAME','Map view identifiers must be unique.');viewIds.add(id);
      const targets=getMapViewTargets(root,id);if(!targets||targets.frame!==viewFrame)fail('POINT_BITMAP_STALE','The registered view does not belong to the captured map frame.');
      if(!Number.isFinite(viewFrame.width)||viewFrame.width<=0||!Number.isFinite(viewFrame.height)||viewFrame.height<=0||!Array.isArray(targets.pointOutputs)||!Array.isArray(targets.canvases)||targets.canvases.length!==targets.pointOutputs.length)fail('INVALID_POINT_BITMAP_OUTPUT','The accepted view has invalid or incomplete point output metadata.');
      if(targets.pointOutputs.length>32)fail('POINT_BITMAP_OUTPUT_BUDGET','The map exceeds 32 accepted point outputs.');
      const view:ViewSnapshot={id,frame:viewFrame,targets,outputs:targets.pointOutputs,outputCount:targets.pointOutputs.length};views.push(view);const indices=new Map(viewFrame.stack.map((entry,index)=>[entry.target.kind==='point'?entry.target.layerId:undefined,index])),seen=new Set<string>();let last=-1;
      for(let i=0;i<targets.pointOutputs.length;i++){
        if(outputs.length>=32)fail('POINT_BITMAP_OUTPUT_BUDGET','The map exceeds 32 accepted point outputs.');const output=targets.pointOutputs[i];if(!output||output.frame!==viewFrame||!['canvas','webgl'].includes(output.renderer)||!Number.isSafeInteger(output.generation)||output.generation<0||!Array.isArray(output.layerIds)||!output.layerIds.length||output.layerIds.length>4096)fail('INVALID_POINT_BITMAP_OUTPUT','Accepted point output metadata is invalid.');
        const canvas=output.canvas,width=canvas?.width,height=canvas?.height;if(!canvas||canvas.tagName!=='CANVAS'||canvas.ownerDocument!==root.ownerDocument||!targets.canvases.includes(canvas)||typeof canvas.toDataURL!=='function'||!positiveInteger(width)||!positiveInteger(height)||width>8192||height>8192||width*height>16_777_216||canvases.has(canvas))fail('INVALID_POINT_BITMAP_OUTPUT','Accepted point canvases must be distinct bounded outputs owned by this view.');
        pixels+=width*height;if(pixels>maxPixels)fail('POINT_BITMAP_PIXEL_BUDGET','Point bitmaps exceed the aggregate source-pixel budget.');canvases.add(canvas);const ids:string[]=[];let position=last;
        for(let j=0;j<output.layerIds.length;j++){const descriptor=Object.getOwnPropertyDescriptor(output.layerIds,String(j)),id=descriptor&&'value'in descriptor?descriptor.value:undefined,index=typeof id==='string'?indices.get(id):undefined;if(typeof id!=='string'||index===undefined||seen.has(id)||index<=position||j>0&&index!==position+1)fail('INVALID_POINT_BITMAP_OUTPUT','Point batches must contain unique, contiguous layers in the authentic stack order.');ids.push(id);seen.add(id);position=index!;}last=position;
        const owner=output.imageResources,imageRevision=output.imageRevision;if(owner!==undefined){if(!isPointImageResources(owner)||!Number.isSafeInteger(imageRevision)||owner.getState().revision!==imageRevision||resources.has(owner)&&resources.get(owner)!==imageRevision)fail('POINT_BITMAP_STALE','Image resources do not match the accepted point bitmap.');resources.set(owner,imageRevision);}else if(imageRevision!==-1)fail('INVALID_POINT_BITMAP_OUTPUT','Outputs without an image owner require revision -1.');
        outputs.push({view,index:i,output,canvas,ids:Object.freeze(ids),layerIds:output.layerIds,width,height,generation:output.generation,renderer:output.renderer,resources:owner,imageRevision});
      }
    }
    const check=()=>{
      for(const view of views){const actual=getMapViewTargets(root,view.id);if(actual!==view.targets||actual.frame!==view.frame||actual.pointOutputs!==view.outputs||actual.pointOutputs.length!==view.outputCount)fail('POINT_BITMAP_STALE','Accepted view targets changed during bitmap export.');}
      for(const snapshot of outputs){const {output,view,canvas}=snapshot;if(view.outputs[snapshot.index]!==output||output.canvas!==canvas||output.frame!==view.frame||output.renderer!==snapshot.renderer||output.generation!==snapshot.generation||output.layerIds!==snapshot.layerIds||output.layerIds.length!==snapshot.ids.length||output.layerIds.some((id,index)=>id!==snapshot.ids[index])||output.imageResources!==snapshot.resources||output.imageRevision!==snapshot.imageRevision||canvas.width!==snapshot.width||canvas.height!==snapshot.height||!view.targets.canvases.includes(canvas))fail('POINT_BITMAP_STALE','Accepted point output metadata changed during bitmap export.');}
      for(const [owner,revision]of resources)if(owner.getState().revision!==revision)fail('POINT_BITMAP_STALE','Point image resources changed during bitmap export.');
    };
    const guard=()=>{check();if(current){let result:unknown,threw=false;try{result=(current as ()=>boolean)();}catch{threw=true;}check();if(threw)fail('POINT_BITMAP_CURRENT_FAILED','The map ownership callback failed during bitmap export.');if(result!==true)fail('POINT_BITMAP_STALE','The map owner changed during bitmap export.');}};
    const fragments:PointBitmapFragment[]=[];let characters=0;if(!outputs.length)guard();
    for(const snapshot of outputs){guard();let encoded:unknown,threw=false,scratch:HTMLCanvasElement|undefined;try{
      const source=snapshot.output,stable=options.stableItemStates&&source.itemPaintScene?getStableItemPaintScene(snapshot.view.frame):undefined;
      if(stable&&source.itemPaintScene!==stable){
        scratch=root.ownerDocument.createElement('canvas');
        if(!paintPointCanvas(scratch,snapshot.view.frame,source.pixelRatio??1,snapshot.view.id,snapshot.layerIds,source.imageResources,stable)||scratch.width!==snapshot.width||scratch.height!==snapshot.height)fail('POINT_BITMAP_CAPTURE_FAILED','The current point style could not be reproduced for export.');
      }
      encoded=(scratch??snapshot.canvas).toDataURL('image/png');
    }catch{threw=true;}finally{if(scratch)releasePointCanvas(scratch);}guard();if(threw)fail('POINT_BITMAP_CAPTURE_FAILED','The accepted point canvas could not be encoded; check origin-clean image resources.');const uri=png(encoded,snapshot.width,snapshot.height,(maxCharacters as number)-characters);characters+=uri.length;
      fragments.push(Object.freeze({viewId:snapshot.view.id,target:Object.freeze({kind:'point' as const,layerId:snapshot.ids[snapshot.ids.length-1]!}),placement:'after',svg:'<image data-map-point-bitmap="" x="0" y="0" width="'+snapshot.view.frame.width+'" height="'+snapshot.view.frame.height+'" preserveAspectRatio="none" href="'+uri+'"/>'}));
    }
    check();return {status:'ok',value:Object.freeze(fragments)};
  }catch(error){return {status:'invalid',diagnostic:Object.freeze({code:error instanceof BitmapError?error.code:'POINT_BITMAP_CAPTURE_FAILED',message:error instanceof BitmapError?error.message:'Unable to capture accepted point bitmaps.',path:'pointBitmapExport'})};}
  finally{if(leased)active.delete(root);}
}
