import test from 'node:test';import assert from 'node:assert/strict';import {deflateSync} from 'node:zlib';import {parseHTML} from 'linkedom';
import {prepareMap,preparePointImage,preparePointLayer,preparePointSymbol} from '@neural-maps/core';
import {planWebMap} from '../dist/svg.js';
import {createPointImageResources} from '../dist/point-image-resources.js';
import {getBubbleLegends} from '../dist/bubble-legends.js';
import {serializeBubbleLegendPanel,serializeBubbleLegendScene,serializeMapBubbleLegends,renderBubbleLegendsSvg} from '../dist/bubble-legend-svg.js';
import {serializePointImageDefinitions} from '../dist/point-image-svg.js';
import {paintBubbleLegends} from '../dist/bubble-legend-dom.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.code+': '+result.diagnostic?.message);return result.value;};
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=value&1?(value>>>1)^0xedb88320:value>>>1;}return (value^0xffffffff)>>>0;}
const u32=value=>{const bytes=Buffer.alloc(4);bytes.writeUInt32BE(value);return bytes;};
function chunk(type,data=Buffer.alloc(0)){const body=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([u32(data.length),body,u32(crc32(body))]);}
const png=()=>Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.concat([u32(1),u32(1),Buffer.from([8,6,0,0,0])])),chunk('IDAT',deflateSync(Buffer.from([0,210,30,90,255]))),chunk('IEND')]);
const source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Original'},ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[ring(-10,-10,20,20)]}},{type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[ring(40,-5,10,10)]}}]},{source}));
const image=(extra={})=>ok(preparePointImage({width:4,height:2,...extra}));
const layer=(symbol,extra={},rows=[{id:'small',coordinate:[0,0],value:10},{id:'large',coordinate:[1,0],value:100}])=>ok(preparePointLayer(rows,{id:'bubbles',type:'bubble',symbol,minRadius:4,maxRadius:20,...extra}));
const optionsFor=(points,resources,extra={})=>({width:800,height:460,projection:'equirectangular',pointLayers:[points],pointImages:resources,bubbleLegend:{enabled:true},...extra});
const plan=options=>ok(planWebMap(data,options));
const resources=(symbols,extra={})=>ok(createPointImageResources({sources:symbols.map(symbol=>({symbol,source:{bytes:png()}})),decode:async()=>({image:{width:1,height:1},dispose(){}}),...extra}));
const documentFor=svg=>parseHTML('<svg xmlns="http://www.w3.org/2000/svg">'+svg+'</svg>').document;
function assertReferences(document){const ids=new Set([...document.querySelectorAll('image')].map(node=>node.id));for(const use of document.querySelectorAll('use'))assert(ids.has(use.getAttribute('href').slice(1)),'every PNG use has its own SVG image definition');}

test('standalone PNG size legends keep intrinsic colors, anchored dimensions, rotation, opacity and actual tick radii',async t=>{
 const symbol=image({anchor:[0,1]}),points=layer(symbol,{rotation:31,opacity:.3,color:'#00ff00',stroke:'#123456',strokeWidth:4}),store=resources([symbol]);t.after(()=>store.destroy());ok(await store.load());const options=optionsFor(points,store),frame=plan(options),scene=ok(getBubbleLegends(frame,options)),svg=ok(renderBubbleLegendsSvg(frame,options)),document=parseHTML(svg).document;
 assert.equal(document.querySelectorAll('image').length,1);assert.equal(document.querySelectorAll('use').length,scene.panels[0].glyphs.length);assertReferences(document);assert.equal(document.querySelector('image').getAttribute('href'),'data:image/png;base64,'+png().toString('base64'));assert.equal(document.querySelector('image').getAttribute('width'),'1');assert(scene.panels[0].glyphs.every(glyph=>glyph.path===''));assert(!svg.includes('#00ff00'));assert(!svg.includes('<circle'));assert(!svg.includes('<path'));assert(svg.includes('conserva sus colores originales'));
 for(const [index,node] of [...document.querySelectorAll('[data-bubble-value]')].entries()){const glyph=scene.panels[0].glyphs[index],imageNode=node.querySelector('[data-point-image-state]'),use=node.querySelector('use'),border=node.querySelector('rect');assert.equal(imageNode.getAttribute('transform'),'rotate(31)');assert.equal(use.getAttribute('opacity'),'0.3');assert.equal(use.getAttribute('transform'),'translate('+(symbol.bounds.left*glyph.radius)+' '+(symbol.bounds.top*glyph.radius)+') scale('+(symbol.width*glyph.radius)+' '+(symbol.height*glyph.radius)+')');assert.equal(border.getAttribute('fill'),'none');assert.equal(border.getAttribute('stroke'),'#123456');assert.equal(border.getAttribute('stroke-width'),'4');}
});

