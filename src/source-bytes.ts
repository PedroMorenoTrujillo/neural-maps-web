export class SourceByteLimitError extends Error {}

export function withSourceAbort<T>(work:Promise<T>,signal?:AbortSignal,disposeLate?:(value:T)=>void):Promise<T>{
  if(!signal)return work;
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(new Error('Source acquisition cancelled.'));};
    work.then(value=>{
      signal.removeEventListener('abort',abort);
      if(signal.aborted){try{disposeLate?.(value);}catch{/* Cleanup cannot replace cancellation. */}abort();return;}
      resolve(value);
    },error=>{
      signal.removeEventListener('abort',abort);reject(error);
    });
    if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
  });
}

export function cancelSourceBytes(body:ReadableStream<Uint8Array>|null):void{
  if(body&&!body.locked)void body.cancel().catch(()=>{});
}

export async function readSourceBytes(
  body:ReadableStream<Uint8Array>,maxBytes:number,signal?:AbortSignal,onProgress?:(size:number)=>void,
):Promise<Uint8Array<ArrayBuffer>>{
  const reader=body.getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  let bytes=new Uint8Array(0),size=0,completed=false;
  signal?.addEventListener('abort',cancel,{once:true});
  try{
    while(!signal?.aborted){
      const next=await withSourceAbort(reader.read(),signal);
      if(signal?.aborted)break;
      if(next.done){completed=true;return bytes.subarray(0,size);}
      if(!ArrayBuffer.isView(next.value)||Object.prototype.toString.call(next.value)!=='[object Uint8Array]'){
        throw new TypeError('Source response must contain bytes.');
      }
      const length=next.value.byteLength;
      if(length===0)continue;
      const end=size+length;
      if(end>maxBytes)throw new SourceByteLimitError();
      if(end>bytes.byteLength){
        const capacity=Math.min(maxBytes,Math.max(end,32_768,bytes.byteLength*2));
        const grown=new Uint8Array(capacity);
        grown.set(bytes.subarray(0,size));
        bytes=grown;
      }
      bytes.set(next.value,size);
      size=end;
      onProgress?.(size);
    }
    throw new Error('Source acquisition cancelled.');
  }finally{
    signal?.removeEventListener('abort',cancel);
    if(!completed)cancel();
    reader.releaseLock();
  }
}
