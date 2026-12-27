// Optional acceptance checks against real Chromium. No hardware-FPS or physical-device claim.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {browserCoverage} from './browser-coverage.mjs';
import {verifyContourOverlay} from './verify-contour-overlay.mjs';
import {verifyDataMotion} from './verify-data-motion.mjs';
const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const directory=await mkdtemp(join(tmpdir(),'neural-maps-browser-')),reportPath=new URL('../artifacts/browser-verification.json',import.meta.url),results=[];
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
let browser,server;
try{
 if(!coverage) await build({entryPoints:[fileURLToPath(new URL('../src/index.ts',import.meta.url))],outfile:join(directory,'sdk.js'),bundle:true,format:'esm',target:'es2022'});
 const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${coverage?.importMap??''}</head><body style="margin:0;background:#ff00ff"><div id="host" style="margin:20px;width:min(400px,calc(100vw - 40px))"></div><script type="module">
 import * as sdk from '${coverage?'/maps/index.js':'./sdk.js'}';window.sdk=sdk;window.ok=r=>{if(r.status!=='ok')throw Error(r.diagnostic.code+': '+r.diagnostic.message);return r.value};
 const data=ok(sdk.prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'original',properties:{name:'Original'},geometry:{type:'Polygon',coordinates:[[[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]]}}]},{source:{title:'Browser fixture',url:'local:',license:'Fixture',version:'1',attribution:'Original source'}}));
 window.layer=ok(sdk.preparePointLayer([{id:'original-point',coordinate:[0,0],value:0}],{id:'points',radius:256,opacity:1,color:'#0000ff',strokeWidth:0}));
 window.map=ok(sdk.createMap(document.getElementById('host'),data,{width:400,height:300,pointLayers:[layer],pointRenderer:'canvas',showControls:false,appearance:{background:'#ffffff',border:{radius:48,width:6,color:'#00ff00'}}}));window.ready=true;
 </script></body></html>`;
 const bundle=coverage?undefined:await readFile(join(directory,'sdk.js'));
 server=createServer(async (req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  try{
   const asset=req.url==='/sdk.js'?bundle:await coverage?.asset(req.url);
   if(asset){res.setHeader('Content-Type','text/javascript');res.end(asset);return;}
  }catch(error){if(error.code!=='ENOENT'){res.writeHead(500).end();return;}}
  res.writeHead(404).end();
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});const address=server.address(),url='http://127.0.0.1:'+address.port;
 browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const errors=[],context=await browser.newContext({viewport:{width:700,height:500}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await coverage?.start(page);await page.goto(url);await page.waitForFunction(()=>window.ready);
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
 const exported=await page.evaluate(async()=>{
  const before=map.getFrame();
  const actions=ok(sdk.createMapExportActions(map,{
   items:[
    {id:'png',label:'PNG',kind:'png',options:{width:120,scale:1}},
    {id:'jpeg',label:'JPEG',kind:'jpeg',fileName:'mapa',options:{width:120,scale:1}},
    {id:'webp',label:'WebP',kind:'webp',options:{width:120,scale:1}},
    {id:'pdf',label:'PDF',kind:'pdf',options:{width:120,scale:1,title:'Original map'}},
    {id:'csv',label:'CSV',kind:'csv'},
   ],
  }));
  try{
   const details=[];
   for(const kind of ['png','jpeg','webp']){
    const {blob,fileName}=ok(await actions.invoke(kind));
    const bitmap=await createImageBitmap(blob);
    details.push([kind,fileName,blob.type,bitmap.width,bitmap.height]);
    bitmap.close();
   }
   const pdf=ok(await actions.invoke('pdf')),csv=ok(await actions.invoke('csv')),png=await map.exportPng();
   return {
    details, pdf:[pdf.fileName,pdf.blob.type,(await pdf.blob.text()).startsWith('%PDF-')],
    csv:[csv.fileName,(await csv.blob.text()).includes('original')],
    png:png.type, sameFrame:map.getFrame()===before,
   };
  }finally{actions.destroy();}
 });
 assert.deepEqual(exported,{
  details:[
   ['png','neural-map.png','image/png',120,90],
   ['jpeg','mapa.jpg','image/jpeg',120,90],
   ['webp','neural-map.webp','image/webp',120,90],
  ],
  pdf:['neural-map.pdf','application/pdf',true],csv:['neural-map.csv',true],png:'image/png',sameFrame:true,
 });
 results.push({exportFormats:['png','jpeg','webp','pdf','csv'],exportPreservedFrame:true});
 await verifyContourOverlay(page);
 results.push({contourOverlay:true,contourExport:true,contourCancelledStaleRender:true});
 await verifyDataMotion(page);
 results.push({nativeRafDataMotion:true,cancelPreservedAcceptedData:true});
 const controls=page.locator('.nm-map-controls');
 const styled=await context.newPage();styled.on('pageerror',e=>errors.push(e.message));await coverage?.start(styled);await styled.goto(url);await styled.waitForFunction(()=>window.ready);
 await styled.evaluate(()=>{
  const state={hover:{fill:'#ff0000',radiusScale:1.4},selected:{fill:'#00cc00'},inactive:{opacity:.25}};
  const points=ok(sdk.preparePointLayer([{id:'west',coordinate:[-2,0],value:0},{id:'east',coordinate:[2,0],value:7}],{id:'points',radius:10,color:'#0000ff',opacity:1,strokeWidth:0}));
  const flows=ok(sdk.prepareFlowLayer([{id:'flow',from:[-4,3],to:[4,3],weight:2}],{id:'flows',body:{shape:'ribbon',stroke:'#123456',strokeWidth:1}}));
  ok(map.updateOptions({pointLayers:[points],routeLayers:[flows],pointRenderer:'svg',selectedId:null,selectedArea:null,itemAppearance:{inactiveOpacity:.4,kinds:{point:{states:state},route:{states:{selected:{fill:'#aa00bb',stroke:'#331155',strokeWidth:3}}}}}}));
  window.selection=ok(sdk.createMapSelection(map,{mode:'multiple'}));
 });
 await styled.locator('[data-point="west"]').focus();
 await styled.waitForFunction(()=>getComputedStyle(document.querySelector('[data-point="west"] circle')).fill==='rgb(255, 0, 0)');
 assert(await styled.locator('[data-point="west"] [data-map-item-scaled]').evaluate(node=>getComputedStyle(node).transform!=='none'));
 await styled.evaluate(()=>ok(selection.setSelected([{kind:'point',layerId:'points',id:'west'},{kind:'route',layerId:'flows',id:'flow'}])));
 const selectedAppearance=await styled.evaluate(()=>{
  const svg=new DOMParser().parseFromString(map.exportSvg(),'image/svg+xml');
  return [getComputedStyle(document.querySelector('[data-point="west"] circle')).fill,getComputedStyle(document.querySelector('[data-route="flow"] [data-flow-fill]')).fill,getComputedStyle(document.querySelector('[data-route="flow"] [data-flow-stroke]')).stroke,svg.querySelector('[data-point="west"]').getAttribute('data-map-item-state'),!!svg.querySelector('[data-map-item-state="hover"]')];
 });
 assert.deepEqual(selectedAppearance,['rgb(0, 204, 0)','rgb(170, 0, 187)','rgb(51, 17, 85)','selected',false]);
 await styled.waitForFunction(()=>Number(getComputedStyle(document.querySelector('[data-point="east"]')).opacity)===.25);
 for(const renderer of ['canvas','webgl']){
  await styled.evaluate(renderer=>ok(map.updateOptions({pointRenderer:renderer})),renderer);
  const drawn=await styled.evaluate(()=>{
   const canvas=document.querySelector('canvas[data-point-surface]'),frame=map.getFrame(),layer=frame.pointLayers[0],ctx=canvas.getContext('2d');
   return {renderer:document.querySelector('.nm-map-surface').dataset.pointRenderer,colors:layer.points.map(point=>[...ctx.getImageData(Math.floor(point.x*canvas.width/frame.width),Math.floor(point.y*canvas.height/frame.height),1,1).data])};
  });
  assert.equal(drawn.renderer,renderer);
  assert.deepEqual(drawn.colors,[[0,204,0,255],[0,0,255,64]]);
 }
 await styled.evaluate(async()=>{
  ok(map.updateOptions({pointRenderer:'canvas'}));
  const frame=map.getFrame(),point=frame.pointLayers[0].points[1],surface=document.querySelector('.nm-map-surface'),bounds=surface.getBoundingClientRect();
  window.styleCenter=point;
  window.sampleExport=async()=>{
   const blob=await map.exportPng(),image=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
   const result=[...ctx.getImageData(Math.floor(point.x*canvas.width/frame.width),Math.floor(point.y*canvas.height/frame.height),1,1).data];image.close();return result;
  };
  window.stableEast=await sampleExport();
  surface.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:bounds.left+point.x*bounds.width/frame.width,clientY:bounds.top+point.y*bounds.height/frame.height}));
 });
 await styled.waitForFunction(()=>{
  const canvas=document.querySelector('canvas[data-point-surface]'),frame=map.getFrame(),p=styleCenter,ctx=canvas.getContext('2d');
  return ctx.getImageData(Math.floor(p.x*canvas.width/frame.width),Math.floor(p.y*canvas.height/frame.height),1,1).data[0]===255;
 });
 assert.deepEqual(await styled.evaluate(()=>sampleExport()),await styled.evaluate(()=>stableEast));
 await coverage?.stop(styled);
 await styled.close();
 results.push({itemAppearance:true,keyboardFocus:true,selectedFlowFillAndBorder:true,crossLayerInactive:true,styledCanvas:true,styledWebgl:true,stableSvg:true,stablePng:true});
 assert.equal(await controls.isHidden(),true);
 await page.evaluate(()=>{map.resetView();ok(map.updateOptions({showControls:true,pointRenderer:'svg',layerOrder:undefined,navigation:{position:'top-left',offsetX:19,offsetY:23,layout:'vertical',buttons:['reset','zoomIn'],zoomFactor:2.5,style:{background:'#102030'}}}));});
 const reset=controls.getByRole('button',{name:'Restablecer vista'}),plus=controls.getByRole('button',{name:'Acercar'});
 const resetBox=await reset.boundingBox(),plusBox=await plus.boundingBox();
 assert(plusBox.y>resetBox.y);
 assert.equal(Math.round(plusBox.x),Math.round(resetBox.x));
 assert.equal(await controls.evaluate(node=>node.style.left),'19px');
 assert.equal(await controls.evaluate(node=>node.style.top),'23px');
 assert.equal(await reset.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(16, 32, 48)');
 await plus.focus();
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>map.getFrame().camera.zoom===2.5,undefined,{timeout:3000});
 assert.equal(await page.evaluate(()=>map.getFrame().camera.zoom),2.5);
 await page.evaluate(()=>ok(map.updateOptions({navigation:{buttons:['zoomIn','reset']}})));
 assert(await plus.evaluate(node=>node===document.activeElement));
 await reset.click();
 await page.waitForFunction(()=>map.getFrame().camera.zoom===1,undefined,{timeout:3000});
 assert.equal(await page.evaluate(()=>map.getFrame().camera.zoom),1);
 await page.evaluate(()=>ok(map.updateOptions({showControls:false,navigation:undefined})));
 assert.equal(await controls.isHidden(),true);
 results.push({navigation:true,configuredOffsets:true,verticalOrder:true,focusRetained:true,zoomAndReset:true});
 await page.evaluate(()=>{
  const layer=coordinates=>ok(sdk.preparePointLayer(coordinates.map((coordinate,index)=>({id:'sample-'+index,coordinate,value:index})),{id:'cluster-fixture',cluster:{enabled:true,algorithm:'grid',cellSize:64,minPoints:2}}));
  window.clusterSelections=[];
  window.pointSelections=[];
  window.loadClusterFixture=(coincident)=>{
   map.resetView();
   ok(map.updateOptions({projection:'equirectangular',pointRenderer:'svg',pointLayers:[layer([[.3,0],[coincident ? .3 : .6,0]])],navigation:{maxClusterZoomFactor:2.5},
    onClusterSelect:group=>clusterSelections.push([...group.memberIds]),onPointSelect:point=>pointSelections.push(point.id)}));
   return map.getFrame().camera;
  };
 });
 const coincidentCamera=await page.evaluate(()=>loadClusterFixture(true));
 const clusterTarget=page.locator('[data-layer="cluster-fixture"][data-point^="cluster:"]');
 await clusterTarget.press('Enter');
 await clusterTarget.press('Enter');
 assert.deepEqual(await page.evaluate(()=>map.getFrame().camera),coincidentCamera);
 assert.deepEqual(await page.evaluate(()=>clusterSelections),[['sample-0','sample-1'],['sample-0','sample-1']]);
 const separableCamera=await page.evaluate(()=>loadClusterFixture(false));
 await clusterTarget.press('Enter');
 await page.waitForFunction(zoom=>map.getFrame().camera.zoom===zoom,separableCamera.zoom*2.5,{timeout:3000});
 const expandedCamera=await page.evaluate(()=>map.getFrame().camera);
 assert(expandedCamera.zoom>separableCamera.zoom&&expandedCamera.zoom<=separableCamera.zoom*2.5);
 await clusterTarget.press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('[data-layer="cluster-fixture"][data-point]').length===2,undefined,{timeout:3000});
 for(const id of ['sample-0','sample-1'])await page.locator(`[data-layer="cluster-fixture"][data-point="${id}"]`).press('Enter');
 assert.deepEqual(await page.evaluate(()=>pointSelections),['sample-0','sample-1']);
 results.push({coincidentClusterKeyboard:true,coincidentCameraStable:true,separableMembersIndividuallySelectable:true});
 // Exercise native RAF rendering and a rapid reversal in a real browser DOM.
 await page.evaluate(()=>{
  map.resetView();
  const points=ok(sdk.preparePointLayer([{id:'a',coordinate:[.3,0],value:0},{id:'b',coordinate:[.6,0],value:null}],{id:'points',cluster:{enabled:true,cellSize:64}}));
  ok(map.updateOptions({pointLayers:[points],pointRenderer:'svg',layerOrder:undefined,projection:'equirectangular'}));
  window.originalMotionSource=map.captureState().options.pointLayers[0];
  window.motion=ok(sdk.createMapClusterMotion(map,{duration:1000}));
  ok(map.setCamera({zoom:8,panX:0,panY:0}));
 });
 assert(await page.evaluate(()=>motion.getState().active),JSON.stringify(await page.evaluate(()=>({state:motion.getState(),count:map.getFrame().pointLayers[0].drawCount}))));
 // Wait for the visible split. The motion owner intentionally prunes tracks
 // below 2.5% opacity when a camera update supersedes the very first frames.
 await page.waitForFunction(()=>{
  const glyphs=[...document.querySelectorAll('[data-cluster-motion-key]')];
  return glyphs.length===3&&glyphs.every(g=>Number(g.getAttribute('opacity'))>=.025);
 },undefined,{timeout:3000});
 const continuity=await page.evaluate(()=>{
  const poses=()=>new Map([...document.querySelectorAll('[data-cluster-motion-key]')].map(n=>[n.getAttribute('data-cluster-motion-key'),{xy:n.getAttribute('transform').match(/translate\(([^,]+),([^\)]+)\)/).slice(1).map(Number),opacity:n.getAttribute('opacity')}]));
  const before=poses(),old=map.getFrame().viewTransform;ok(map.setCamera({zoom:1,panX:0,panY:0}));const next=poses(),now=map.getFrame().viewTransform,scale=now.scale/old.scale;
  return {active:motion.getState().active,keys:before.size,continuous:[...before].every(([key,p])=>{const q=next.get(key);return q&&q.opacity===p.opacity&&Math.abs(q.xy[0]-(p.xy[0]*scale+now.offsetX-old.offsetX*scale))<1e-7&&Math.abs(q.xy[1]-(p.xy[1]*scale+now.offsetY-old.offsetY*scale))<1e-7}),safe:!document.querySelector('[data-map-cluster-motion] [data-point], [data-map-cluster-motion] [tabindex]'),cleanExport:!map.exportSvg().includes('data-map-cluster-motion')};
 });
 assert(continuity.active&&continuity.keys>0&&continuity.continuous&&continuity.safe&&continuity.cleanExport,JSON.stringify(continuity));
 await page.waitForFunction(()=>!motion.getState().active,{},{timeout:3000});
 assert(await page.evaluate(()=>motion.getState().reason==='complete'&&!document.querySelector('[data-map-cluster-motion]')&&map.captureState().options.pointLayers[0]===originalMotionSource));
 await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>ok(map.setCamera({zoom:8,panX:0,panY:0})));assert.equal(await page.evaluate(()=>motion.getState().reason),'reduced-motion');await page.evaluate(()=>motion.destroy());
 results.push({clusterNativeRaf:true,rapidReversalContinuous:true,sourceIdentity:true,targetExport:true,reducedMotion:true});console.log('Chromium native RAF cluster split/reversal/reduced motion passed');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.evaluate(()=>{
  map.resetView();
  window.activations=[];
  window.edits=[];
  const points=ok(sdk.preparePointLayer([{id:'editable',coordinate:[0,0],value:0}],{id:'points',radius:11}));
  ok(map.updateOptions({pointLayers:[points],pointRenderer:'svg',onPointSelect:item=>activations.push([item.id,item.value]),navigation:{doubleClick:'feature'},interaction:{}}));
  window.originalData=map.getData();
 });
 const editable=page.locator('[data-point="editable"]');
 await editable.click();
 await editable.focus();
 await page.keyboard.press('Enter');
 assert.deepEqual(await page.evaluate(()=>activations),[['editable',0],['editable',0]]);
 const start=await editable.locator('circle:not([data-map-shape-focus])').boundingBox();
 await page.evaluate(()=>{
  window.editor=ok(sdk.createPointEditor(map,{layers:['points'],axis:'longitude',snap:.5,onCommit:proposal=>edits.push(proposal)}));
 });
 await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
 await page.mouse.down();
 await page.mouse.move(start.x+start.width/2+50,start.y+start.height/2+20,{steps:5});
 await page.mouse.up();
 assert(await page.evaluate(()=>edits.length===1&&edits[0].point.id==='editable'&&edits[0].coordinate[1]===0&&edits[0].coordinate[0]>0&&edits[0].coordinate[0]%.5===0&&map.getData()===originalData));
 assert.equal(await page.locator('[data-map-point-editor]').count(),0);
 await page.evaluate(()=>{editor.destroy();ok(map.updateOptions({pointLayers:[]}));ok(map.setCamera({zoom:.65,panX:0,panY:0}));});
 const region=page.locator('[data-feature="original"]').first();
 await region.dblclick();
 await page.waitForFunction(()=>map.getFrame().camera.zoom>.65,undefined,{timeout:3000});
 assert(await page.evaluate(()=>map.captureState().selectedId==='original'&&map.getFrame().camera.zoom>.65));
 results.push({nativePointClickAndKeyboard:true,editorLongitudeSnap:true,doubleClickRegion:true,sourceIdentity:true});

 await page.evaluate(()=>{
  map.resetView();
  ok(map.updateOptions({width:undefined,title:'Map <title>',description:'Source <description>',theme:'light',appearance:{credits:{},spacing:24,border:{width:3,radius:15},regions:{shadow:{color:'#123456',blur:2},states:{hover:{stroke:'#654321'},selected:{shadow:false},inactive:{opacity:.45}}}},showControls:true}));
  window.responsive=ok(sdk.createMapResponsive(map,{rules:[{id:'compact',condition:{maxWidth:340},options:{theme:'dark',showControls:false}}]}));
 });
 assert.equal(await page.locator('svg[data-neural-map]').getAttribute('aria-label'),'Map <title>');
 assert.equal(await page.locator('svg[data-neural-map] desc').first().textContent(),'Source <description>');
 await page.evaluate(()=>{document.getElementById('host').style.width='320px';});
 await page.waitForFunction(()=>responsive.getState().activeRuleIds.includes('compact'),{},{timeout:5000});
 assert.equal(await controls.isHidden(),true);
 assert.equal(await page.locator('.nm-map-surface').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(11, 18, 32)');
 await page.evaluate(()=>{document.getElementById('host').style.width='400px';});
 await page.waitForFunction(()=>responsive.getState().activeRuleIds.length===0);
 assert.equal(await controls.isVisible(),true);
 assert.equal(await page.locator('.nm-map-surface').evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(245, 248, 252)');
 assert.equal(await page.locator('.nm-raster-credits').textContent(),await page.evaluate(()=>map.getData().source.attribution));
 await page.evaluate(()=>map.select(null));
 assert.match(await region.evaluate(node=>getComputedStyle(node).filter),/drop-shadow/);
 await region.dispatchEvent('focusin');
 assert.equal(await region.getAttribute('data-region-state'),'hover');
 assert.equal(await region.getAttribute('stroke'),'#654321');
 await page.evaluate(()=>map.select('original'));
 assert.equal(await region.getAttribute('data-region-state'),'selected');
 assert.equal(await region.evaluate(node=>getComputedStyle(node).filter),'none');
 await region.dispatchEvent('focusout');
 await page.evaluate(()=>map.select(null));
 assert.match(await region.evaluate(node=>getComputedStyle(node).filter),/drop-shadow/);
 results.push({regionShadow:true,hoverShadowState:true,selectionPrecedence:true});

 assert(await page.evaluate(()=>map.exportSvg().includes('data-map-border')&&map.exportSvg().includes('Map &lt;title&gt;')&&map.getData()===originalData));
 results.push({responsiveHostResize:true,baseOptionsRestored:true,displayTitleAndDescription:true,themeAndSourceCredits:true});
 await coverage?.stop(page);
 await context.close();
 const phoneContext=await browser.newContext({viewport:{width:600,height:800},deviceScaleFactor:3,isMobile:true,hasTouch:true}),phone=await phoneContext.newPage(),cdp=await phoneContext.newCDPSession(phone);phone.on('pageerror',e=>errors.push(e.message));await coverage?.start(phone);await phone.goto(url);await phone.waitForFunction(()=>window.ready);
 for(const renderer of ['svg','canvas','webgl']){
  await phone.evaluate(renderer=>{ok(map.updateOptions({pointRenderer:renderer}));map.resetView()},renderer);const r=await phone.locator('.nm-map-surface').boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+8*i,y:y+3*i,id:1}]});await phone.waitForTimeout(20)}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});const pan=await phone.evaluate(()=>map.getFrame().camera);assert(pan.panX>30&&pan.panY>10,JSON.stringify({renderer,pan}));
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-30,y,id:1},{x:x+30,y,id:2}]});for(let i=1;i<=6;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-30-i*5,y,id:1},{x:x+30+i*5,y,id:2}]});await phone.waitForTimeout(20)}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});const pinch=await phone.evaluate(()=>map.getFrame().camera);assert(pinch.zoom>1.8&&Object.values(pinch).every(Number.isFinite),JSON.stringify({renderer,pinch}));results.push({renderer,touchPan:true,pinch:true,pan,pinchCamera:pinch});console.log('Chromium emulated touch:',renderer,'passed');
 }
 for(const width of [320,390,549,768]){await phone.setViewportSize({width,height:844});await phone.evaluate(width=>ok(map.updateOptions({width:width-40,height:300})),width);assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),width);results.push({viewport:width,horizontalOverflow:false});}
 await phone.evaluate(()=>{
  document.body.style.minHeight='1600px';
  map.resetView();
  window.taps=[];
  const points=ok(sdk.preparePointLayer([{id:'tap',coordinate:[0,0],value:0}],{id:'tap-layer',radius:14}));
  ok(map.updateOptions({pointLayers:[points],pointRenderer:'canvas',touchInteraction:'map',onPointSelect:item=>taps.push(item.id)}));
 });
 const target=await phone.locator('.nm-map-surface').boundingBox();
 const tapX=target.x+target.width/2,tapY=target.y+target.height/2;
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:tapX,y:tapY,id:1}]});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 assert.deepEqual(await phone.evaluate(()=>taps),['tap']);
 const touchClusterCamera=await phone.evaluate(()=>{
  window.tappedClusters=[];
  const coincident=ok(sdk.preparePointLayer([{id:'touch-a',coordinate:[0,0],value:0},{id:'touch-b',coordinate:[0,0],value:1}],
   {id:'touch-cluster',cluster:{enabled:true,algorithm:'grid',minPoints:2}}));
  ok(map.updateOptions({pointLayers:[coincident],onClusterSelect:group=>tappedClusters.push([...group.memberIds])}));
  return map.getFrame().camera;
 });
 await phone.touchscreen.tap(tapX,tapY);
 await phone.touchscreen.tap(tapX,tapY);
 assert.deepEqual(await phone.evaluate(()=>tappedClusters),[['touch-a','touch-b'],['touch-a','touch-b']]);
 assert.deepEqual(await phone.evaluate(()=>map.getFrame().camera),touchClusterCamera);
 results.push({coincidentClusterCanvasTap:true,coincidentTouchCameraStable:true});
 await phone.evaluate(()=>ok(map.updateOptions({touchInteraction:'page'})));
 const beforeScroll=await phone.evaluate(()=>({camera:map.getFrame().camera,offset:scrollY}));
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:tapX,y:tapY+60,id:1}]});
 for(let i=1;i<=5;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:tapX,y:tapY+60-i*24,id:1}]});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 await phone.waitForFunction(offset=>scrollY>offset,beforeScroll.offset);
 assert.deepEqual(await phone.evaluate(()=>map.getFrame().camera),beforeScroll.camera);
 results.push({nativeCanvasPointTap:true,pageScroll:true,pageScrollPreservesCamera:true,dpr:3});
 await coverage?.stop(phone);
 const svgPage=await browser.newPage({viewport:{width:700,height:500}});
 await coverage?.start(svgPage);
 svgPage.on('pageerror',e=>errors.push(e.message));
 await svgPage.goto(url);await svgPage.waitForFunction(()=>window.ready);
 const svgMotion=await svgPage.evaluate(()=>{
  const host=document.getElementById('host'),data=map.getData();
  map.destroy();
  const names=['izquierda','centro & <mapa>','derecha'];
  const points=names.map((name,i)=>({id:String(i),name,coordinate:[(i-1)*5,0],className:'city',radius:i+5}));
  const layer=id=>ok(sdk.preparePointLayer(points,{id,color:'#2472ce'}));
  const first=layer('primary'),second=layer('secondary');
  const liveMap=ok(sdk.createMap(host,data,{width:400,height:300,pointRenderer:'svg',pointLayers:[first,second],labels:{enabled:false}}));
  const point=(layer,id)=>host.querySelector(`[data-layer="${layer}"][data-point="${id}"]`);
  const center=point('primary','1'),other=point('secondary','1'),transform=center.getAttribute('transform');
  center.focus();
  ok(liveMap.setCamera({zoom:2,panX:35,panY:8}));
  const after=liveMap.getFrame();
  const culled=after.pointLayers[0].drawCount<first.points.length;
  const stable=center===point('primary','1')&&other===point('secondary','1')&&document.activeElement===center;
  const model=after.pointLayers[0].points.find(p=>p.id==='1');
  const moved=center.getAttribute('transform')!==transform&&center.getAttribute('transform')===`translate(${model.x},${model.y})`;
  const fixedRadius=center.querySelector('circle').getAttribute('r')==='6';
  const accessible=center.getAttribute('role')==='button'&&center.getAttribute('aria-label')===names[1]&&center.textContent===names[1]&&center.classList.contains('city');
  ok(liveMap.setCamera({zoom:1,panX:0,panY:0}));
  const ordered=liveMap.getFrame().pointLayers.every(layer=>JSON.stringify(layer.points.map(p=>p.id))===JSON.stringify([...host.querySelectorAll(`[data-point][data-layer="${layer.id}"]`)].map(node=>node.getAttribute('data-point'))));
  const wentBack=center===point('primary','1');
  const different=ok(sdk.preparePointLayer(points,{id:'primary',color:'#ff1234',symbol:'diamond'}));
  ok(liveMap.updateOptions({pointLayers:[different,second]}));
  ok(liveMap.setCamera({zoom:1.5,panX:5,panY:2}));
  const updated=point('primary','1')?.querySelector('path[data-point-symbol="diamond"]')?.getAttribute('fill')==='#ff1234';
  liveMap.destroy();
  return {culled,stable,moved,fixedRadius,accessible,ordered,wentBack,updated};
 });
 await coverage?.stop(svgPage);
 await svgPage.close();
 assert.deepEqual(svgMotion,{culled:true,stable:true,moved:true,fixedRadius:true,accessible:true,ordered:true,wentBack:true,updated:true});
 results.push({svgCameraPointIdentity:true,svgCameraCullingAndOrder:true,svgPointStyleUpdate:true});
 assert.deepEqual(errors,[]);await coverage?.write();await mkdir(new URL('../artifacts/',import.meta.url),{recursive:true});await writeFile(reportPath,JSON.stringify({schema:'neural-maps-browser-verification/1',browser:browser.version(),results,errors,limits:'Chromium headless; CDP-emulated touch and DPR3; WebGL may use software rendering. No physical mobile, hardware GPU, Safari/Firefox, screen-reader or FPS certification.'},null,2)+'\n');console.log('Report:',fileURLToPath(reportPath));
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
