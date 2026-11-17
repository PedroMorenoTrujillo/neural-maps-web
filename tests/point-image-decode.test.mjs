import test from 'node:test';import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {inspectPointPng} from '../dist/point-image-png.js';
import {decodePointImage,PointImageDecodeError} from '../dist/point-image-decode.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let i=0;i<8;i++)value=value&1?(value>>>1)^0xedb88320:value>>>1;}return (value^0xffffffff)>>>0;}
const u32=value=>{const bytes=Buffer.alloc(4);bytes.writeUInt32BE(value);return bytes;};
function chunk(type,bytes){const body=Buffer.concat([Buffer.from(type),bytes]);return Buffer.concat([u32(bytes.length),body,u32(crc32(body))]);}
const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.concat([u32(2),u32(3),Buffer.from([8,6,0,0,0])])),chunk('IDAT',deflateSync(Buffer.alloc(27))),chunk('IEND',Buffer.alloc(0))]),info=ok(inspectPointPng(bytes));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function install(t,key,value){const original=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>{if(original)Object.defineProperty(globalThis,key,original);else delete globalThis[key];});}
function bitmap(width=2,height=3){return {width,height,closes:0,close(){this.closes++;}};}
function host(options={}){
  const state={canvases:[],images:[],urls:[],revoked:[],bitmapCalls:[],draws:[],probes:[]};
  class Canvas{
    width=0;height=0;
    getContext(){if(options.noContext)return null;return {drawImage:(image,...args)=>{state.draws.push({canvas:this,image,args});options.onDraw?.(this,image);},getImageData:(...args)=>{state.probes.push({canvas:this,args});if(options.security)throw Object.assign(Error('Tainted'),{name:'SecurityError'});return {data:new Uint8ClampedArray(4)};}};}
  }
  class Image{
    naturalWidth=options.width??2;naturalHeight=options.height??3;crossOrigin='';decoding='';onload=null;onerror=null;removed=[];sources=[];
    constructor(){state.images.push(this);if(options.noDecode)this.decode=undefined;}
    set src(value){this.sources.push(value);options.onSource?.(this,value);if(options.autoLoad)queueMicrotask(()=>this.onload?.());if(options.autoError)queueMicrotask(()=>this.onerror?.());}
    decode(){return options.decode?options.decode(this):Promise.resolve();}
    removeAttribute(name){this.removed.push(name);}
  }
  const view={Blob,URL:{createObjectURL(blob){const url='blob:owned-'+(state.urls.length+1);state.urls.push({url,blob});options.onCreateUrl?.();return url;},revokeObjectURL(url){state.revoked.push(url);options.onRevokeUrl?.();}},Image};
  if(options.bitmapFactory)view.createImageBitmap=function(blob){state.bitmapCalls.push({blob,receiver:this});return options.bitmapFactory(blob);};
  const document={defaultView:view,createElement(name){assert.equal(name,'canvas');const canvas=new Canvas();state.canvases.push(canvas);return canvas;}};
  return {...state,document,view,Canvas};
}
const context=(document,controller=new AbortController())=>({bytes,info,signal:controller.signal,document});

test('own-window ImageBitmap is preferred, checked, origin-probed and disposed exactly once',async t=>{
  let globalCalls=0;install(t,'createImageBitmap',()=>{globalCalls++;throw Error('Wrong realm');});const image=bitmap(),s=host({bitmapFactory:()=>Promise.resolve(image)}),decoded=await decodePointImage(context(s.document));
  assert.strictEqual(decoded.image,image);assert.equal(globalCalls,0);assert.equal(s.bitmapCalls.length,1);assert.strictEqual(s.bitmapCalls[0].receiver,s.view);assert.equal(s.bitmapCalls[0].blob.type,'image/png');assert.deepEqual(new Uint8Array(await s.bitmapCalls[0].blob.arrayBuffer()),new Uint8Array(bytes));assert.equal(s.probes.length,1);assert.deepEqual(s.probes[0].args,[0,0,1,1]);assert.equal(s.canvases.length,1);assert.equal(s.canvases[0].width,0);assert.equal(s.canvases[0].height,0);assert.equal(s.urls.length,0);decoded.dispose();decoded.dispose();assert.equal(image.closes,1);
});

test('global ImageBitmap works with the owning document probe when the window has no bitmap API',async t=>{
  const image=bitmap(),s=host();let receiver;install(t,'createImageBitmap',function(){receiver=this;return Promise.resolve(image);});const decoded=await decodePointImage(context(s.document));assert.strictEqual(receiver,globalThis);assert.strictEqual(decoded.image,image);assert.equal(s.probes.length,1);assert.equal(s.images.length,0);decoded.dispose();assert.equal(image.closes,1);
});

