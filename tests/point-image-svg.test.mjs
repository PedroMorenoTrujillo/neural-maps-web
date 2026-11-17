import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,preparePointImage,getMapPoint} from '@neural-maps/core';
import {planWebMap} from '../dist/svg.js';
import {createPointImageResources} from '../dist/point-image-resources.js';
import {getPointImageGlyph,getPointImageDefinitions,pointImageExportReady,serializePointImageGlyph,serializePointImageDefinitions} from '../dist/point-image-svg.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.code+': '+result.diagnostic?.message);return result.value;};
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=value&1?(value>>>1)^0xedb88320:value>>>1;}return (value^0xffffffff)>>>0;}
const u32=value=>{const bytes=Buffer.alloc(4);bytes.writeUInt32BE(value);return bytes;};
function chunk(type,data=Buffer.alloc(0)){const body=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([u32(data.length),body,u32(crc32(body))]);}
function png(pixel=[200,30,10,255]){return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.concat([u32(1),u32(1),Buffer.from([8,6,0,0,0])])),chunk('IDAT',deflateSync(Buffer.from([0,...pixel]))),chunk('IEND')]);}
const source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Original'},ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[ring(-10,-10,20,20)]}},{type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[ring(40,-5,10,10)]}}]},{source}));
const image=(extra={})=>ok(preparePointImage({width:4,height:2,...extra}));
const layer=(symbol,rows=[{id:'point',coordinate:[0,0]}],extra={})=>ok(preparePointLayer(rows,{id:'points',symbol,radius:20,...extra}));
const frame=(points,options={})=>ok(planWebMap(data,{width:800,height:460,projection:'equirectangular',pointLayers:[points],...options}));
const fakeDecode=async()=>({image:{width:1,height:1},dispose(){}});
const store=(bindings,extra={})=>ok(createPointImageResources({sources:bindings.map(([symbol,bytes=png()])=>({symbol,source:{bytes}})),decode:fakeDecode,...extra}));
const doc=content=>parseHTML('<svg xmlns="http://www.w3.org/2000/svg">'+content+'</svg>').document;

test('one ready PNG definition preserves original colors and anchored, rotated geometry through base-1 image scaling',async t=>{
 const symbol=image({anchor:[0,1]}),points=layer(symbol,[{id:'point',coordinate:[0,0],rotation:37,opacity:.25,stroke:'#123456',strokeWidth:3,color:'#00ff00'}]),f=frame(points),resources=store([[symbol]]);t.after(()=>resources.destroy());ok(await resources.load());
 const point=getMapPoint(f,'points','point'),glyph=getPointImageGlyph(point,resources,'root-a'),defs=getPointImageDefinitions(f,resources,'root-a');
 assert.equal(glyph.status,'ready');assert(glyph.left===0);assert.equal(glyph.top,-symbol.height*point.radius);assert.equal(glyph.width,symbol.width*point.radius);assert.equal(glyph.height,symbol.height*point.radius);assert.equal(glyph.rotation,37);assert.equal(glyph.opacity,.25);assert.equal(glyph.stroke,'#123456');assert(Object.isFrozen(glyph));assert(Object.isFrozen(defs));assert(Object.isFrozen(defs[0]));assert.equal(ok(pointImageExportReady(f,resources)).revision,resources.getState().revision);
 const svg=serializePointImageDefinitions(f,resources,'root-a')+serializePointImageGlyph(point,resources,'root-a'),document=doc(svg),definition=document.querySelector('image'),use=document.querySelector('use'),border=document.querySelector('rect');
 assert.equal(definition.getAttribute('width'),'1');assert.equal(definition.getAttribute('height'),'1');assert.equal(definition.getAttribute('preserveAspectRatio'),'none');assert.equal(definition.getAttribute('href'),'data:image/png;base64,'+png().toString('base64'));assert.equal(use.getAttribute('href'),'#'+defs[0].id);assert.equal(use.getAttribute('transform'),'translate('+glyph.left+' '+glyph.top+') scale('+glyph.width+' '+glyph.height+')');assert.equal(use.getAttribute('width'),null);assert.equal(use.getAttribute('opacity'),'.25'.replace(/^\./,'0.'));assert.equal(document.querySelector('[data-point-image-state]').getAttribute('transform'),'rotate(37)');assert.equal(border.getAttribute('fill'),'none');assert.equal(border.getAttribute('stroke'),'#123456');assert.equal(border.getAttribute('stroke-width'),'3');assert.equal(border.getAttribute('opacity'),null);assert(!svg.includes('#00ff00'));assert(!svg.includes('<circle'));assert(!svg.includes('<pattern'));assert(!svg.includes('url('));
});