test('live panel, scene and mounted legend DOM use placeholders until explicit loading and PNG glyphs afterward',async t=>{
 const symbol=image({name:'Icon <script>"&'}),points=layer(symbol),store=resources([symbol]);t.after(()=>store.destroy());const options=optionsFor(points,store),frame=plan(options),scene=ok(getBubbleLegends(frame,options));
 for(const svg of [serializeBubbleLegendPanel(scene.panels[0],scene),serializeBubbleLegendScene(scene),serializeMapBubbleLegends(frame,options,'map')]){const document=documentFor(svg);assert.equal(document.querySelector('use'),null);assert(document.querySelector('[data-point-image-state="idle"]'));assert.equal(document.querySelector('[data-bubble-value] rect').getAttribute('fill'),'none');assert.equal(document.querySelector('script'),null);assert(svg.includes('&lt;script&gt;'));}
 assert.equal(renderBubbleLegendsSvg(frame,options).diagnostic.code,'POINT_IMAGE_NOT_READY');const {document}=parseHTML('<html><body><div id="legend"></div></body></html>'),host=document.getElementById('legend');paintBubbleLegends(host,frame,options);assert.equal(host.hidden,false);assert(host.querySelector('[data-point-image-state="idle"]'));
 ok(await store.load());for(const svg of [serializeBubbleLegendPanel(scene.panels[0],scene),serializeBubbleLegendScene(scene)]){const parsed=documentFor(svg);assert.equal(parsed.querySelectorAll('image').length,1);assert(parsed.querySelector('use'));assertReferences(parsed);}paintBubbleLegends(host,frame,options);assert(host.querySelector('[data-point-image-state="ready"]'));assertReferences(host);assert.equal(host.querySelectorAll('image').length,1);
});

test('missing, unbound, host error and disposed resources fail standalone exports while live legends remain descriptive',async t=>{
 const symbol=image(),points=layer(symbol),unbound=resources([]),failed=resources([symbol],{decode:async()=>{throw Object.assign(Error('Decode <failed>'),{code:'HOST_IMAGE_FAILED'});}});t.after(()=>unbound.destroy());t.after(()=>failed.destroy());
 for(const [store,code,status] of [[undefined,'POINT_IMAGE_STORE_MISSING','missing'],[unbound,'POINT_IMAGE_UNBOUND','missing']]){const options=optionsFor(points,store),frame=plan(options);assert.equal(renderBubbleLegendsSvg(frame,options).diagnostic.code,code);assert(serializeBubbleLegendScene(ok(getBubbleLegends(frame,options))).includes('data-point-image-state="'+status+'"'));}
 assert.equal((await failed.load()).status,'invalid');const options=optionsFor(points,failed),frame=plan(options);assert.equal(renderBubbleLegendsSvg(frame,options).diagnostic.code,'HOST_IMAGE_FAILED');let svg=serializeBubbleLegendScene(ok(getBubbleLegends(frame,options)));assert(svg.includes('data-point-image-state="error"'));assert(svg.includes('Decode &lt;failed&gt;'));assert(!svg.includes('<use'));failed.destroy();assert.equal(renderBubbleLegendsSvg(frame,options).diagnostic.code,'POINT_IMAGE_STORE_DISPOSED');svg=serializeBubbleLegendScene(ok(getBubbleLegends(frame,options)));assert(svg.includes('data-point-image-state="disposed"'));
});

test('PNG definitions deduplicate all root/inset legend ticks and can reuse enclosing map image definitions',async t=>{
 const symbol=image(),points=layer(symbol,{},[{id:'main',coordinate:[0,0],value:10},{id:'island',coordinate:[48,0],value:100}]),store=resources([symbol]);t.after(()=>store.destroy());ok(await store.load());const options=optionsFor(points,store,{insets:[{id:'detail',featureIds:['island'],viewport:{x:65,y:60,width:30,height:30}}]}),frame=plan(options),scene=ok(getBubbleLegends(frame,options));assert.equal(scene.panels.length,2);const full=serializeBubbleLegendScene(scene),document=documentFor(full);assert.equal(document.querySelectorAll('image').length,1);assert(document.querySelectorAll('use').length>=2);assertReferences(document);
 const embedded=serializeMapBubbleLegends(frame,options,'root',{resources:store,namespace:'root',includeDefinitions:false}),rootDefinitions=serializePointImageDefinitions(frame,store,'root',options),combined=documentFor(rootDefinitions+embedded);assert.equal(embedded.includes('<image '),false);assert.equal(combined.querySelectorAll('image').length,1);assertReferences(combined);assert([...combined.querySelectorAll('use')].every(node=>node.getAttribute('href').startsWith('#root-point-image-')));
});

