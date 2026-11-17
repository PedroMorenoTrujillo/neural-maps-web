import type {MapResult} from '@neural-maps/core';

export interface PointPngLimits {
  readonly maxEncodedBytes?:number;readonly maxDimension?:number;readonly maxPixels?:number;
  /** Includes one filter byte per row; validation never allocates this entire buffer. */
  readonly maxInflatedBytes?:number;
}
export interface PointPngSpan {readonly offset:number;readonly length:number;}
export interface PointPngInfo {
  readonly width:number;readonly height:number;readonly colorType:0|2|3|4|6;readonly bitDepth:8;
  readonly rowBytes:number;readonly expectedInflatedBytes:number;
  readonly idat:readonly PointPngSpan[];
  readonly palette:Readonly<PointPngSpan&{readonly entries:number}>|undefined;
  readonly transparency:PointPngSpan|undefined;
}
export interface PointPngValidationOptions {
  readonly signal?:AbortSignal;
  /** The host must implement a complete single zlib-wrapped deflate stream. */
  readonly decompress?:(format:'deflate')=>ReadableWritablePair<Uint8Array,Uint8Array>;
}
interface Limits {readonly maxEncodedBytes:number;readonly maxDimension:number;readonly maxPixels:number;readonly maxInflatedBytes:number;}
interface State {readonly limits:Limits;readonly encodedLength:number;readonly checksum:number;}
const states=new WeakMap<PointPngInfo,State>(),signature=[137,80,78,71,13,10,26,10] as const;
const hardEncoded=16_777_216,hardDimension=8192,hardPixels=33_554_432,hardInflated=hardPixels*4+hardDimension;
class PngError extends Error {constructor(readonly code:string,message:string,readonly path='pointImage.png'){super(message);}}
function fail(code:string,message:string,path?:string):never{throw new PngError(code,message,path);}
const invalid=(error:unknown):MapResult<never>=>({status:'invalid',diagnostic:Object.freeze(error instanceof PngError?{code:error.code,message:error.message,path:error.path}:{code:'INVALID_POINT_PNG',message:'Unable to validate the PNG image.',path:'pointImage.png'})});
function plain(value:unknown,path:string):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return fail('INVALID_POINT_PNG_OPTIONS','Expected a plain PNG options object.',path);const result:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in descriptor))fail('INVALID_POINT_PNG_OPTIONS','PNG options do not support accessors.',path+'.'+key);result[key]=descriptor.value;}return result;}
function configured(raw:PointPngLimits):Limits{
  const o=plain(raw,'pointImage.png.limits');for(const key of Object.keys(o))if(!['maxEncodedBytes','maxDimension','maxPixels','maxInflatedBytes'].includes(key))fail('INVALID_POINT_PNG_OPTIONS','Unknown PNG limit.','pointImage.png.limits.'+key);
  const bounded=(key:string,fallback:number,maximum:number)=>{const value=o[key]===undefined?fallback:o[key];if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1||value>maximum)return fail('INVALID_POINT_PNG_OPTIONS','PNG limits must be bounded positive integers.','pointImage.png.limits.'+key);return value;};
  const maxEncodedBytes=bounded('maxEncodedBytes',1_048_576,hardEncoded),maxDimension=bounded('maxDimension',2048,hardDimension),maxPixels=bounded('maxPixels',1_048_576,hardPixels),maxInflatedBytes=bounded('maxInflatedBytes',maxPixels*4+maxDimension,hardInflated);
  return Object.freeze({maxEncodedBytes,maxDimension,maxPixels,maxInflatedBytes});
}
const crcTable=(()=>{const table=new Uint32Array(256);for(let i=0;i<256;i++){let value=i;for(let bit=0;bit<8;bit++)value=value&1?(value>>>1)^0xedb88320:value>>>1;table[i]=value>>>0;}return table;})();
function crc32(bytes:Uint8Array,start:number,end:number):number{let crc=0xffffffff;for(let i=start;i<end;i++)crc=crcTable[(crc^bytes[i]!)&255]!^(crc>>>8);return (crc^0xffffffff)>>>0;}
const u32=(bytes:Uint8Array,offset:number)=>bytes[offset]!*0x1000000+(bytes[offset+1]!<<16)+(bytes[offset+2]!<<8)+bytes[offset+3]!;
const u16=(bytes:Uint8Array,offset:number)=>(bytes[offset]!<<8)|bytes[offset+1]!;
function inspect(bytes:Uint8Array,limits:Limits):PointPngInfo{
  if(!(bytes instanceof Uint8Array))fail('INVALID_POINT_PNG','Expected an owned byte array.');
  if(bytes.byteLength>limits.maxEncodedBytes)fail('POINT_PNG_ENCODED_BUDGET','PNG encoded bytes exceed the configured budget.');
  if(bytes.length<8||signature.some((value,index)=>bytes[index]!==value))fail('UNSUPPORTED_POINT_IMAGE_FORMAT','Only a static PNG byte stream is supported.');
  let offset=8,count=0,width=0,height=0,colorType:PointPngInfo['colorType']=0,rowBytes=0,expectedInflatedBytes=0,seenHeader=false,seenEnd=false,seenData=false,dataEnded=false,compressedBytes=0;
  let palette:PointPngInfo['palette'],transparency:PointPngSpan|undefined;const idat:PointPngSpan[]=[],metadata=new Set<string>();
  while(offset<bytes.length){
    if(++count>4096)fail('POINT_PNG_CHUNK_BUDGET','PNG exceeds its 4096-chunk structure budget.');
    if(bytes.length-offset<12)fail('INVALID_POINT_PNG_STRUCTURE','PNG chunk header is truncated.');
    const length=u32(bytes,offset);if(length>0x7fffffff||length>bytes.length-offset-12)fail('INVALID_POINT_PNG_STRUCTURE','PNG chunk length exceeds the remaining bounded input.');
    const typeOffset=offset+4,dataOffset=offset+8,end=dataOffset+length,type=String.fromCharCode(bytes[typeOffset]!,bytes[typeOffset+1]!,bytes[typeOffset+2]!,bytes[typeOffset+3]!);
    if(!/^[A-Za-z]{4}$/.test(type)||(bytes[typeOffset+2]!&32))fail('INVALID_POINT_PNG_STRUCTURE','PNG chunk type has invalid or reserved characters.');
    if(crc32(bytes,typeOffset,end)!==u32(bytes,end))fail('INVALID_POINT_PNG_CRC','PNG chunk checksum is invalid.');
    if(!seenHeader&&type!=='IHDR')fail('INVALID_POINT_PNG_STRUCTURE','IHDR must be the first PNG chunk.');
    if(type==='acTL'||type==='fcTL'||type==='fdAT')fail('UNSUPPORTED_POINT_PNG_ANIMATION','Animated PNG is not supported.');
    if(seenData&&type!=='IDAT')dataEnded=true;
    switch(type){
      case 'IHDR':{
        if(seenHeader||length!==13||offset!==8)fail('INVALID_POINT_PNG_STRUCTURE','PNG requires exactly one first 13-byte IHDR chunk.');seenHeader=true;width=u32(bytes,dataOffset);height=u32(bytes,dataOffset+4);
        if(!width||!height||width>limits.maxDimension||height>limits.maxDimension||width*height>limits.maxPixels)fail('POINT_PNG_PIXEL_BUDGET','PNG dimensions exceed the configured side or pixel budget.');
        const rawType=bytes[dataOffset+9]!;if(bytes[dataOffset+8]!==8||![0,2,3,4,6].includes(rawType)||bytes[dataOffset+10]!==0||bytes[dataOffset+11]!==0||bytes[dataOffset+12]!==0)fail('UNSUPPORTED_POINT_PNG_FORMAT','PNG must be eight-bit, noninterlaced and use standard compression/filtering.');
        colorType=rawType as PointPngInfo['colorType'];const channels=colorType===0||colorType===3?1:colorType===2?3:colorType===4?2:4;rowBytes=width*channels;expectedInflatedBytes=(rowBytes+1)*height;
        if(!Number.isSafeInteger(expectedInflatedBytes)||expectedInflatedBytes>limits.maxInflatedBytes)fail('POINT_PNG_INFLATED_BUDGET','PNG scanline bytes exceed the configured decoded-data budget.');break;
      }
      case 'PLTE':{
        if(palette||transparency||seenData||colorType===0||colorType===4||!length||length>768||length%3)fail('INVALID_POINT_PNG_STRUCTURE','PNG palette has invalid placement or length.');palette=Object.freeze({offset:dataOffset,length,entries:length/3});break;
      }
      case 'tRNS':{
        if(transparency||seenData||colorType===4||colorType===6||colorType===0&&(length!==2||u16(bytes,dataOffset)>255)||colorType===2&&(length!==6||u16(bytes,dataOffset)>255||u16(bytes,dataOffset+2)>255||u16(bytes,dataOffset+4)>255)||colorType===3&&(!palette||!length||length>palette.entries))fail('INVALID_POINT_PNG_STRUCTURE','PNG transparency has invalid placement, type or sample values.');transparency=Object.freeze({offset:dataOffset,length});break;
      }
      case 'sRGB':case 'gAMA':case 'cHRM':{
        if(metadata.has(type)||seenData||palette)fail('INVALID_POINT_PNG_STRUCTURE','PNG color metadata must be unique and precede palettes and image data.');metadata.add(type);
        if(type==='sRGB'&&(length!==1||bytes[dataOffset]!>3)||type==='gAMA'&&(length!==4||u32(bytes,dataOffset)===0)||type==='cHRM'&&length!==32)fail('INVALID_POINT_PNG_STRUCTURE','PNG color metadata has invalid length or values.');
        if(type==='cHRM')for(let i=0;i<4;i++){const x=u32(bytes,dataOffset+i*8),y=u32(bytes,dataOffset+i*8+4);if(x>100000||y>100000||x+y>100000)fail('INVALID_POINT_PNG_STRUCTURE','PNG chromaticity coordinates must remain normalized.');}
        break;
      }
      case 'IDAT':{
        if(dataEnded||colorType===3&&!palette)fail('INVALID_POINT_PNG_STRUCTURE','PNG IDAT chunks must be consecutive and follow any required palette.');seenData=true;compressedBytes+=length;idat.push(Object.freeze({offset:dataOffset,length}));break;
      }
      case 'IEND':{
        if(length||!seenData||!compressedBytes||end+4!==bytes.length)fail('INVALID_POINT_PNG_STRUCTURE','PNG must end exactly after an empty IEND following image data.');seenEnd=true;break;
      }
      default:fail('UNSUPPORTED_POINT_PNG_CHUNK','This PNG metadata or extension chunk is not supported: '+type+'.');
    }
    offset=end+4;if(seenEnd)break;
  }
  if(!seenHeader||!seenData||!seenEnd)fail('INVALID_POINT_PNG_STRUCTURE','PNG is missing its header, image data or end chunk.');
  const info:PointPngInfo=Object.freeze({width,height,colorType,bitDepth:8,rowBytes,expectedInflatedBytes,idat:Object.freeze(idat),palette,transparency});
  // This is a mutation check, not authentication; every validation re-inspects the complete bounded input.
  states.set(info,{limits,encodedLength:bytes.length,checksum:crc32(bytes,0,bytes.length)});return info;
}
/** Validate the complete bounded PNG structure before allocating a decoder or pixel buffer. */
export function inspectPointPng(bytes:Uint8Array,limits:PointPngLimits={}):MapResult<PointPngInfo>{try{return {status:'ok',value:inspect(bytes,configured(limits))};}catch(error){return invalid(error);}}
const sameSpan=(a:PointPngSpan|undefined,b:PointPngSpan|undefined)=>a===undefined?b===undefined:!!b&&a.offset===b.offset&&a.length===b.length;
function sameInfo(a:PointPngInfo,b:PointPngInfo):boolean{return a.width===b.width&&a.height===b.height&&a.colorType===b.colorType&&a.rowBytes===b.rowBytes&&a.expectedInflatedBytes===b.expectedInflatedBytes&&sameSpan(a.palette,b.palette)&&sameSpan(a.transparency,b.transparency)&&a.idat.length===b.idat.length&&a.idat.every((span,index)=>sameSpan(span,b.idat[index]));}
const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
/**
 * Stream and discard verified scanlines; only indexed images need two reconstructed rows.
 * The input must remain private to its loading job until this promise settles.
 */