test('100,000 image points share one definition without materializing lazy scene point models',async t=>{
 const symbol=image(),points=layer(symbol,Array.from({length:100_000},(_,index)=>({id:'p'+index,coordinate:[0,0]}))),f=frame(points),resources=store([[symbol]]);t.after(()=>resources.destroy());ok(await resources.load());assert.equal(f.pointLayers[0].drawCount,100_000);
 const freeze=Object.freeze;let materialized=0,definitions,output,exported;
 Object.freeze=function(value){if(Array.isArray(value)&&value.length===100_000&&value[0]?.symbol===symbol)materialized++;return freeze(value);};
 try{definitions=getPointImageDefinitions(f,resources,'large');output=serializePointImageDefinitions(f,resources,'large');exported=pointImageExportReady(f,resources);}finally{Object.freeze=freeze;}
 assert.equal(materialized,0);assert.equal(definitions.length,1);assert.equal((output.match(/data:image\/png;base64,/g)??[]).length,1);assert.equal((output.match(/<image /g)??[]).length,1);ok(exported);assert(output.length<500);
});

test('separate descriptors bound to the same asset deduplicate root and inset definitions by asset identity',async t=>{
 const a=image(),b=image({anchor:[1,0]}),points=layer(a,[{id:'main',coordinate:[0,0]},{id:'detail',coordinate:[48,0],symbol:b}]),options={insets:[{id:'detail',featureIds:['island'],viewport:{x:65,y:60,width:30,height:30}}]},f=frame(points,options),resources=store([[a],[b]]);t.after(()=>resources.destroy());ok(await resources.load());
 assert.equal(f.pointLayers[0].drawCount,1);assert.equal(f.insets[0].frame.pointLayers[0].drawCount,1);const defs=getPointImageDefinitions(f,resources,'both'),root=getMapPoint(f,'points','main'),inset=getMapPoint(f.insets[0].frame,'points','detail');assert.equal(defs.length,1);assert.equal(getPointImageGlyph(root,resources,'both').definitionId,getPointImageGlyph(inset,resources,'both').definitionId);assert.equal((serializePointImageDefinitions(f,resources,'both').match(/<image /g)??[]).length,1);ok(pointImageExportReady(f,resources));
});

test('idle/loading/error/missing/disposed placeholders stay descriptive and exports reject unavailable pixels',async t=>{
 const symbol=image({name:'Marker <script>"&'}),points=layer(symbol),f=frame(points),point=getMapPoint(f,'points','point'),resources=store([[symbol]]);t.after(()=>resources.destroy());
 assert.equal(getPointImageGlyph(point,undefined,'state').status,'missing');assert.equal(pointImageExportReady(f,undefined).diagnostic.code,'POINT_IMAGE_STORE_MISSING');assert.equal(getPointImageGlyph(point,resources,'state').status,'idle');assert.equal(pointImageExportReady(f,resources).diagnostic.code,'POINT_IMAGE_NOT_READY');assert.equal(serializePointImageDefinitions(f,resources,'state'),'');
 let svg=serializePointImageGlyph(point,resources,'state'),document=doc(svg);assert.equal(document.querySelector('rect').getAttribute('fill'),'none');assert.equal(document.querySelector('rect').getAttribute('stroke-dasharray'),'4 3');assert.equal(document.querySelector('use'),null);assert.equal(document.querySelector('script'),null);assert(document.querySelector('title').textContent.includes('Marker <script>"&'));assert(svg.includes('&lt;script&gt;'));
 const loading=resources.load();assert.equal(getPointImageGlyph(point,resources,'state').status,'loading');assert.equal(pointImageExportReady(f,resources).diagnostic.code,'POINT_IMAGE_NOT_READY');ok(await loading);assert.equal(getPointImageGlyph(point,resources,'state').status,'ready');
 resources.destroy();assert.equal(getPointImageGlyph(point,resources,'state').status,'disposed');assert.equal(pointImageExportReady(f,resources).diagnostic.code,'POINT_IMAGE_STORE_DISPOSED');assert(serializePointImageGlyph(point,resources,'state').includes('#b91c1c'));
 const failure=store([[symbol]],{decode:async()=>{throw Object.assign(Error('Host failed <unsafe>'),{code:'HOST_DECODE_FAILED'});}});t.after(()=>failure.destroy());assert.equal((await failure.load()).status,'invalid');assert.equal(getPointImageGlyph(point,failure,'state').status,'error');assert.equal(pointImageExportReady(f,failure).diagnostic.code,'HOST_DECODE_FAILED');svg=serializePointImageGlyph(point,failure,'state');assert(svg.includes('Host failed &lt;unsafe&gt;'));assert(svg.includes('#b91c1c'));assert.equal(serializePointImageDefinitions(f,failure,'state'),'');
});