test('public scene metadata contains no resource host or PNG bytes and getBubbleLegends performs no loading',()=>{
 let decoded=0,fetched=0;const symbol=image(),points=layer(symbol),store=resources([symbol],{decode:async()=>{decoded++;return {image:{},dispose(){}};},fetch:async()=>{fetched++;throw Error('No fetch in query');}});try{const options=optionsFor(points,store),scene=ok(getBubbleLegends(plan(options),options)),json=JSON.stringify(scene);assert.equal(decoded,0);assert.equal(fetched,0);assert.equal(store.getState().resources[0].status,'idle');assert(!json.includes('pngDataUrl'));assert(!json.includes('data:image'));assert(!Object.values(scene).includes(store));assert(!Object.values(scene.panels[0]).includes(store));assert(Object.isFrozen(scene));}finally{store.destroy();}
});

test('image legends are independently self-contained with noncolliding stable scene namespaces',async t=>{
 const symbol=image(),points=layer(symbol),store=resources([symbol]);t.after(()=>store.destroy());ok(await store.load());const options=optionsFor(points,store),frame=plan(options),a=ok(getBubbleLegends(frame,options)),b=ok(getBubbleLegends(frame,options)),svgA=serializeBubbleLegendScene(a),svgAAgain=serializeBubbleLegendScene(a),svgB=serializeBubbleLegendScene(b);assert.equal(svgA,svgAAgain);const combined=documentFor(svgA+svgB),ids=[...combined.querySelectorAll('image')].map(node=>node.id);assert.equal(new Set(ids).size,2);assertReferences(combined);for(const scene of [a,b])assertReferences(documentFor(serializeBubbleLegendPanel(scene.panels[0],scene)));
});

test('standalone legend export checks only its actual image ticks rather than unrelated visible map images',()=>{
 const symbol=image(),bubble=layer('circle'),imagePoints=ok(preparePointLayer([{id:'icon',coordinate:[0,0]}],{id:'icons',symbol})),options=optionsFor(bubble,undefined,{pointLayers:[bubble,imagePoints]}),frame=plan(options),svg=ok(renderBubbleLegendsSvg(frame,options));assert(!svg.includes('<image'));assert(svg.includes('data-bubble-value'));assert(!svg.includes('data-point-image-state'));
});

test('zero ticks, hidden image layers and disabled legends export without requiring unavailable pixels',()=>{
 const symbol=image(),empty=layer(symbol,{},[{id:'null',coordinate:[0,0],value:null}]),hidden=layer(symbol);for(const options of [optionsFor(empty,undefined),optionsFor(hidden,undefined,{hiddenLayers:['bubbles']}),optionsFor(hidden,undefined,{bubbleLegend:false})]){const svg=ok(renderBubbleLegendsSvg(plan(options),options));assert(!svg.includes('<use'));assert(!svg.includes('<image'));}
});

test('formatter mutations invalidate standalone exports with a typed diagnostic and live map serialization with a typed error',async t=>{
 const symbol=image(),points=layer(symbol),store=resources([symbol]);t.after(()=>store.destroy());ok(await store.load());const options=optionsFor(points,store,{bubbleLegend:{enabled:true,formatValue(){ok(store.setSources([]));return 'value';}}}),frame=plan({...options,bubbleLegend:{enabled:true}});assert.equal(renderBubbleLegendsSvg(frame,options).diagnostic.code,'POINT_IMAGE_STORE_CHANGED');ok(store.setSources([{symbol,source:{bytes:png()}}]));ok(await store.load());assert.throws(()=>serializeMapBubbleLegends(frame,options,'mutation'),error=>error.code==='POINT_IMAGE_STORE_CHANGED');
});

test('builtin/vector legend path rendering preserves its original fills and evenodd shapes',()=>{
 const vector=ok(preparePointSymbol({path:'M-10 -10H10V10H-10Z M-3 -3H3V3H-3Z'}));for(const symbol of ['circle',vector]){const points=layer(symbol,{color:'#55aa22'}),options=optionsFor(points,undefined),frame=plan(options),scene=ok(getBubbleLegends(frame,options)),svg=ok(renderBubbleLegendsSvg(frame,options)),document=parseHTML(svg).document;assert(scene.panels[0].glyphs.every(glyph=>glyph.path.length>0));assert.equal(document.querySelectorAll('[data-bubble-value]').length,scene.panels[0].glyphs.length);assert.equal(document.querySelector('[data-bubble-value]').getAttribute('fill'),'#55aa22');assert.equal(document.querySelector('[data-bubble-value]').getAttribute('fill-rule'),'evenodd');assert(!svg.includes('<image'));}
});
