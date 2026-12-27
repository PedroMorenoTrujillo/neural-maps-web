// Chromium acceptance for delayed and missing loopback tiles and native motion preferences.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {browserCoverage} from './browser-coverage.mjs';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const opts={absWorkingDir:root,stdin:{resolveDir:root,contents:`
export {createMap} from '@neural-maps/web/map';
export {createMapMotion} from '@neural-maps/web/motion';
export {createDrilldown} from '@neural-maps/web';
export {prepareMap,prepareRasterLayer,prepareProviderRasterLayer,getRasterProviderInfo} from '@neural-maps/core';
`},bundle:true,format:'esm',target:'es2022',write:false};
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const sdk=(await build({...opts,external:coverage?.external})).outputFiles[0].contents;
const rgba=[
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMI7j/2H4QZYAwAWxgKndWyyTMAAAAASUVORK5CYII=','base64'),
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGNI2Zr7H4QZYAwAV7QKFbwXSxQAAAAASUVORK5CYII=','base64'),
];
const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="map"></div><div id="detail"></div>
<script type="module">
import * as sdk from './sdk.js';
window.ok=result=>{if(result.status==='invalid')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;};
window.source={title:'Authored local XYZ fixture',url:location.origin+'/policy',license:'Authored PNG',version:'1',attribution:'Fixture coverage · Attribution <literal>'};
window.geo=(id,bounds)=>ok(sdk.prepareMap({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[bounds]}}]},{source}));
const empty=ok(sdk.prepareMap({type:'FeatureCollection',features:[]},{source}));
window.events=[];
window.initRaster=(prefix='normal',ordered=false)=>{
  window.raster?.destroy();
  events.length=0;
  const layer=ok(sdk.prepareRasterLayer({id:'base',urlTemplate:'/tiles/'+prefix+'/{z}/{x}/{y}.png',source,wrapX:true}));
  window.raster=ok(sdk.createMap(document.querySelector('#map'),empty,{
    projection:'mercator',height:360,rasterLayers:[layer],appearance:{credits:false},
    ...(ordered?{layerOrder:[{target:{kind:'raster',layerId:'base'},zIndex:30}]}:{}),
    onRasterTileEvent(event){
      const active=[...document.querySelectorAll('#map image[data-raster-tile]')].find(image=>image.getAttribute('data-raster-tile')===event.tile.key);
      events.push({key:event.tile.key,status:event.status,animated:!!active?.getAnimations().length});
    },
  }));
};
window.zoomRaster=zoom=>ok(raster.setCamera({...raster.getFrame().camera,zoom}));
window.credits=()=>[...document.querySelectorAll('#map .nm-raster-credits a')].map(node=>[node.textContent,node.href]);
window.tileZoom=()=>raster.getFrame().rasterLayers[0].zoom;
window.tilesReady=()=>{
  const active=[...document.querySelectorAll('#map image[data-raster-tile]')];
  return active.length>0&&active.every(node=>events.some(event=>event.key===node.getAttribute('data-raster-tile')&&event.status==='loaded'));
};
const parent=geo('parent',[[-20,-10],[20,-10],[20,10],[-20,10],[-20,-10]]);
const child=geo('child',[[0,0],[5,0],[5,3],[0,3],[0,0]]);
window.initNavigation=()=>{
  window.detailMap?.destroy();
  window.detailMap=ok(sdk.createMap(document.querySelector('#detail'),parent,{height:300}));
  ok(detailMap.setCamera({zoom:2,panX:8,panY:-4}));
  window.navigationErrors=[];
  window.navigatorOwner=ok(sdk.createDrilldown(detailMap,{
    root:{id:'root',title:'Parent',data:parent,links:{parent:'child'}},
    levels:[{id:'child',title:'Child',data:child}],
    transition:{duration:600,easing:'linear',reducedMotion:'respect'},
    onError:error=>navigationErrors.push(error),
  }));
};
window.newMotion=options=>ok(sdk.createMapMotion(detailMap,options));
window.providerFixture=()=>{
  const versions=sdk.prepareProviderRasterLayer({id:'pine',provider:'thunderforest',theme:'outdoors',retina:true,apiKey:'fixture&value'});
  const themed=ok(versions);
  const stadia=ok(sdk.prepareProviderRasterLayer({id:'water',provider:'stamen',theme:'watercolor',auth:'domain'}));
  const custom=ok(sdk.prepareRasterLayer({id:'custom',urlTemplate:'https://{s}.example.test/{z}/{x}/{y}.png',subdomains:['a','b'],minZoom:2,maxZoom:6,source}));
  return {themed:themed.urlTemplate,credits:themed.source.attribution,stadia:stadia.urlTemplate,subdomains:custom.subdomains,limits:[custom.minZoom,custom.maxZoom],
    policy:ok(sdk.getRasterProviderInfo('osm')).policyURL,lima:sdk.prepareProviderRasterLayer({id:'missing',provider:'limaLabs'}).diagnostic.code};
};
window.ready=true;
</script>`;

