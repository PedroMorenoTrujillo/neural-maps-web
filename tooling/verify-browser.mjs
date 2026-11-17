// Optional acceptance checks against real Chromium. No hardware-FPS or physical-device claim.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const directory=await mkdtemp(join(tmpdir(),'neural-maps-browser-')),reportPath=new URL('../artifacts/browser-verification.json',import.meta.url),results=[];
let browser,server;
try{
 await build({entryPoints:[fileURLToPath(new URL('../src/index.ts',import.meta.url))],outfile:join(directory,'sdk.js'),bundle:true,format:'esm',target:'es2022'});
 const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#ff00ff"><div id="host" style="margin:20px;width:min(400px,calc(100vw - 40px))"></div><script type="module">
 import * as sdk from './sdk.js';window.sdk=sdk;window.ok=r=>{if(r.status!=='ok')throw Error(r.diagnostic.code+': '+r.diagnostic.message);return r.value};
 const data=ok(sdk.prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'original',properties:{name:'Original'},geometry:{type:'Polygon',coordinates:[[[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]]}}]},{source:{title:'Browser fixture',url:'local:',license:'Fixture',version:'1',attribution:'Original source'}}));
 window.layer=ok(sdk.preparePointLayer([{id:'original-point',coordinate:[0,0],value:0}],{id:'points',radius:256,opacity:1,color:'#0000ff',strokeWidth:0}));
 window.map=ok(sdk.createMap(document.getElementById('host'),data,{width:400,height:300,pointLayers:[layer],pointRenderer:'canvas',showControls:false,appearance:{background:'#ffffff',border:{radius:48,width:6,color:'#00ff00'}}}));window.ready=true;
 </script></body></html>`;
 const bundle=await readFile(join(directory,'sdk.js'));
 server=createServer((req,res)=>{if(req.url==='/sdk.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle);}else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);}else{res.statusCode=404;res.end();}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});const address=server.address(),url='http://127.0.0.1:'+address.port;
 browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const errors=[],context=await browser.newContext({viewport:{width:700,height:500}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.waitForFunction(()=>window.ready);
 for(const renderer of ['svg','canvas','webgl'])for(const custom of [false,true]){
  await page.evaluate(({renderer,custom})=>ok(map.updateOptions({pointRenderer:renderer,layerOrder:custom?[{target:{kind:'point',layerId:'points'},zIndex:1}]:undefined})),{renderer,custom});
  for(const radius of [48,12]){
   await page.evaluate(radius=>{ok(map.updateOptions({appearance:{background:'#ffffff',border:{radius,width:6,color:'#00ff00'}}}));ok(map.setCamera({zoom:1.2,panX:5,panY:2}))},radius);
   const screenshot=await page.locator('.nm-map-surface').screenshot(),pixels=await page.evaluate(async png=>{const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return [[1,1],[Math.floor(c.width/2),2],[Math.floor(c.width/2),Math.floor(c.height/2)]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data].slice(0,3))},screenshot.toString('base64'));
   assert.deepEqual(pixels,[[255,0,255],[0,255,0],[0,0,255]],JSON.stringify({renderer,custom,radius,pixels}));
   const actual=await page.evaluate(()=>document.querySelector('.nm-map-surface').dataset.pointRenderer);assert.equal(actual,renderer);results.push({renderer,custom,radius,roundedCorner:true,foregroundBorder:true,pointFill:true});
  }
  console.log('Chromium corners:',renderer,custom?'custom order':'default order','passed');
 }
 await context.close();
 const phoneContext=await browser.newContext({viewport:{width:600,height:800},deviceScaleFactor:3,isMobile:true,hasTouch:true}),phone=await phoneContext.newPage(),cdp=await phoneContext.newCDPSession(phone);phone.on('pageerror',e=>errors.push(e.message));await phone.goto(url);await phone.waitForFunction(()=>window.ready);
 for(const renderer of ['svg','canvas','webgl']){
  await phone.evaluate(renderer=>{ok(map.updateOptions({pointRenderer:renderer}));map.resetView()},renderer);const r=await phone.locator('.nm-map-surface').boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+8*i,y:y+3*i,id:1}]});await phone.waitForTimeout(20)}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});const pan=await phone.evaluate(()=>map.getFrame().camera);assert(pan.panX>30&&pan.panY>10,JSON.stringify({renderer,pan}));
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-30,y,id:1},{x:x+30,y,id:2}]});for(let i=1;i<=6;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-30-i*5,y,id:1},{x:x+30+i*5,y,id:2}]});await phone.waitForTimeout(20)}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});const pinch=await phone.evaluate(()=>map.getFrame().camera);assert(pinch.zoom>1.8&&Object.values(pinch).every(Number.isFinite),JSON.stringify({renderer,pinch}));results.push({renderer,touchPan:true,pinch:true,pan,pinchCamera:pinch});console.log('Chromium emulated touch:',renderer,'passed');
 }
 for(const width of [320,390,549,768]){await phone.setViewportSize({width,height:844});await phone.evaluate(width=>ok(map.updateOptions({width:width-40,height:300})),width);assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),width);results.push({viewport:width,horizontalOverflow:false});}
 assert.deepEqual(errors,[]);await mkdir(new URL('../artifacts/',import.meta.url),{recursive:true});await writeFile(reportPath,JSON.stringify({schema:'neural-maps-browser-verification/1',browser:browser.version(),results,errors,limits:'Chromium headless; CDP-emulated touch and DPR3; WebGL may use software rendering. No physical mobile, hardware GPU, Safari/Firefox, screen-reader or FPS certification.'},null,2)+'\n');console.log('Report:',fileURLToPath(reportPath));
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
