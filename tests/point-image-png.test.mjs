import test from 'node:test';import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {inspectPointPng,validatePointPngData} from '../dist/point-image-png.js';
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=value&1?(value>>>1)^0xedb88320:value>>>1;}return (value^0xffffffff)>>>0;}
const u32=value=>{const out=Buffer.alloc(4);out.writeUInt32BE(value);return out;};
function chunk(type,data=Buffer.alloc(0)){const body=Buffer.concat([Buffer.from(type),Buffer.from(data)]);return Buffer.concat([u32(data.length),body,u32(crc32(body))]);}
function header({width=2,height=2,colorType=6,bitDepth=8,compression=0,filter=0,interlace=0}={}){return chunk('IHDR',Buffer.concat([u32(width),u32(height),Buffer.from([bitDepth,colorType,compression,filter,interlace])]));}
function png(options={}){
  const {width=2,height=2,colorType=6,before=[],after=[],split=false}=options,channels=({0:1,2:3,3:1,4:2,6:4})[colorType]??4;
  const raw=options.raw??Buffer.alloc((width*channels+1)*height),compressed=options.compressed??deflateSync(raw),idat=split?[chunk('IDAT',compressed.subarray(0,3)),chunk('IDAT'),chunk('IDAT',compressed.subarray(3))]:[chunk('IDAT',compressed)];
  return Buffer.concat([signature,header(options),...before,...idat,...after,chunk('IEND')]);
}
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.code+': '+result.diagnostic?.message);return result.value;};
const inspect=(bytes,limits)=>ok(inspectPointPng(bytes,limits));
const validate=async(bytes,options)=>ok(await validatePointPngData(bytes,inspect(bytes),options));
const palette=()=>chunk('PLTE',Buffer.from([0,0,0,255,255,255]));

function trackedNative(counts){return ()=>{const native=new DecompressionStream('deflate'),reader=native.readable.getReader(),writer=native.writable.getWriter();return {readable:{getReader:()=>({read:()=>reader.read(),cancel:reason=>{counts.cancel++;return reader.cancel(reason);},releaseLock:()=>{counts.readerRelease++;reader.releaseLock();}})},writable:{getWriter:()=>({write:bytes=>{counts.sizes?.push(bytes.byteLength);return writer.write(bytes);},close:()=>writer.close(),abort:reason=>{counts.abort++;return writer.abort(reason);},releaseLock:()=>{counts.writerRelease++;writer.releaseLock();}})}};};}

test('static eight-bit PNG color types are inspected without source-buffer retention and validated through split IDAT streams',async()=>{
  assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
  for(const colorType of [0,2,3,4,6]){
    const bytes=png({colorType,before:colorType===3?[palette(),chunk('tRNS',Buffer.from([0,255]))]:[],split:true}),info=inspect(bytes);
    assert.equal(info.width,2);assert.equal(info.height,2);assert.equal(info.colorType,colorType);assert.equal(info.bitDepth,8);assert.equal(info.idat.length,3);assert.equal(info.expectedInflatedBytes,(info.rowBytes+1)*2);assert(Object.isFrozen(info));assert(Object.isFrozen(info.idat));assert(Object.isFrozen(info.idat[0]));assert(!Object.values(info).some(value=>value===bytes));
    assert.strictEqual(ok(await validatePointPngData(bytes,info)),info);assert.strictEqual(ok(await validatePointPngData(new Uint8Array(bytes),info)),info);
  }
});