test('a worker-style global bitmap and OffscreenCanvas probe can work without a document',async t=>{
  const image=bitmap(),s=host(),surfaces=[];class Offscreen extends s.Canvas{constructor(width,height){super();this.width=width;this.height=height;surfaces.push(this);}}
  install(t,'OffscreenCanvas',Offscreen);install(t,'createImageBitmap',()=>Promise.resolve(image));const decoded=await decodePointImage(context(undefined));assert.strictEqual(decoded.image,image);assert.equal(surfaces.length,1);assert.equal(surfaces[0].width,0);assert.equal(s.probes.length,1);decoded.dispose();
});

test('mismatched bitmap dimensions fail before probing and always close the bitmap',async()=>{
  const image=bitmap(3,2),s=host({bitmapFactory:()=>Promise.resolve(image)});await assert.rejects(decodePointImage(context(s.document)),{code:'POINT_IMAGE_DIMENSION_MISMATCH'});assert.equal(image.closes,1);assert.equal(s.canvases.length,0);
});

test('SecurityError from the one-pixel probe rejects an origin-unclean bitmap and releases all probe surfaces',async()=>{
  const image=bitmap(),s=host({security:true,bitmapFactory:()=>Promise.resolve(image)});await assert.rejects(decodePointImage(context(s.document)),{code:'POINT_IMAGE_ORIGIN_UNCLEAN'});assert.equal(image.closes,1);assert.equal(s.canvases.length,1);assert.equal(s.canvases[0].width,0);assert.equal(s.canvases[0].height,0);
});

test('abort before decoding performs no native bitmap or canvas work',async()=>{
  const controller=new AbortController();controller.abort();const s=host({bitmapFactory:()=>{throw Error('Must not start');}});await assert.rejects(decodePointImage(context(s.document,controller)),{code:'POINT_IMAGE_CANCELLED'});assert.equal(s.bitmapCalls.length,0);assert.equal(s.canvases.length,0);assert.equal(s.images.length,0);assert.equal(s.urls.length,0);
});

test('a nonabortable bitmap decode stays pending until native settlement then closes its late result',async()=>{
  const controller=new AbortController(),native=deferred(),image=bitmap(),s=host({bitmapFactory:()=>native.promise}),pending=decodePointImage(context(s.document,controller));let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});controller.abort();await Promise.resolve();assert.equal(settled,false);assert.equal(image.closes,0);native.resolve(image);await assert.rejects(pending,{code:'POINT_IMAGE_CANCELLED'});assert.equal(image.closes,1);assert.equal(s.canvases.length,0);
});

test('a native decoder rejection after cancellation settles as cancellation without an unhandled rejection',async()=>{
  const controller=new AbortController(),native=deferred(),s=host({bitmapFactory:()=>native.promise}),pending=decodePointImage(context(s.document,controller));controller.abort();native.reject(Error('Native rejected later'));await assert.rejects(pending,{code:'POINT_IMAGE_CANCELLED'});assert.equal(s.canvases.length,0);
});

test('abort during the probe closes the already resolved bitmap instead of publishing it',async()=>{
  const controller=new AbortController(),image=bitmap(),s=host({bitmapFactory:()=>Promise.resolve(image),onDraw(){controller.abort();}});await assert.rejects(decodePointImage(context(s.document,controller)),{code:'POINT_IMAGE_CANCELLED'});assert.equal(image.closes,1);assert.equal(s.canvases[0].width,0);
});

test('Image fallback uses only an owned PNG Blob URL and copies into a bounded disposable canvas',async t=>{
  install(t,'createImageBitmap',undefined);const s=host(),decoded=await decodePointImage(context(s.document));assert.equal(s.images.length,1);assert.equal(s.images[0].crossOrigin,'anonymous');assert.equal(s.images[0].decoding,'async');assert.deepEqual(s.images[0].sources,['blob:owned-1']);assert.deepEqual(s.images[0].removed,['src']);assert.deepEqual(s.revoked,['blob:owned-1']);assert.equal(s.urls[0].blob.type,'image/png');assert.equal(s.images[0].onload,null);assert.equal(s.images[0].onerror,null);assert.equal(s.canvases.length,2);assert.equal(s.canvases[0].width,0);assert.equal(s.canvases[0].height,0);assert.strictEqual(decoded.image,s.canvases[1]);assert.equal(decoded.image.width,2);assert.equal(decoded.image.height,3);assert.deepEqual(s.draws[1].args,[0,0,2,3]);decoded.dispose();decoded.dispose();assert.equal(decoded.image.width,0);assert.equal(decoded.image.height,0);
});

test('fallback without Image.decode waits for onload and still revokes and clears its source',async t=>{
  install(t,'createImageBitmap',undefined);const s=host({noDecode:true,autoLoad:true}),decoded=await decodePointImage(context(s.document));assert.equal(s.canvases.length,2);assert.deepEqual(s.revoked,['blob:owned-1']);decoded.dispose();
});