let gate=()=>false,fail=()=>false,browser;
const responses=new Map(),requests=[];
const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/'){
    res.writeHead(200,{'content-type':'text/html'});
    res.end(coverage?.document(html)??html);
  }else if(path==='/sdk.js'){
    res.writeHead(200,{'content-type':'text/javascript'});
    res.end(sdk);
  }else if(path.startsWith('/tiles/')){
    const [, ,prefix,z,x,y]=path.split('/'),tile={prefix,z:Number(z),x,y};
    requests.push(tile);
    const send=()=>{
      if(res.destroyed)return;
      if(fail(tile)){res.writeHead(404);res.end();return;}
      res.writeHead(200,{'content-type':'image/png','cache-control':'public,max-age=600'});
      res.end(rgba[tile.z%2]);
    };
    if(gate(tile)){
      responses.set(res,send);
      res.on('close',()=>responses.delete(res));
    }else send();
  }else{
    res.writeHead(404);
    res.end();
  }
});
function release(){
  gate=()=>false;
  for(const send of responses.values())send();
  responses.clear();
}
const result={browser:'',raster:[],motion:[],providers:false,errors:[],external:[]};
try{
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  result.browser=browser.version();
  const page=await browser.newPage({viewport:{width:860,height:900},reducedMotion:'no-preference'});
  page.on('pageerror',error=>result.errors.push(error.message));
  page.on('request',req=>{if(!req.url().startsWith(origin+'/'))result.external.push(req.url());});
  await coverage?.start(page,origin);
  await page.goto(origin);
  await page.waitForFunction(()=>window.ready);
  const active=page.locator('#map image[data-raster-tile]'),fallback=page.locator('#map image[data-raster-fallback-tile]');
  for(const ordered of [false,true]){
    const prefix=ordered?'ordered':'normal';
    await page.evaluate(({prefix,ordered})=>initRaster(prefix,ordered),{prefix,ordered});
    await page.waitForFunction(()=>tilesReady());
    assert.equal(await page.locator('#map [data-map-ordered-surfaces]').count()>0,ordered);
    const original=await page.evaluate(()=>tileZoom());
    const firstWidth=Number(await active.first().getAttribute('width'));
    const initialRequests=requests.length;
    await page.evaluate(()=>{window.initialNodes=[...document.querySelectorAll('#map image[data-raster-tile]')];});
    gate=tile=>tile.prefix===prefix&&tile.z>original;
    await page.evaluate(()=>zoomRaster(2));
    assert.equal(await page.evaluate(()=>tileZoom()),original+1);
    assert(await fallback.count()>0);
    assert.equal(Number(await fallback.first().getAttribute('width')),firstWidth*2);
    assert.equal(await fallback.first().getAttribute('data-raster-tile'),null);
    assert(await page.evaluate(()=>[...document.querySelectorAll('#map image[data-raster-fallback-tile]')].every(node=>initialNodes.includes(node))));
    assert.equal(await page.evaluate(()=>raster.exportSvg().includes('data-raster-fallback-tile')),false);

    await page.evaluate(()=>zoomRaster(4));
    const latest=await page.evaluate(()=>tileZoom());
    assert(latest>original+1);
    assert(await fallback.count()>0);
    fail=tile=>tile.prefix===prefix&&tile.z===latest;
    release();
    await page.waitForFunction(()=>events.some(event=>event.status==='error'));
    assert(await fallback.count()>0);

    await page.evaluate(()=>zoomRaster(1));
    await page.waitForFunction(()=>tilesReady());
    assert.equal(await fallback.count(),0);
    assert(await page.evaluate(()=>[...document.querySelectorAll('#map image[data-raster-tile]')].some(node=>initialNodes.includes(node))));
    assert.equal(requests.slice(initialRequests).filter(tile=>tile.prefix===prefix&&tile.z===original).length,0);
    fail=()=>false;

    await page.evaluate(()=>{events.length=0;zoomRaster(8);});
    await page.waitForFunction(()=>tilesReady());
    assert.equal(await page.evaluate(()=>events.some(event=>event.animated)),true);
    await fallback.first().waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>credits()),[['Fixture coverage · Attribution <literal>',origin+'/policy']]);
    assert.equal(await page.locator('#map .nm-raster-credits literal').count(),0);
    await page.evaluate(()=>raster.destroy());
    assert.equal(await active.count(),0);
    result.raster.push({ordered,initialZoom:original,loaded:true,delayedFallback:true,aligned:true,errorFallback:true,cacheReuse:true,fade:true,cleaned:true});
  }

  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:900});
  await page.evaluate(()=>initRaster('reduced'));
  await page.waitForFunction(()=>tilesReady());
  await page.evaluate(()=>{events.length=0;zoomRaster(2);});
  await page.waitForFunction(()=>tilesReady());
  assert.equal(await fallback.count(),0);
  assert.equal(await page.evaluate(()=>events.some(event=>event.animated)),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.evaluate(()=>raster.destroy());
  result.raster.push({width:390,preference:'reduce',fade:false,horizontalOverflow:false});

  const providers=await page.evaluate(()=>providerFixture());
  assert.equal(providers.themed,'https://api.thunderforest.com/outdoors/{z}/{x}/{y}@2x.png?apikey=fixture%26value');
  assert(providers.credits.includes('© Thunderforest')&&providers.credits.includes('© OpenStreetMap'));
  assert.equal(providers.stadia,'https://tiles.stadiamaps.com/tiles/stamen_watercolor/{z}/{x}/{y}.jpg');
  assert.deepEqual(providers.subdomains,['a','b']);
  assert.deepEqual(providers.limits,[2,6]);
  assert.equal(providers.lima,'RASTER_PROVIDER_UNAVAILABLE');
  assert(providers.policy.startsWith('https://operations.osmfoundation.org/'));
  result.providers=true;

  await page.evaluate(()=>initNavigation());
  const reduced=await page.evaluate(async()=>{
    ok(await navigatorOwner.drillFeature('parent'));
    const down={path:navigatorOwner.getState().path.map(level=>level.id),opacity:detailMap.getElement().style.opacity};
    ok(navigatorOwner.drillUp());
    return {down,up:detailMap.getFrame().camera,opacity:detailMap.getElement().style.opacity};
  });
  assert.deepEqual(reduced,{down:{path:['root','child'],opacity:''},up:{zoom:2,panX:8,panY:-4},opacity:''});
  result.motion.push({reducedDrilldown:true,originalParentCamera:true,noOpacityFlash:true});
  await page.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await page.evaluate(async()=>{
    ok(await navigatorOwner.drillFeature('parent'));
    return detailMap.getElement().style.opacity;
  }),'0');
  await page.waitForFunction(()=>navigationErrors.length||Number(detailMap.getElement().style.opacity)>0&&Number(detailMap.getElement().style.opacity)<1);
  assert.deepEqual(await page.evaluate(()=>navigationErrors),[]);
  assert.equal(await page.evaluate(()=>{
    ok(navigatorOwner.drillUp());
    return detailMap.getElement().style.opacity;
  }),'0');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>detailMap.getElement().style.opacity==='');
  assert.deepEqual(await page.evaluate(()=>detailMap.getFrame().camera),{zoom:2,panX:8,panY:-4});
  result.motion.push({acceptedDownFade:true,acceptedUpFade:true,reducedPreferenceFinishesActiveFade:true});

  await page.emulateMedia({reducedMotion:'no-preference'});
  const camera=await page.evaluate(async()=>{
    window.states=[];
    const motion=newMotion({duration:120,easing:'easeInOut',onState:state=>states.push(state)});
    const end=ok(await motion.animateCamera({zoom:3,panX:8,panY:-4}));
    motion.destroy();
    return {end,intermediate:states.some(state=>state.status==='running'&&state.progress>0&&state.progress<1),camera:detailMap.getFrame().camera};
  });
  assert.equal(camera.end.duration,120);
  assert.equal(camera.end.progress,1);
  assert.equal(camera.end.applied,true);
  assert.equal(camera.intermediate,true);
  assert.deepEqual(camera.camera,{zoom:3,panX:8,panY:-4});
  await page.evaluate(()=>detailMap.destroy());
  assert.equal(await page.locator('#detail .nm-map').count(),0);
  result.motion.push({cameraDuration:120,easeInOut:true,intermediateFrame:true,exactCamera:true,cleaned:true});
  assert.deepEqual(result.external,[]);
  assert.deepEqual(result.errors,[]);
  await coverage?.stop(page);await coverage?.write();
  const report=JSON.stringify(result,null,2)+'\n';
  if(process.env.NEURAL_MAPS_RASTER_MOTION_REPORT)await writeFile(process.env.NEURAL_MAPS_RASTER_MOTION_REPORT,report);
  process.stdout.write(report);
}finally{
  release();
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
