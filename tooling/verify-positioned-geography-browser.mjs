import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const source=`
import {createProjection,prepareMap,preparePositionedPointLayer,createMap,createPointEditor} from './src/index.ts';
import {getMapPoint,hitTestPoint,hitTestMap,lonLatToPixel,projectedToPixel} from '@neural-maps/core';
const ok=r=>{if(r.status!=='ok')throw Error(r.diagnostic.code+': '+r.diagnostic.message);return r.value;};
const box=(west,south,east,north)=>[[west,south],[east,south],[east,north],[west,north],[west,south]];
const geo=(id,rings)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:rings}});
const source={title:'Position and rotation fixture',url:'local:',license:'Test',version:'1',attribution:'Original authored coordinates'};
const raw={type:'FeatureCollection',features:[geo('land',[box(-20,-20,20,20)]),geo('island',[box(55,0,70,15)])]};
const data=ok(prepareMap(raw,{source})),pro=createProjection('mercator'),xy=pro.forward([-12,4]);
const layer=ok(preparePositionedPointLayer([
  {id:'xy',placement:{type:'projected',coordinate:xy,projection:pro,offset:{x:10,y:7}},color:'#1177cc'},
  {id:'region',placement:{type:'region',id:'land',offset:{x:28,y:-19}},color:'#cc2277'},
  {id:'inset-point',placement:{type:'region',id:'island',offset:{x:-13,y:15}},color:'#226611'}
],{id:'points',radius:8,strokeWidth:0,opacity:1},data));
const map=ok(createMap(document.querySelector('#map'),data,{width:800,height:460,projection:pro,pointLayers:[layer],showControls:false,credits:{enabled:false},insets:[{id:'inset',featureIds:['island'],projection:'equalEarth',viewport:{x:590,y:270,width:200,height:178,units:'pixels'}}]}));
const bands=ok(prepareMap(geo('band',[box(-180,-80,180,80),box(-5,-5,5,5)]),{source}));
const earth=ok(createMap(document.querySelector('#earth'),bands,{width:600,height:360,projection:'orthographic',showControls:false,credits:{enabled:false},appearance:{regions:{fill:'#4477aa'}}}));
window.inputs=(renderer,variant)=>{
  const projection=variant?'equirectangular':pro;
  ok(map.updateOptions({pointRenderer:renderer,projection}));
  ok(map.setCamera({zoom:variant?1.3:1,panX:variant?8:0,panY:variant?-7:0}));
  ok(map.setInsetCamera('inset',{zoom:variant?1.25:1,panX:variant?3:0,panY:variant?-3:0}));
  const frame=map.getFrame(),main=map.getElement().querySelector('.nm-map-surface'),outer=main.getBoundingClientRect();
  const xml=new DOMParser().parseFromString(map.exportSvg(),'image/svg+xml');
  const read=(id,viewId='main')=>{
    const point=getMapPoint(frame,'points',id,viewId),owner=viewId==='main'?frame:frame.insets.find(v=>v.id===viewId).frame;
    if(!point)throw Error('missing '+id);
    const child=owner===frame?point:getMapPoint(owner,'points',id);
    const base=id==='xy'&&!variant?projectedToPixel(frame,xy):lonLatToPixel(owner,point.coordinate,'main');
    const expected=[base.x+point.placement.offset.x,base.y+point.placement.offset.y];
    const selector='[data-point="'+id+'"]',live=main.querySelector(selector),exported=xml.querySelector(selector),position=[child.x,child.y];
    return {id,viewId,position,expected,location:[point.x*outer.width/frame.width,point.y*outer.height/frame.height],color:point.color,
      hit:hitTestPoint(frame,point.x,point.y)?.id,svg:exported?.getAttribute('transform'),live:live?.getAttribute('transform')};
  };
  return {actual:main.dataset.pointRenderer,points:[read('xy'),read('region'),read('inset-point','inset')],width:outer.width,height:outer.height};
};
window.band=variant=>{
 const projection=variant?{name:'orthographic',rotation:[0,-90,39]}:'orthographic';
 ok(earth.updateOptions({projection}));
 const frame=earth.getFrame(),el=earth.getElement(),path=el.querySelector('[data-region-fill]'),svg=el.querySelector('svg[data-neural-map]');
 const samples=variant?[[[-129,-39],true],[[-129,-33],true],[[51,-33],true],[[0,-89],false]]:[[[0,0],false],[[20,20],true],[[80,75],true],[[5,86],false]];
 const matrix=svg.getScreenCTM();
 return samples.map(([coordinate,expected])=>{const p=lonLatToPixel(frame,coordinate),local=new DOMPoint(p.x,p.y).matrixTransform(matrix).matrixTransform(path.getScreenCTM().inverse());return {coordinate,expected,svg:path.isPointInFill(local),core:hitTestMap(frame,p.x,p.y)?.id==='band'};});
};
window.startEditor=()=>{let commits=0;const editor=ok(createPointEditor(map,{onCommit(){commits++;}}));window.editorState=()=>({dragging:editor.isDragging(),commits});};
`;
const bundle=await build({stdin:{contents:source,resolveDir:root,sourcefile:'positioned-point-browser.mjs'},bundle:true,format:'esm',write:false});
const html='<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;background:#fff"><div id="map" style="width:800px"></div><div id="earth" style="width:600px"></div><script type="module" src="/main.js"></script>';
let browser;
try{
 browser=await chromium.launch({...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const cases=[];
 for(const dpr of [1,2]){
  const page=await browser.newPage({viewport:{width:900,height:1040},deviceScaleFactor:dpr}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://neural.test/**',route=>{const js=route.request().url().endsWith('main.js');return route.fulfill({contentType:js?'text/javascript':'text/html',body:js?Buffer.from(bundle.outputFiles[0].contents):html});});
  await page.goto('http://neural.test/');
  await page.waitForFunction(()=>typeof window.inputs==='function',undefined,{timeout:10000}).catch(error=>{throw errors.length?new Error(errors.join('\n')):error;});
  for(const renderer of ['svg','canvas'])for(const variant of [false,true]){
    const result=await page.evaluate(({renderer,variant})=>window.inputs(renderer,variant),{renderer,variant});
    assert.equal(result.actual,renderer);
    const shot=await page.locator('#map .nm-map-surface').first().screenshot();
    const pixels=await page.evaluate(async ({image,points,width,height})=>{
      const bitmap=new Image();bitmap.src='data:image/png;base64,'+image;await bitmap.decode();const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);
      return points.map(p=>[...ctx.getImageData(Math.round(p.location[0]*c.width/width),Math.round(p.location[1]*c.height/height),1,1).data]);
    },{image:shot.toString('base64'),...result});
    for(const [i,p] of result.points.entries()){
      assert.equal(p.hit,p.id);
      assert(Math.hypot(p.position[0]-p.expected[0],p.position[1]-p.expected[1])<1e-8,JSON.stringify({p,result}));
      assert.equal(p.svg,'translate('+p.position.join(',')+')');
      if(renderer==='svg')assert.equal(p.live,p.svg);
      const expected=[1,3,5].map(index=>parseInt(p.color.slice(index,index+2),16)).concat(255);
      assert.deepEqual(pixels[i],expected,JSON.stringify({renderer,variant,dpr,p}));
    }
    cases.push({renderer,variant,dpr,svgExport:true,pickedPixels:3});
  }
  for(const variant of [false,true]){
    const band=await page.evaluate(variant=>window.band(variant),variant);
    for(const sample of band){assert.equal(sample.svg,sample.expected,JSON.stringify(sample));assert.equal(sample.core,sample.expected,JSON.stringify(sample));}
    cases.push({dpr,rotation:variant?'polar/rolled':'equatorial',bandSvgAndPicking:4});
  }
  await page.evaluate(()=>window.startEditor());
  const state=await page.evaluate(()=>window.inputs('svg',false));
  const box=await page.locator('#map .nm-map-surface').first().boundingBox(),target=state.points.find(p=>p.id==='region').location;
  await page.mouse.move(box.x+target[0],box.y+target[1]);
  await page.mouse.down();
  assert.equal((await page.evaluate(()=>window.editorState())).dragging,false);
  await page.mouse.up();
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log(JSON.stringify({browser:browser.version(),cases},null,2));
}finally{await browser?.close();}