export async function validatePointPngData(bytes:Uint8Array,info:PointPngInfo,options:PointPngValidationOptions={}):Promise<MapResult<PointPngInfo>>{
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined,writer:WritableStreamDefaultWriter<Uint8Array>|undefined,removeAbort=()=>{},cancelled=false;
  let feeding:Promise<void>|undefined,reading:Promise<void>|undefined,completed=false;
  const stopped=()=>new PngError('POINT_PNG_CANCELLED','PNG validation was cancelled.');
  const stopStreams=(reason:unknown)=>{try{void reader?.cancel(reason).catch(()=>{});}catch{}try{void writer?.abort(reason).catch(()=>{});}catch{}};
  const release=()=>{try{reader?.releaseLock();}catch{}try{writer?.releaseLock();}catch{}};
  try{
    const state=states.get(info);if(!state)fail('INVALID_POINT_PNG_INFO','PNG validation requires an inspected owned descriptor.');
    const current=inspect(bytes,state.limits),next=states.get(current)!;if(state.encodedLength!==next.encodedLength||state.checksum!==next.checksum||!sameInfo(info,current))fail('POINT_PNG_SOURCE_CHANGED','PNG bytes changed after inspection.');
    const o=plain(options,'pointImage.png.options');for(const key of Object.keys(o))if(!['signal','decompress'].includes(key))fail('INVALID_POINT_PNG_OPTIONS','Unknown PNG validation option.','pointImage.png.options.'+key);
    if(o.decompress!==undefined&&typeof o.decompress!=='function')fail('INVALID_POINT_PNG_OPTIONS','Expected a decompressor factory.');const signal=options.signal;
    if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))fail('INVALID_POINT_PNG_OPTIONS','Expected an abort signal.');if(signal?.aborted)throw stopped();
    const factory=options.decompress??(()=>{if(typeof globalThis.DecompressionStream!=='function')fail('POINT_PNG_DECOMPRESS_UNAVAILABLE','A bounded deflate stream is required before browser image decoding.');return new globalThis.DecompressionStream('deflate') as ReadableWritablePair<Uint8Array,Uint8Array>;});
    let pair:ReadableWritablePair<Uint8Array,Uint8Array>;try{pair=factory('deflate');reader=pair.readable.getReader();writer=pair.writable.getWriter();}catch(error){if(error instanceof PngError)throw error;fail('POINT_PNG_INFLATE_FAILED','Unable to create the PNG deflate stream.');}
    let rejectAbort:(reason:unknown)=>void=()=>{};const abort=new Promise<never>((_,reject)=>{rejectAbort=reject;});void abort.catch(()=>{});
    if(signal){const listener=()=>{cancelled=true;const reason=stopped();stopStreams(reason);rejectAbort(reason);};signal.addEventListener('abort',listener,{once:true});removeAbort=()=>signal.removeEventListener('abort',listener);if(signal.aborted)listener();}
    // A whole IDAT write can expand before the reader gets control. Bound each native inflater packet.
    feeding=(async()=>{for(const span of current.idat)for(let offset=span.offset;offset<span.offset+span.length;offset+=1024){if(cancelled||signal?.aborted)throw stopped();await writer!.write(bytes.subarray(offset,Math.min(offset+1024,span.offset+span.length)));}await writer!.close();})();void feeding.catch(()=>{});
    reading=(async()=>{
      let total=0,rowOffset=0,rows=0,filter=0;const indexed=current.colorType===3;let prior=indexed?new Uint8Array(current.rowBytes):undefined,row=indexed?new Uint8Array(current.rowBytes):undefined;
      while(true){if(cancelled||signal?.aborted)throw stopped();const result=await reader!.read();if(result.done)break;const chunk=result.value;if(!(chunk instanceof Uint8Array))fail('POINT_PNG_INFLATE_FAILED','The deflate stream returned a non-byte chunk.');
        if(chunk.byteLength>current.expectedInflatedBytes-total)fail('POINT_PNG_INFLATED_BUDGET','PNG deflate output exceeds its exact declared scanline size.');total+=chunk.byteLength;let cursor=0;
        while(cursor<chunk.length){if(rowOffset===0){filter=chunk[cursor++]!;if(filter>4)fail('INVALID_POINT_PNG_FILTER','PNG scanline filters must be between zero and four.');rowOffset=1;if(cursor===chunk.length)continue;}
          const take=Math.min(chunk.length-cursor,current.rowBytes+1-rowOffset);
          if(indexed){for(let j=0;j<take;j++){const i=rowOffset-1+j,encoded=chunk[cursor+j]!,left=i?row![i-1]!:0,up=prior![i]!,upperLeft=i?prior![i-1]!:0,predictor=filter===0?0:filter===1?left:filter===2?up:filter===3?(left+up)>>>1:paeth(left,up,upperLeft);row![i]=(encoded+predictor)&255;if(row![i]!>=current.palette!.entries)fail('INVALID_POINT_PNG_PALETTE_INDEX','PNG pixels reference an entry outside the declared palette.');}}
          cursor+=take;rowOffset+=take;if(rowOffset===current.rowBytes+1){rows++;rowOffset=0;if(indexed){const swap=prior;prior=row;row=swap;}}
        }
      }
      if(total!==current.expectedInflatedBytes||rowOffset!==0||rows!==current.height)fail('INVALID_POINT_PNG_DATA','PNG deflate output is truncated or has incomplete scanlines.');
    })();void reading.catch(()=>{});
    try{await Promise.race([Promise.all([feeding,reading]),abort]);}catch(error){if(error instanceof PngError)throw error;if(cancelled||signal?.aborted)throw stopped();fail('POINT_PNG_INFLATE_FAILED','PNG deflate data is corrupt, truncated or contains trailing compressed data.');}
    if(cancelled||signal?.aborted)throw stopped();completed=true;return {status:'ok',value:info};
  }catch(error){return invalid(error);}
  finally{removeAbort();if(!completed)stopStreams(cancelled?stopped():new Error('PNG validation ended.'));release();if(feeding||reading)void Promise.allSettled([feeding,reading]).then(release);}
}