test('fallback load errors and dimension mismatches release URLs and create no pixel-copy canvas',async t=>{
  install(t,'createImageBitmap',undefined);const failed=host({noDecode:true,autoError:true});await assert.rejects(decodePointImage(context(failed.document)),{code:'POINT_IMAGE_DECODE_FAILED'});assert.equal(failed.canvases.length,0);assert.deepEqual(failed.revoked,['blob:owned-1']);assert.deepEqual(failed.images[0].removed,['src']);
  const mismatch=host({width:20});await assert.rejects(decodePointImage(context(mismatch.document)),{code:'POINT_IMAGE_DIMENSION_MISMATCH'});assert.equal(mismatch.canvases.length,0);assert.deepEqual(mismatch.revoked,['blob:owned-1']);
});

test('fallback origin-clean failures release the probe and source before any full canvas allocation',async t=>{
  install(t,'createImageBitmap',undefined);const s=host({security:true});await assert.rejects(decodePointImage(context(s.document)),{code:'POINT_IMAGE_ORIGIN_UNCLEAN'});assert.equal(s.canvases.length,1);assert.equal(s.canvases[0].width,0);assert.equal(s.canvases[0].height,0);assert.deepEqual(s.revoked,['blob:owned-1']);
});

test('fallback cancellation interrupts pending image decoding, revokes the URL and ignores late native settlement',async t=>{
  install(t,'createImageBitmap',undefined);const controller=new AbortController(),native=deferred(),s=host({decode:()=>native.promise}),pending=decodePointImage(context(s.document,controller));controller.abort();await assert.rejects(pending,{code:'POINT_IMAGE_CANCELLED'});assert.deepEqual(s.revoked,['blob:owned-1']);assert.deepEqual(s.images[0].removed,['src']);assert.equal(s.canvases.length,0);native.reject(Error('Late image.decode rejection'));await Promise.resolve();assert.equal(s.canvases.length,0);
});

test('fallback abort during pixel copying releases the full canvas rather than returning a stale handle',async t=>{
  install(t,'createImageBitmap',undefined);const controller=new AbortController(),s=host({onDraw(canvas){if(canvas.width===2&&canvas.height===3)controller.abort();}});await assert.rejects(decodePointImage(context(s.document,controller)),{code:'POINT_IMAGE_CANCELLED'});assert.equal(s.canvases.length,2);assert(s.canvases.every(canvas=>canvas.width===0&&canvas.height===0));assert.deepEqual(s.revoked,['blob:owned-1']);
});

test('a cancellation inside URL creation still revokes the URL returned after the abort callback',async t=>{
  install(t,'createImageBitmap',undefined);const controller=new AbortController(),s=host({onCreateUrl(){controller.abort();}});await assert.rejects(decodePointImage(context(s.document,controller)),{code:'POINT_IMAGE_CANCELLED'});assert.deepEqual(s.revoked,['blob:owned-1']);assert.deepEqual(s.images[0].sources,[]);assert.equal(s.canvases.length,0);
});

test('missing browser/worker capabilities and invalid contexts fail explicitly before native decoding',async t=>{
  let calls=0;install(t,'createImageBitmap',()=>{calls++;return Promise.resolve(bitmap());});install(t,'OffscreenCanvas',undefined);await assert.rejects(decodePointImage(context(undefined)),{code:'POINT_IMAGE_DECODE_UNAVAILABLE'});assert.equal(calls,0);
  const s=host({noContext:true,bitmapFactory:()=>Promise.resolve(bitmap())});await assert.rejects(decodePointImage(context(s.document)),{code:'POINT_IMAGE_DECODE_UNAVAILABLE'});assert.equal(s.canvases[0].width,0);
  await assert.rejects(decodePointImage({...context(s.document),info:{...info,width:0}}),{code:'INVALID_POINT_IMAGE_DECODE'});await assert.rejects(decodePointImage({...context(s.document),signal:null}),{code:'INVALID_POINT_IMAGE_DECODE'});
});

test('an incomplete owning-window URL API is not replaced silently with another realm URL allocator',async t=>{
  install(t,'createImageBitmap',undefined);const s=host();s.view.URL={};await assert.rejects(decodePointImage(context(s.document)),{code:'POINT_IMAGE_DECODE_UNAVAILABLE'});assert.equal(s.images.length,0);assert.equal(s.urls.length,0);
});

test('decoder failures carry stable diagnostic code/path and native-close failures do not break idempotent disposal',async()=>{
  const image=bitmap();image.close=function(){this.closes++;throw Error('Native close failed');};const s=host({bitmapFactory:()=>Promise.resolve(image)}),decoded=await decodePointImage(context(s.document));assert.doesNotThrow(()=>decoded.dispose());assert.doesNotThrow(()=>decoded.dispose());assert.equal(image.closes,1);
  const failed=host({bitmapFactory:()=>Promise.reject(Error('Decode failed'))});try{await decodePointImage(context(failed.document));assert.fail('Expected diagnostic');}catch(error){assert(error instanceof PointImageDecodeError);assert.equal(error.code,'POINT_IMAGE_DECODE_FAILED');assert.equal(error.path,'pointImages.decode');}
});
