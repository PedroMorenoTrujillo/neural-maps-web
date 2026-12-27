import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,prepareRasterLayer,createMap,renderMapSvg,planWebMap} from '../dist/index.js';
import {inlineRasterSvg} from '../dist/raster.js';
const source={title:'Test tiles',url:'https://example.org',license:'Test',version:'1',attribution:'Source attribution <literal>'},unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},data=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source})),layer=(url='/tiles/{z}/{x}/{y}.png',id='base')=>unwrap(prepareRasterLayer({id,urlTemplate:url,source}));
const setup=()=>{const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');return {document,window,host:document.getElementById('map')};};
test('raster image nodes survive camera/selection changes; visibility and URL changes clean old events',()=>{
 const {document,window,host}=setup(),events=[],map=unwrap(createMap(host,data,{projection:'mercator',rasterLayers:[layer()],showLegend:true,onRasterTileEvent:e=>events.push(e)})),image=host.querySelector('[data-raster-tile]'),key=image.getAttribute('data-raster-tile'),originalX=image.getAttribute('x');assert(host.querySelector('[data-map-geometry] [data-map-raster]'));assert(host.textContent.includes('Source attribution <literal>'));
 image.dispatchEvent(new window.Event('load'));assert.equal(events.length,1);map.zoomBy(1.1);assert.equal(host.querySelector('[data-raster-tile="'+key+'"]'),image);assert.notEqual(image.getAttribute('x'),originalX);map.select(null);assert.equal(host.querySelector('[data-raster-tile="'+key+'"]'),image);
 unwrap(map.updateOptions({rasterLayers:[layer('/other/{z}/{x}/{y}.png')]}));const changed=host.querySelector('[data-raster-tile="'+key+'"]');assert(changed);assert.notEqual(changed,image);assert(changed.getAttribute('href').startsWith('/other/'));assert.equal(image.getAttribute('href'),null);image.dispatchEvent(new window.Event('error'));assert.equal(events.length,1);changed.dispatchEvent(new window.Event('error'));assert.equal(events.at(-1).status,'error');
 unwrap(map.setLayerVisibility('base',false));assert.equal(host.querySelector('[data-raster-tile]'),null);assert.equal(host.querySelector('[data-raster-credits]'),null);unwrap(map.setLayerVisibility('base',true));assert(host.querySelector('[data-raster-tile]'));const last=host.querySelector('[data-raster-tile]'),count=events.length;map.destroy();last.dispatchEvent(new window.Event('error'));assert.equal(events.length,count);assert.equal(last.getAttribute('href'),null);
});
test('raster drawing order follows prepared layers and SSR/export preserves attribution and safe URLs',()=>{
 const {host}=setup(),a=layer('/a/{z}/{x}/{y}.png','a'),b=layer('/b/{z}/{x}/{y}.png','b'),map=unwrap(createMap(host,data,{projection:'mercator',rasterLayers:[a,b]}));unwrap(map.updateOptions({rasterLayers:[b,a]}));assert.deepEqual([...host.querySelectorAll('[data-raster-layer]')].map(g=>g.getAttribute('data-raster-layer')),['b','a']);const svg=unwrap(renderMapSvg(data,{projection:'mercator',rasterLayers:[a]}));assert(svg.includes('crossorigin="anonymous"'));assert(svg.includes('Source attribution &lt;literal&gt;'));assert(!svg.includes('<literal>'));map.destroy();
});
test('PNG raster preparation embeds CORS-loaded images once and releases temporary bitmaps',async()=>{
 const {document}=setup(),frame=unwrap(planWebMap(data,{projection:'mercator',rasterLayers:[layer()]})),svg=unwrap(renderMapSvg(data,{projection:'mercator',rasterLayers:[layer()]})),original=document.createElement.bind(document),canvases=[],images=[];
 document.createElement=tag=>{if(tag!=='canvas')return original(tag);const canvas={width:0,height:0,getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/png;base64,TEST'};canvases.push(canvas);return canvas;};
 class Image {naturalWidth=256;naturalHeight=256;constructor(){images.push(this);}async decode(){assert.equal(this.crossOrigin,'anonymous');}removeAttribute(name){if(name==='src')this.src='';}}
 const result=await inlineRasterSvg(svg,frame,document,{Image,setTimeout,clearTimeout});assert.equal(images.length,frame.rasterLayers[0].tiles.length);assert(!result.includes('href="/tiles/'));assert(result.includes('data:image/png;base64,TEST'));assert(canvases.every(c=>c.width===0&&c.height===0));assert(images.every(i=>i.src===''));
 class BlockedImage extends Image {async decode(){throw Error('CORS denied');}}await assert.rejects(()=>inlineRasterSvg(svg,frame,document,{Image:BlockedImage,setTimeout,clearTimeout}),/provider must allow CORS/);
});
test('custom raster placement keeps each provider in its exact ordered slot and remains geometrically hit-through',()=>{const {host}=setup(),a=layer('/a/{z}/{x}/{y}.png','a'),b=layer('/b/{z}/{x}/{y}.png','b'),map=unwrap(createMap(host,data,{projection:'mercator',rasterLayers:[a,b],layerOrder:[{target:{kind:'raster',layerId:'a'},zIndex:2},{target:{kind:'raster',layerId:'b'},zIndex:-1}]}));try{assert.deepEqual([...host.querySelectorAll('[data-raster-layer]')].map(node=>node.getAttribute('data-raster-layer')),['b','a']);for(const node of host.querySelectorAll('[data-raster-layer]'))assert.equal(node.closest('[data-map-slot-kind]').getAttribute('data-map-slot-layer'),node.getAttribute('data-raster-layer'));const parsed=parseHTML(map.exportSvg()).document;assert.deepEqual([...parsed.querySelectorAll('[data-raster-layer]')].map(node=>node.getAttribute('data-raster-layer')),['b','a']);map.zoomBy(1.1);assert.deepEqual([...host.querySelectorAll('[data-raster-layer]')].map(node=>node.getAttribute('data-raster-layer')),['b','a']);}finally{map.destroy();}});

test('a raster exceeding the decoded dimension budget is rejected before canvas allocation',async()=>{
  const {document}=setup();
  const frame=unwrap(planWebMap(data,{projection:'mercator',rasterLayers:[layer()]}));
  const svg=unwrap(renderMapSvg(data,{projection:'mercator',rasterLayers:[layer()]}));
  const images=[];
  class OversizeImage{
    naturalWidth=8192;
    naturalHeight=256;
    constructor(){images.push(this);}
    async decode(){}
    removeAttribute(name){if(name==='src')this.src='';}
  }
  document.createElement=()=>{throw Error('Should not allocate an export canvas.');};
  await assert.rejects(inlineRasterSvg(svg,frame,document,{Image:OversizeImage,setTimeout,clearTimeout}),error=>error.diagnostic?.code==='RASTER_EXPORT_BUDGET');
  assert(images.length>0);
  assert(images.every(image=>image.src===''));
});

test('ready raster fallback tiles survive the last incoming fade and release after it finishes', async t => {
  const {host,window}=setup();
  const animations=[];
  const proto=window.SVGElement.prototype;
  const original=Object.getOwnPropertyDescriptor(proto,'animate');
  Object.defineProperty(proto,'animate',{configurable:true,value(){
    let finish;
    const finished=new Promise(resolve=>{finish=resolve;});
    const animation={finished,finish,cancel:finish};
    animations.push(animation);
    return animation;
  }});
  const map=unwrap(createMap(host,data,{projection:'mercator',rasterLayers:[layer()]}));
  t.after(()=>{
    map.destroy();
    if(original)Object.defineProperty(proto,'animate',original);
    else delete proto.animate;
  });
  const active=()=>[...host.querySelectorAll('[data-raster-tile]')];
  const fallback=()=>host.querySelectorAll('[data-raster-fallback-tile]').length;
  for(const tile of active())tile.dispatchEvent(new window.Event('load'));
  map.zoomBy(2);
  assert.ok(fallback()>0);
  for(const tile of active())tile.dispatchEvent(new window.Event('load'));
  assert.ok(animations.length>0);
  for(const animation of animations.slice(0,-1))animation.finish();
  await Promise.resolve();
  assert.ok(fallback()>0);
  animations.at(-1).finish();
  await Promise.resolve();
  assert.equal(fallback(),0);
});

test('one ready raster level follows zoom, stays during errors, and can return without fresh nodes',()=>{
  const {host,window}=setup(),prepared=layer(),events=[];
  const map=unwrap(createMap(host,data,{
    projection:'mercator',rasterLayers:[prepared],onRasterTileEvent:event=>events.push(event),
  }));
  const active=()=>[...host.querySelectorAll('[data-raster-tile]')];
  const fallback=()=>[...host.querySelectorAll('[data-raster-fallback-tile]')];
  const initial=active();
  const initialZoom=map.getFrame().rasterLayers[0].zoom;
  for(const node of initial)node.dispatchEvent(new window.Event('load'));
  const eventCount=events.length;
  const firstWidth=Number(initial[0].getAttribute('width'));

  map.zoomBy(2);
  const pending=active();
  assert(map.getFrame().rasterLayers[0].zoom>initialZoom);
  assert(fallback().length>0);
  assert(Number(fallback()[0].getAttribute('width'))>firstWidth);
  assert(fallback().every(node=>initial.includes(node)));
  assert(!map.exportSvg().includes('data-raster-fallback-tile'));

  map.zoomBy(2);
  assert(fallback().length>0);
  assert(fallback().every(node=>initial.includes(node)));
  const superseded=pending[0];
  superseded.dispatchEvent(new window.Event('load'));
  assert.equal(events.length,eventCount);
  assert.equal(superseded.getAttribute('href'),null);

  active()[0].dispatchEvent(new window.Event('error'));
  assert.equal(events.at(-1).status,'error');
  assert(fallback().length>0);

  map.resetView();
  assert.equal(map.getFrame().rasterLayers[0].zoom,initialZoom);
  assert.equal(fallback().length,0);
  assert(active().some(node=>initial.includes(node)));
  for(const node of active())node.dispatchEvent(new window.Event('load'));
  map.zoomBy(2);
  assert(fallback().length>0);
  for(const node of active())node.dispatchEvent(new window.Event('load'));
  assert.equal(fallback().length,0);
  assert(active().every(node=>!node.hasAttribute('data-raster-fallback-tile')));

  map.zoomBy(2);
  const owned=[...fallback(),...active()];
  assert(fallback().length>0);
  unwrap(map.updateOptions({rasterLayers:[layer('/replacement/{z}/{x}/{y}.png')]}));
  assert.equal(fallback().length,0);
  assert(owned.every(node=>node.getAttribute('href')===null));

  map.destroy();
  assert.equal(host.querySelector('[data-raster-tile]'),null);
});