test('unbound and foreign stores are diagnosed without pretending that pixels exist',()=>{
 const symbol=image(),f=frame(layer(symbol)),resources=store([]),point=getMapPoint(f,'points','point');try{assert.equal(pointImageExportReady(f,resources).diagnostic.code,'POINT_IMAGE_UNBOUND');assert.equal(getPointImageGlyph(point,resources,'unbound').status,'missing');assert.equal(pointImageExportReady(f,{getState(){throw Error('Foreign methods must not run');}}).diagnostic.code,'POINT_IMAGE_STORE_MISSING');assert.equal(getPointImageDefinitions(f,undefined,'unbound').length,0);}finally{resources.destroy();}
});

test('invisible, hidden, zero-radius, builtin and clustered circle glyphs do not demand image resources',()=>{
 const symbol=image(),points=layer(symbol),hidden=frame(points,{hiddenLayers:['points']}),zero=frame(layer(symbol,[{id:'zero',coordinate:[0,0],radius:0}])),builtin=frame(layer('circle')),clustered=frame(layer(symbol,Array.from({length:5},(_,index)=>({id:'p'+index,coordinate:[0,0]})),{cluster:{enabled:true,minPoints:2,cellSize:128}}));
 for(const f of [hidden,zero,builtin,clustered]){ok(pointImageExportReady(f,undefined));assert.equal(getPointImageDefinitions(f,undefined,'empty').length,0);}assert(clustered.pointLayers[0].clustered);assert.equal(getPointImageGlyph(getMapPoint(builtin,'points','point'),undefined,'empty'),undefined);assert.equal(serializePointImageGlyph(getMapPoint(zero,'points','zero'),undefined,'empty'),'');
});

test('bubble reference images remain required even when the original point glyphs are offscreen',async t=>{
 const symbol=image(),points=layer(symbol,[{id:'small',coordinate:[0,0],value:10},{id:'large',coordinate:[1,0],value:100}],{type:'bubble',minRadius:2,maxRadius:20}),options={pointLayers:[points],bubbleLegend:{enabled:true},camera:{zoom:1,panX:10000,panY:0}},f=frame(points,options),resources=store([[symbol]]);t.after(()=>resources.destroy());assert.equal(f.pointLayers[0].drawCount,0);assert.equal(pointImageExportReady(f,undefined,options).diagnostic.code,'POINT_IMAGE_STORE_MISSING');assert.equal(getPointImageDefinitions(f,resources,'legend',options).length,0);ok(await resources.load());assert.equal(getPointImageDefinitions(f,resources,'legend',options).length,1);ok(pointImageExportReady(f,resources,options));ok(pointImageExportReady(f,undefined,{...options,bubbleLegend:false}));
});

test('empty bubble ticks do not require an image and invalid bubble configuration returns its own diagnostic',()=>{
 const symbol=image(),points=layer(symbol,[{id:'null',coordinate:[0,0],value:null}],{type:'bubble'}),options={pointLayers:[points],bubbleLegend:{enabled:true},camera:{zoom:1,panX:10000,panY:0}},f=frame(points,options);ok(pointImageExportReady(f,undefined,options));assert.equal(getPointImageDefinitions(f,undefined,'no-ticks',options).length,0);assert.equal(pointImageExportReady(f,undefined,{...options,bubbleLegend:{width:0}}).diagnostic.code,'INVALID_BUBBLE_LEGEND');assert.throws(()=>getPointImageDefinitions(f,undefined,'no-ticks',{...options,bubbleLegend:{width:0}}),error=>error.code==='INVALID_BUBBLE_LEGEND');
});