test('source color metadata is bounded, uniquely placed and contains no compressed ancillary payloads',async()=>{
  const chromaticity=Buffer.concat([31270,32900,64000,33000,30000,60000,15000,6000].map(u32)),bytes=png({before:[chunk('gAMA',u32(45455)),chunk('cHRM',chromaticity),chunk('sRGB',Buffer.from([0]))]});await validate(bytes);
  for(const before of [[chunk('gAMA',u32(0))],[chunk('gAMA',u32(45455)),chunk('gAMA',u32(45455))],[chunk('sRGB',Buffer.from([4]))],[chunk('sRGB',Buffer.alloc(2))],[chunk('cHRM',Buffer.alloc(31))],[chunk('cHRM',Buffer.concat([100001,0,0,0,0,0,0,0].map(u32)))]])assert.equal(inspectPointPng(png({before})).status,'invalid');
  assert.equal(inspectPointPng(png({before:[palette(),chunk('sRGB',Buffer.from([0]))]})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  for(const type of ['iCCP','zTXt','iTXt','tEXt','eXIf','pHYs'])assert.equal(inspectPointPng(png({before:[chunk(type,Buffer.from([0,1,2]))]})).diagnostic.code,'UNSUPPORTED_POINT_PNG_CHUNK');
});

test('PNG signature, CRC, chunk lengths, reserved chunk bits and exact file termination are enforced',()=>{
  const bytes=png(),badCrc=Buffer.from(bytes);badCrc[20]^=1;assert.equal(inspectPointPng(badCrc).diagnostic.code,'INVALID_POINT_PNG_CRC');
  for(const input of [Buffer.from('<svg><script/></svg>'),Buffer.from([255,216,255,217]),Buffer.from('GIF89a'),Buffer.alloc(0)])assert.equal(inspectPointPng(input).diagnostic.code,'UNSUPPORTED_POINT_IMAGE_FORMAT');
  const length=Buffer.from(bytes);length.writeUInt32BE(0xffffffff,8);assert.equal(inspectPointPng(length).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  assert.equal(inspectPointPng(bytes.subarray(0,bytes.length-1)).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');assert.equal(inspectPointPng(Buffer.concat([bytes,Buffer.from([0])])).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  assert.equal(inspectPointPng(Buffer.concat([signature,chunk('ABcD'),header(),chunk('IDAT',deflateSync(Buffer.alloc(18))),chunk('IEND')])).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  assert.equal(inspectPointPng(Buffer.concat([signature,chunk('IDAT',Buffer.alloc(1)),header(),chunk('IEND')])).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
});

test('dimension, pixel, encoded, inflated and structure-count budgets reject data before a decoder is created',()=>{
  assert.equal(inspectPointPng(png({width:2049,height:1})).diagnostic.code,'POINT_PNG_PIXEL_BUDGET');assert.equal(inspectPointPng(png({width:1025,height:1024})).diagnostic.code,'POINT_PNG_PIXEL_BUDGET');
  assert.equal(inspectPointPng(png({width:0,height:1,raw:Buffer.from([0])})).diagnostic.code,'POINT_PNG_PIXEL_BUDGET');
  assert.equal(inspectPointPng(new Uint8Array(1_048_577)).diagnostic.code,'POINT_PNG_ENCODED_BUDGET');
  assert.equal(inspectPointPng(png(),{maxInflatedBytes:1}).diagnostic.code,'POINT_PNG_INFLATED_BUDGET');
  const many=Buffer.concat([signature,header({width:1,height:1}),...Array.from({length:4096},()=>chunk('IDAT')),chunk('IDAT',deflateSync(Buffer.alloc(5))),chunk('IEND')]);assert.equal(inspectPointPng(many).diagnostic.code,'POINT_PNG_CHUNK_BUDGET');
  const huge=Buffer.concat([signature,header({width:0xffffffff,height:0xffffffff}),chunk('IDAT',deflateSync(Buffer.from([0]))),chunk('IEND')]);assert.equal(inspectPointPng(huge).diagnostic.code,'POINT_PNG_PIXEL_BUDGET');
  for(const limits of [{maxEncodedBytes:0},{maxEncodedBytes:NaN},{maxDimension:8193},{maxPixels:33_554_433},{maxPixels:null},{maxInflatedBytes:134_225_921},{maxEncodedBytes:16_777_217},{extra:1}])assert.equal(inspectPointPng(png(),limits).diagnostic.code,'INVALID_POINT_PNG_OPTIONS');
});

test('unsupported bit depths, interlacing, animation and structural reordering fail explicitly',()=>{
  for(const options of [{bitDepth:1},{bitDepth:16},{interlace:1},{compression:1},{filter:1},{colorType:1}])assert.equal(inspectPointPng(png(options)).diagnostic.code,'UNSUPPORTED_POINT_PNG_FORMAT');
  for(const type of ['acTL','fcTL','fdAT'])assert.equal(inspectPointPng(png({before:[chunk(type)]})).diagnostic.code,'UNSUPPORTED_POINT_PNG_ANIMATION');
  assert.equal(inspectPointPng(png({before:[header()]})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');assert.equal(inspectPointPng(png({after:[palette()]})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  assert.equal(inspectPointPng(png({after:[chunk('gAMA',u32(45455)),chunk('IDAT',Buffer.from([0]))]})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  assert.equal(inspectPointPng(Buffer.concat([signature,header(),chunk('IEND')])).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
});

test('palette and transparency placement, sizes and eight-bit sample ranges are validated',async()=>{
  assert.equal(inspectPointPng(png({colorType:3})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  for(const before of [[chunk('PLTE',Buffer.alloc(0))],[chunk('PLTE',Buffer.alloc(2))],[chunk('PLTE',Buffer.alloc(771))],[palette(),palette()],[chunk('tRNS',Buffer.from([0])),palette()],[palette(),chunk('tRNS',Buffer.alloc(3))]])assert.equal(inspectPointPng(png({colorType:3,before})).status,'invalid');
  assert.equal(inspectPointPng(png({colorType:0,before:[palette()]})).status,'invalid');assert.equal(inspectPointPng(png({colorType:6,before:[chunk('tRNS',Buffer.from([0,0]))]})).status,'invalid');
  assert.equal(inspectPointPng(png({colorType:0,before:[chunk('tRNS',Buffer.from([1,0]))]})).status,'invalid');
  assert.equal(inspectPointPng(png({colorType:2,before:[chunk('tRNS',Buffer.from([0,0,0,0,0,0])),palette()]})).diagnostic.code,'INVALID_POINT_PNG_STRUCTURE');
  await validate(png({colorType:0,before:[chunk('tRNS',Buffer.from([0,255]))]}));await validate(png({colorType:2,before:[palette(),chunk('tRNS',Buffer.from([0,0,0,128,0,255]))]}));
});

test('all five palette scanline filters reconstruct indices rather than incorrectly rejecting encoded delta bytes',async()=>{
  const paeth=(left,up,corner)=>{const p=left+up-corner,distances=[Math.abs(p-left),Math.abs(p-up),Math.abs(p-corner)],min=Math.min(...distances);return distances[0]===min?left:distances[1]===min?up:corner;};
  for(let filter=0;filter<5;filter++){
    const rows=[[0,1,0,1],[1,0,1,0]],encoded=[];let prior=[0,0,0,0];for(const row of rows){encoded.push(filter);for(let i=0;i<row.length;i++){const left=i?row[i-1]:0,up=prior[i],corner=i?prior[i-1]:0,predictor=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,corner);encoded.push((row[i]-predictor+256)%256);}prior=row;}
    const bytes=png({width:4,height:2,colorType:3,before:[palette()],raw:Buffer.from(encoded)});await validate(bytes);
  }
  const invalid=png({width:1,height:1,colorType:3,before:[palette()],raw:Buffer.from([0,2])});assert.equal((await validatePointPngData(invalid,inspect(invalid))).diagnostic.code,'INVALID_POINT_PNG_PALETTE_INDEX');
});

test('filter bytes and exact decompressed scanline lengths reject corrupt data and compressed expansion bombs',async()=>{
  const badFilter=png({width:1,height:1,raw:Buffer.from([5,0,0,0,0])});assert.equal((await validatePointPngData(badFilter,inspect(badFilter))).diagnostic.code,'INVALID_POINT_PNG_FILTER');
  const short=png({width:1,height:1,raw:Buffer.from([0,0,0,0])});assert.equal((await validatePointPngData(short,inspect(short))).diagnostic.code,'INVALID_POINT_PNG_DATA');
  const counts={cancel:0,abort:0,readerRelease:0,writerRelease:0},bomb=png({width:1,height:1,raw:Buffer.alloc(4_194_304)});assert(bomb.length<1_048_576);assert.equal((await validatePointPngData(bomb,inspect(bomb),{decompress:trackedNative(counts)})).diagnostic.code,'POINT_PNG_INFLATED_BUDGET');assert(counts.cancel>0);assert(counts.abort>0);await new Promise(resolve=>setImmediate(resolve));assert(counts.readerRelease>0);assert(counts.writerRelease>0);
});

test('corrupt zlib streams and trailing compressed payloads never pass validation',async()=>{
  const compressed=deflateSync(Buffer.alloc(18)),corrupt=Buffer.from(compressed);corrupt[corrupt.length-1]^=1;
  for(const data of [corrupt,compressed.subarray(0,compressed.length-1),Buffer.concat([compressed,Buffer.from([1,2,3])]),Buffer.concat([compressed,compressed])]){const bytes=png({compressed:data});const result=await validatePointPngData(bytes,inspect(bytes));assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'POINT_PNG_INFLATE_FAILED');}
});

test('foreign descriptors, changed source data and malformed options cannot start decompression',async()=>{
  const bytes=png(),info=inspect(bytes);let created=0;const decompress=()=>{created++;return new DecompressionStream('deflate');};
  assert.equal((await validatePointPngData(bytes,{...info},{decompress})).diagnostic.code,'INVALID_POINT_PNG_INFO');
  const changed=png({raw:Buffer.from([0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0])});assert.equal((await validatePointPngData(changed,info,{decompress})).diagnostic.code,'POINT_PNG_SOURCE_CHANGED');
  for(const options of [{decompress:3},{extra:true},{signal:null}])assert.equal((await validatePointPngData(bytes,info,options)).diagnostic.code,'INVALID_POINT_PNG_OPTIONS');assert.equal(created,0);
});

test('abort before start creates no decoder, and abort during pending reads cancels both stream directions',async()=>{
  const bytes=png(),info=inspect(bytes),early=new AbortController();early.abort();let created=0;
  assert.equal((await validatePointPngData(bytes,info,{signal:early.signal,decompress(){created++;return new DecompressionStream('deflate');}})).diagnostic.code,'POINT_PNG_CANCELLED');assert.equal(created,0);
  const abort=new AbortController(),counts={cancel:0,abort:0,release:0};let resolveRead,resolveClose;
  const pending=validatePointPngData(bytes,info,{signal:abort.signal,decompress(){return {readable:{getReader:()=>({read:()=>new Promise(resolve=>{resolveRead=resolve;}),cancel:()=>{counts.cancel++;resolveRead?.({done:true});return Promise.resolve();},releaseLock:()=>counts.release++})},writable:{getWriter:()=>({write:()=>Promise.resolve(),close:()=>new Promise(resolve=>{resolveClose=resolve;}),abort:()=>{counts.abort++;resolveClose?.();return Promise.resolve();},releaseLock:()=>counts.release++})}};}});
  await Promise.resolve();abort.abort();assert.equal((await pending).diagnostic.code,'POINT_PNG_CANCELLED');assert(counts.cancel>0);assert(counts.abort>0);assert(counts.release>0);
});

test('a decompressor that fails construction or yields non-byte output reports a bounded validation error',async()=>{
  const bytes=png(),info=inspect(bytes);assert.equal((await validatePointPngData(bytes,info,{decompress(){throw Error('Unavailable');}})).diagnostic.code,'POINT_PNG_INFLATE_FAILED');
  const transform=new TransformStream({transform(chunk,controller){controller.enqueue('not bytes');}});assert.equal((await validatePointPngData(bytes,info,{decompress:()=>transform})).diagnostic.code,'POINT_PNG_INFLATE_FAILED');
});


test('large IDAT payloads reach the native inflater only in bounded 1024-byte writes',async()=>{
  const width=128,height=128,rowBytes=width*4,raw=Buffer.alloc((rowBytes+1)*height);let random=0x12345678;
  for(let y=0;y<height;y++)for(let x=0;x<rowBytes;x++){random=(Math.imul(random,1664525)+1013904223)>>>0;raw[y*(rowBytes+1)+1+x]=random>>>24;}
  const bytes=png({width,height,raw}),info=inspect(bytes),counts={cancel:0,abort:0,readerRelease:0,writerRelease:0,sizes:[]};assert(info.idat[0].length>1024);ok(await validatePointPngData(bytes,info,{decompress:trackedNative(counts)}));assert(counts.sizes.length>1);assert(counts.sizes.every(size=>size>0&&size<=1024));assert.equal(counts.sizes.reduce((total,size)=>total+size,0),info.idat.reduce((total,span)=>total+span.length,0));
});