test('namespace validation prevents XML attribute, URL and cross-reference injection',async t=>{
 const symbol=image(),f=frame(layer(symbol)),point=getMapPoint(f,'points','point'),resources=store([[symbol]]);t.after(()=>resources.destroy());ok(await resources.load());for(const root of ['', 'x" onload="bad','x><script>','https://remote/icon','x y','x:y','#x','1x','x'.repeat(129),null]){assert.throws(()=>getPointImageDefinitions(f,resources,root),error=>error.code==='INVALID_POINT_IMAGE_NAMESPACE');assert.throws(()=>getPointImageGlyph(point,resources,root),error=>error.code==='INVALID_POINT_IMAGE_NAMESPACE');}assert.equal(getPointImageDefinitions(f,resources,'_safe.Name-1')[0].id.startsWith('_safe.Name-1-point-image-'),true);assert.equal(getPointImageDefinitions(f,resources,'x'.repeat(128)).length,1);
});

test('resource revisions changed reentrantly by legend formatting invalidate guard and definitions atomically',async t=>{
 const symbol=image(),points=layer(symbol,[{id:'bubble',coordinate:[0,0],value:10}],{type:'bubble'}),f=frame(points),resources=store([[symbol]]);t.after(()=>resources.destroy());ok(await resources.load());
 const options={pointLayers:[points],bubbleLegend:{enabled:true,formatValue(){ok(resources.setSources([]));return '10';}}};assert.throws(()=>pointImageExportReady(f,resources,options),error=>error.code==='POINT_IMAGE_STORE_CHANGED');
 ok(resources.setSources([{symbol,source:{bytes:png()}}]));ok(await resources.load());assert.throws(()=>getPointImageDefinitions(f,resources,'reentrant',options),error=>error.code==='POINT_IMAGE_STORE_CHANGED');
 ok(resources.setSources([{symbol,source:{bytes:png()}}]));ok(await resources.load());assert.throws(()=>serializePointImageDefinitions(f,resources,'reentrant',options),error=>error.code==='POINT_IMAGE_STORE_CHANGED');
});


test('forged nonfinite dimensions and rotation/opacity attribute payloads are rejected before serialization',()=>{
 const symbol=image(),f=frame(layer(symbol)),point=getMapPoint(f,'points','point');for(const patch of [{radius:NaN},{radius:Infinity},{radius:-1},{radius:Number.MAX_VALUE},{rotation:'1\" onload=\"bad'},{rotation:NaN},{opacity:'1\" onload=\"bad'},{opacity:2},{strokeWidth:-1}])assert.throws(()=>serializePointImageGlyph({...point,...patch},undefined,'safe'),error=>error.code==='INVALID_POINT_IMAGE_GLYPH');
});

test('100,000 unbound/disposed glyph lookups never materialize a full public resource-state snapshot',()=>{
 const symbol=image(),f=frame(layer(symbol)),point=getMapPoint(f,'points','point'),other=Array.from({length:64},()=>image()),resources=store(other.map(resource=>[resource]));const freeze=Object.freeze;let snapshots=0;
 Object.freeze=function(value){if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'resourceCount')&&Array.isArray(value.resources))snapshots++;return freeze(value);};
 try{for(let index=0;index<100_000;index++)assert.equal(getPointImageGlyph(point,resources,'lookups').status,'missing');assert.equal(snapshots,0);resources.destroy();snapshots=0;for(let index=0;index<100_000;index++)assert.equal(getPointImageGlyph(point,resources,'lookups').status,'disposed');assert.equal(snapshots,0);}finally{Object.freeze=freeze;resources.destroy();}
});

test('builtin source hints skip drawing visitors entirely, including large root views and empty image subsets',()=>{const builtin=frame(layer('circle',Array.from({length:100_000},(_,index)=>({id:'p'+index,coordinate:[0,0]})))),original=builtin.pointLayers[0];assert.equal(original.hasImageSymbols,false);assert.equal(original.drawCount,100_000);const sentinel=new Proxy(original,{get(target,key){if(key==='points')throw Error('Image collection must not materialize points');return Reflect.get(target,key);}}),guarded={...builtin,pointLayers:[sentinel]};assert.deepEqual(getPointImageDefinitions(guarded,undefined,'builtin-fast'),[]);ok(pointImageExportReady(guarded,undefined));const symbol=image(),offscreen=frame(layer(symbol),{camera:{zoom:1,panX:100000,panY:0}}),empty=offscreen.pointLayers[0];assert.equal(empty.drawCount,0);const emptySentinel=new Proxy(empty,{get(target,key){if(key==='points')throw Error('Empty image layers must not materialize points');return Reflect.get(target,key);}});assert.deepEqual(getPointImageDefinitions({...offscreen,pointLayers:[emptySentinel]},undefined,'empty-fast'),[]);});
