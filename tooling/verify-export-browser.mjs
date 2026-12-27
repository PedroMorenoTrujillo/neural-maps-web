// Optional acceptance using installed public SDKs, synthetic geometry and loopback tiles.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {browserCoverage} from './browser-coverage.mjs';

const {chromium}=await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE??'playwright-core');
const root=fileURLToPath(new URL('../',import.meta.url));
const coverage=browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const temp=await mkdtemp(join(tmpdir(),'neural-maps-export-browser-'));
const reportPath=process.env.NEURAL_MAPS_EXPORT_BROWSER_REPORT??join(root,'artifacts','export-browser.json');
const artifacts=process.env.NEURAL_MAPS_EXPORT_ARTIFACTS??temp;
const output=join(temp,'sdk.js');
const results=[],pageErrors=[],externalRequests=[];
let browser,server,tiles;

function chunk(type,bytes){
  const payload=Buffer.concat([Buffer.from(type),bytes]),prefix=Buffer.alloc(4),suffix=Buffer.alloc(4);
  prefix.writeUInt32BE(bytes.length);
  let crc=0xffffffff;
  for(const value of payload){
    crc^=value;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  suffix.writeUInt32BE((~crc)>>>0);
  return Buffer.concat([prefix,payload,suffix]);
}
function tile(color){
  const header=Buffer.alloc(13);
  header.writeUInt32BE(16);
  header.writeUInt32BE(16,4);
  header[8]=8;
  header[9]=2;
  const row=Buffer.concat([Buffer.alloc(1),...Array.from({length:16},()=>Buffer.from(color))]);
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.concat(Array.from({length:16},()=>row)))),
    chunk('IEND',Buffer.alloc(0)),
  ]);
}
const backgroundTile=tile([52,180,143]),pointTile=tile([250,109,1]);
const listen=async server=>{
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  return 'http://127.0.0.1:'+server.address().port;
};

const html=tileOrigin=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local export test</title></head>
<body><div id="map" style="width:600px"></div><details open><summary>Export</summary><div id="actions"></div></details>
<script type="module">
import * as sdk from './sdk.js';
const expect=message=>{throw Error(message)};
const ok=result=>result.status==='ok'?result.value:expect(result.diagnostic.code+': '+result.diagnostic.message);
const check=(value,label)=>{if(!value)expect(label);};
const source={title:'Synthetic geometry',url:'local:',version:'1',license:'Test fixture',attribution:'Original source <literal>'};
const base=ok(sdk.prepareMap({type:'FeatureCollection',features:[
 {type:'Feature',id:'west',properties:{name:'West'},geometry:{type:'Polygon',coordinates:[[[-130,-22],[-77,-22],[-77,28],[-130,28],[-130,-22]]]}},
 {type:'Feature',id:'east',properties:{name:'East'},geometry:{type:'Polygon',coordinates:[[[80,5],[99,5],[99,25],[80,25],[80,5]]]}}
]}, {source}));
const raster=type=>ok(sdk.prepareRasterLayer({
 id:'xyz',urlTemplate:${JSON.stringify(tileOrigin)}+'/'+type+'/{z}/{x}/{y}.png',
 source:{...source,attribution:'Synthetic XYZ attribution'},maxZoom:2,
}));
const pin=ok(sdk.preparePointImage({width:2,height:2,anchor:[.5,.5]}));
const pointImages=ok(sdk.createPointImageResources({document,sources:[{symbol:pin,source:{url:'/point.png'}}]}));
const points=ok(sdk.preparePointLayer([
 {id:'original-pin',coordinate:[-105,42],value:0,symbol:pin,radius:12,opacity:1,strokeWidth:0},
 {id:'east-point',coordinate:[91,16],value:2,color:'#221a2c',radius:6},
],{id:'points'}));
const heat=ok(sdk.prepareGeoHeatmapLayer([
 {id:'c0',coordinate:[-12,-12],value:0},{id:'c1',coordinate:[12,-12],value:4},
 {id:'c2',coordinate:[-12,12],value:2},{id:'c3',coordinate:[12,12],value:6},
],{id:'heat',source,colSize:24,rowSize:24,colorScale:{colors:['#6829b9','#8129b9']}}));
const annotations=ok(sdk.prepareAnnotationLayer([
 {id:'note',kind:'label',anchor:{type:'pixel',x:220,y:180},text:'Export label <literal>',color:'#112233'},
],{id:'notes'}));
const loaded=new Set();
const map=ok(sdk.createMap(document.querySelector('#map'),base,{
 width:600,height:360,projection:'mercator',title:'Portable map Ω & <literal>',description:'Original region identities, inset and scalar values.',
 data:[{featureId:'west',value:0},{featureId:'east',value:4}],showLegend:true,showLabels:true,
 selectedId:null,selectedArea:null,pointLayers:[points],pointImages,pointRenderer:'canvas',areaLayers:[heat],annotationLayers:[annotations],
 insets:[{id:'detail',featureIds:['east'],viewport:{x:68,y:58,width:29,height:36},shape:'ellipse'}],
 rasterLayers:[raster('ok')],appearance:{border:{color:'#345678',width:2,radius:10},credits:{enabled:true}},
 patterns:{definitions:[{id:'stripes',kind:'stripes',foreground:'#783123',background:'#ecc0ac',size:10,strokeWidth:2}],
 assignments:[{kind:'region',id:'west',patternId:'stripes'}]},
 colorLegend:{title:'Measurement',width:160,position:'bottom-left'},
 onRasterTileEvent(event){if(event.status==='loaded')loaded.add(event.tile.url);},
}));
ok(await pointImages.load());
const overlay=ok(sdk.createHeatmapOverlay(map,ok(sdk.prepareHeatmapLayerGrid(heat)),{layerId:'heat',resolution:.5}));
ok(await overlay.whenReady());
const selected=ok(sdk.createMapSelection(map,{selected:[{kind:'region',id:'west'}],style:{color:'#ce1aa4',fillOpacity:0,strokeWidth:3}}));
const chart=ok(sdk.createNeuralChartsComposition(map,sdk.createChart,[
 {id:'mini',anchor:{type:'pixel',x:330,y:120},width:70,height:70,data:[{id:'a',label:'A',value:4},{id:'b',label:'B',value:6}]},
],{resolve:item=>({data:{type:'donut',data:item.data},options:{title:'Synthetic composition',legend:{visible:false},animation:{enabled:false},appearance:{colors:['#8d1162','#f4c900']}},mount:{instanceId:'export-mini'}})}));
const notes=[];
const player=ok(sdk.createSonification(map,{source:{type:'map'},timeline:{noteDurationMs:100,gapMs:100},volume:.08,followSelection:true,onNote:event=>notes.push(event.id)}));
const playButton=document.createElement('button');
playButton.id='play';
playButton.textContent='Play from selection';
playButton.onclick=async()=>{window.playResult=await player.playPoint('west');};
document.querySelector('#actions').append(playButton);
const menu=ok(sdk.createMapExportActions(map,{
 printTitle:'Print Ω <literal>',
 items:[
  {id:'full',kind:'fullscreen',label:'Toggle fullscreen'},
  {id:'print',kind:'print',label:'Print figure'},
  {id:'png',kind:'png',label:'Download PNG',fileName:'fixture',options:{width:350,height:350,scale:2,background:'#125746'}},
  {id:'csv',kind:'csv',label:'Download source CSV'},
  {id:'svg',kind:'svg',label:'Download self-contained SVG'},
 ],
}));
for(const item of menu.items){
 const btn=document.createElement('button');
 btn.id=item.id;
 btn.textContent=item.label;
 btn.onclick=async()=>{window.lastAction=await menu.invoke(item.id)};
 document.querySelector('#actions').append(btn);
}
const decode=async(blob,lossy=false)=>{
 const image=await createImageBitmap(blob),canvas=document.createElement('canvas');
 canvas.width=image.width;
 canvas.height=image.height;
 const context=canvas.getContext('2d');
 context.drawImage(image,0,0);
 const pixels=context.getImageData(0,0,image.width,image.height).data;
 const count=([r,g,b],tolerance=2)=>{
  let amount=0;
  for(let i=0;i<pixels.length;i+=4){
   if(Math.abs(pixels[i]-r)<=tolerance&&Math.abs(pixels[i+1]-g)<=tolerance&&Math.abs(pixels[i+2]-b)<=tolerance)amount++;
  }
  return amount;
 };
 let headingInk=0;
 for(let i=0;i<Math.min(32,image.height)*image.width*4;i+=4){
  if(pixels[i]<65&&pixels[i+1]<80&&pixels[i+2]<110&&pixels[i+3]>200)headingInk++;
 }
 const tolerance=lossy?30:2;
 const result={dimensions:[image.width,image.height],pixel:Array.from(pixels.subarray(0,4)),headingInk,colors:{
   tiles:count([52,180,143],tolerance),pin:count([250,109,1],tolerance),pattern:count([120,49,35],tolerance),
   selection:count([206,26,164],tolerance),chart:count([141,17,98],tolerance),heat:count([120,41,185],Math.max(10,tolerance)),
 }};
 image.close();
 return result;
};
window.fixture={sdk,map,base,overlay,selected,chart,pointImages,menu,loaded,raster,decode,ok,check,notes,player};
window.ready=true;
</script></body></html>`;

try{
  await mkdir(artifacts,{recursive:true});
  await build({
    absWorkingDir:root,
    stdin:{
      contents:`export * from '@neural-maps/web'; export {createChart} from '@neural-charts/web';`,
      resolveDir:root,
      sourcefile:'public-export-consumer.mjs',
    },
    format:'esm',bundle:true,target:'es2022',outfile:output,...(coverage ? {external:coverage.external} : {}),
  });
  const sdkBytes=await readFile(output);
  tiles=createServer((request,response)=>{
    const path=request.url??'';
    if(path.startsWith('/missing/')){
      response.writeHead(404,{'Access-Control-Allow-Origin':'*'}).end();
      return;
    }
    const headers={'Content-Type':'image/png','Cache-Control':'public, max-age=60'};
    if(path.startsWith('/ok/'))headers['Access-Control-Allow-Origin']='*';
    response.writeHead(200,headers).end(backgroundTile);
  });
  const tileOrigin=await listen(tiles);
  server=createServer((request,response)=>{
    if(request.url==='/sdk.js')response.writeHead(200,{'Content-Type':'application/javascript'}).end(sdkBytes);
    else if(request.url==='/point.png')response.writeHead(200,{'Content-Type':'image/png'}).end(pointTile);
    else {
      const markup=html(tileOrigin);
      response.writeHead(200,{'Content-Type':'text/html'}).end(coverage?.document(markup)??markup);
    }
  });
  const origin=await listen(server);
  browser=await chromium.launch({
    headless:true,
    ...(process.env.NEURAL_MAPS_CHROMIUM_PATH?{executablePath:process.env.NEURAL_MAPS_CHROMIUM_PATH}:{}),
    args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader'],
  });
  const page=await browser.newPage({viewport:{width:1100,height:780},deviceScaleFactor:2});
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('request',request=>{
    const url=request.url();
    if(/^https?:/.test(url)&&!url.startsWith(origin+'/')&&!url.startsWith(tileOrigin+'/'))externalRequests.push(url);
  });
  await coverage?.start(page,origin);
  await page.goto(origin);
  await page.waitForFunction(()=>window.ready);
  await page.waitForFunction(()=>fixture.loaded.size>0);

  const native=await page.evaluate(()=>{
    const {map,overlay,selected,chart}=fixture;
    const svg=map.exportSvg(),xml=new DOMParser().parseFromString(svg,'image/svg+xml');
    return {
      title:xml.querySelector('title')?.textContent,
      desc:xml.querySelector('desc')?.textContent,
      names:['[data-feature="west"]','[data-map-inset="detail"]','[data-annotation="note"]','[data-selection-id="west"]',
        '[data-map-composition-export="mini"]','[data-point-image-definitions]','[data-heatmap-interpolation]','[data-color-legend]','pattern','[data-raster-tile]']
        .filter(selector=>xml.querySelector(selector)),
      hasCredit:xml.documentElement.textContent.includes('Synthetic XYZ attribution'),
      heatmap:overlay.getState().status,visibleSelected:selected.getState().visibleCount,visibleChart:chart.getState().visibleCount,
      canvas:document.querySelector('.nm-map-surface').getAttribute('data-point-renderer'),
    };
  });
  assert.equal(native.title,'Portable map Ω & <literal>');
  assert.equal(native.desc,'Original region identities, inset and scalar values.');
  assert.equal(native.names.length,10,JSON.stringify(native));
  assert.equal(native.canvas,'canvas');
  assert.equal(native.visibleSelected,1);
  assert.equal(native.visibleChart,1);
  assert(native.hasCredit);
  results.push({svgComposition:native});
  const svgFile=await page.evaluate(async()=>{
    const {menu,ok}=fixture,{blob,fileName}=ok(await menu.invoke('svg'));
    return {text:await blob.text(),fileName};
  });
  assert.equal(svgFile.fileName,'neural-map.svg');
  assert.match(svgFile.text,/data-raster-tile[^>]*data:image\/png;base64/);
  assert.match(svgFile.text,/data-map-composition-export="mini"/);
  assert(!svgFile.text.includes(tileOrigin+'/ok/'));
  await writeFile(join(artifacts,'map.svg'),svgFile.text);
  results.push({selfContainedSvg:true,embeddedTiles:true});


  // Use trusted click in a real application-owned menu.
  await page.locator('#png').click();
  await page.waitForFunction(()=>window.lastAction?.status==='ok');
  const png=await page.evaluate(async()=>{
    const {decode,ok}=fixture;
    const {blob,fileName}=ok(window.lastAction);
    return {fileName,type:blob.type,bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),decoded:await decode(blob)};
  });
  assert.equal(png.fileName,'fixture.png');
  assert.equal(png.type,'image/png');
  assert.deepEqual(png.decoded.dimensions,[700,700]);
  assert.deepEqual(png.decoded.pixel,[18,87,70,255]);
  for(const name of ['tiles','pin','pattern','selection','chart','heat'])assert(png.decoded.colors[name]>20,JSON.stringify(png.decoded));
  await writeFile(join(artifacts,'map.png'),Buffer.from(png.bytes));
  results.push({imageFormat:png.type,...png.decoded});

  const other=await page.evaluate(async()=>{
    const {sdk,map,decode,ok}=fixture;
    const out=[];
    for(const type of ['image/jpeg','image/webp']){
      const blob=ok(await sdk.exportMapImage(map,{type,width:480,scale:1,quality:.95,heading:'Portable map Ω & <literal>'}));
      out.push({type:blob.type,bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),decoded:await decode(blob,true)});
    }
    const blob=ok(await sdk.exportMapPdf(map,{title:'Export Ω & (literal)',description:'Mapa Ω con recuadro y mediciones originales',language:'es-ES',heading:'Portable map Ω & <literal>',width:600,height:400,scale:2,background:'#125746'}));
    const pdf=Array.from(new Uint8Array(await blob.arrayBuffer()));
    return {out,pdf};
  });
  for(const image of other.out){
    assert.deepEqual(image.decoded.dimensions,[480,288]);
    assert(image.decoded.headingInk>50,JSON.stringify(image.decoded));
    for(const count of Object.values(image.decoded.colors))assert(count>12,JSON.stringify(image.decoded));
    await writeFile(join(artifacts,image.type==='image/jpeg'?'map.jpg':'map.webp'),Buffer.from(image.bytes));
    results.push({imageFormat:image.type,...image.decoded});
  }
  const pdf=join(artifacts,'map.pdf');
  await writeFile(pdf,Buffer.from(other.pdf));
  const pdfInfo=execFileSync(process.env.NEURAL_MAPS_PDFINFO??'pdfinfo',[pdf],{encoding:'utf8'});
  assert.match(pdfInfo,/Title:\s+Export Ω & \(literal\)/);
  assert.match(pdfInfo,/Pages:\s+1/);
  assert.match(pdfInfo,/Page size:\s+450 x 300 pts/);
  assert.match(pdfInfo,/Tagged:\s+yes/);
  const structure=execFileSync(process.env.NEURAL_MAPS_PDFINFO??'pdfinfo',['-struct-text',pdf],{encoding:'utf8'});
  assert.match(structure,/Figure/);
  const pdfText=Buffer.from(other.pdf).toString('latin1');
  const alternative=pdfText.match(/\/Alt <feff([a-f0-9]+)>/i)[1];
  const decodedAlternative=Buffer.from(alternative,'hex').swap16().toString('utf16le');
  assert.equal(decodedAlternative,'Mapa Ω con recuadro y mediciones originales');
  assert.match(pdfText,/\/Lang \(es-ES\)/);
  execFileSync(process.env.NEURAL_MAPS_PDFTOPPM??'pdftoppm',['-f','1','-l','1','-r','96','-png','-singlefile',pdf,join(artifacts,'pdf-page')]);
  const pdfPage=await page.evaluate(async bytes=>fixture.decode(new Blob([new Uint8Array(bytes)],{type:'image/png'}),true),Array.from(await readFile(join(artifacts,'pdf-page.png'))));
  assert.deepEqual(pdfPage.dimensions,[600,400]);
  assert(pdfPage.headingInk>50,JSON.stringify(pdfPage));
  for(const count of Object.values(pdfPage.colors))assert(count>20,JSON.stringify(pdfPage));
  results.push({pdfOpenedWithPoppler:true,unicodeTitle:true,taggedFigure:true,decodedAlternative,pageSizePoints:[450,300],...pdfPage});

  for(const kind of ['denied','missing']){
    const outcome=await page.evaluate(async kind=>{
      const {map,raster,ok,sdk,overlay}=fixture;
      ok(map.updateOptions({rasterLayers:[raster(kind)]}));
      ok(await overlay.whenReady());
      const frame=map.getFrame();
      const value=await sdk.exportMapImage(map,{scale:1});
      return {diagnostic:value.diagnostic,unchanged:map.getFrame()===frame,partial:'value' in value};
    },kind);
    assert.equal(outcome.diagnostic.code,'IMAGE_EXPORT_FAILED');
    assert.match(outcome.diagnostic.message,/allow CORS/);
    assert(!outcome.diagnostic.message.includes(tileOrigin));
    assert(outcome.unchanged);
    assert(!outcome.partial);
    results.push({providerFailure:kind,...outcome});
  }
  await page.evaluate(async()=>{
    const {map,raster,ok,overlay}=fixture;
    ok(map.updateOptions({rasterLayers:[raster('ok')]}));
    ok(await overlay.whenReady());
    window.lastAction=undefined;
  });

  const size=()=>page.evaluate(()=>{
    const {map}=fixture,frame=map.getFrame();
    return {width:frame.width,height:frame.height,style:map.getElement().getAttribute('style')};
  });
  const original=await size();
  await page.locator('#full').click();
  await page.waitForFunction(()=>window.lastAction?.status==='ok');
  assert(await page.evaluate(()=>document.fullscreenElement===fixture.map.getElement()));
  const full=await size();
  assert.deepEqual([full.width,full.height],await page.evaluate(()=>[innerWidth,innerHeight]));
  await page.evaluate(()=>{window.lastAction=undefined;});
  await page.evaluate(async()=>{fixture.ok(await fixture.menu.invoke('full'));});
  assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
  assert.deepEqual(await size(),original);
  results.push({realFullscreen:true,fullscreenSize:[full.width,full.height],restoredSize:[original.width,original.height]});

  await page.evaluate(async()=>{
    const {overlay,ok}=fixture;
    ok(await overlay.whenReady());
  });
  // Capture the prepared document at the native invocation. Chromium may dispatch afterprint and remove it before the action promise settles.
  await page.evaluate(()=>{
    const append=document.body.append;
    document.body.append=function(...nodes){
      const result=append.apply(this,nodes),frame=nodes.find(node=>node instanceof HTMLIFrameElement);
      if(!frame)return result;
      document.body.append=append;
      const print=frame.contentWindow.print;
      frame.contentWindow.print=function(){
        window.capturedPrint=frame.contentDocument.documentElement.outerHTML;
        this.addEventListener('beforeprint',()=>{window.nativeBeforePrint=true;},{once:true});
        return print.call(this);
      };
      return result;
    };
  });
  await page.locator('#print').click();
  await page.waitForFunction(()=>window.lastAction?.status==='ok'&&window.capturedPrint);
  const printHtml=await page.evaluate(()=>window.capturedPrint);
  assert.match(printHtml,/<title>Print Ω &lt;literal&gt;<\/title>/);
  assert.match(printHtml,/data-raster-tile[^>]*data:image\/png;base64/);
  assert.match(printHtml,/data-map-composition-export="mini"/);
  const printPage=await browser.newPage();
  await printPage.setContent(printHtml);
  await printPage.pdf({path:join(artifacts,'print.pdf'),printBackground:true});
  await printPage.close();
  const printInfo=execFileSync(process.env.NEURAL_MAPS_PDFINFO??'pdfinfo',[join(artifacts,'print.pdf')],{encoding:'utf8'});
  assert.match(printInfo,/Title:\s+Print Ω <literal>/);
  assert.match(printInfo,/Pages:\s+1/);
  const nativeBeforePrint=await page.evaluate(()=>!!window.nativeBeforePrint);
  assert(nativeBeforePrint);
  await page.locator('iframe[title^="Print "]').waitFor({state:'detached',timeout:3000});
  assert.equal(await page.locator('iframe[title^="Print "]').count(),0);
  assert.deepEqual(await size(),original);
  results.push({isolatedPrintDocument:true,chromiumPrintedPreparedDocument:true,nativeBeforePrint,printCleanup:true,unchangedMapDimensions:true});

  await page.evaluate(async()=>{
    const {player,selected,ok}=fixture;
    ok(selected.clear());
    ok(await player.seek(0));
    if(player.getState().status!=='paused')throw Error('Seek while idle started playback.');
  });
  await page.locator('#play').click();
  await page.waitForFunction(()=>window.playResult?.status==='ok'&&fixture.player.getState().status==='finished');
  const firstNote=await page.evaluate(()=>{
    const {player,selected,notes}=fixture;
    return {emitted:notes,sourceId:player.getState().activeSourceId,selected:selected.getState().selected.map(row=>row.id)};
  });
  assert.deepEqual(firstNote,{emitted:['west'],sourceId:'west',selected:['west']});
  await page.evaluate(async()=>fixture.ok(await fixture.player.stepNext()));
  await page.waitForFunction(()=>fixture.player.getState().status==='finished');
  const secondNote=await page.evaluate(()=>{
    const {player,selected,notes}=fixture;
    return {emitted:notes,sourceId:player.getState().activeSourceId,selected:selected.getState().selected.map(row=>row.id)};
  });
  assert.deepEqual(secondNote,{emitted:['west','east'],sourceId:'east',selected:['east']});
  const preparedSources=await page.evaluate(()=>{
    const {sdk,ok,map}=fixture;
    const players=[['points','points'],['areas','heat']].map(([type,layerId])=>ok(sdk.createSonification(map,{source:{type,layerId}})));
    const prepared=players.map(owner=>owner.getTimeline().events.map(event=>event.id));
    for(const owner of players)owner.destroy();
    return prepared;
  });
  assert.deepEqual(preparedSources,[['original-pin','east-point'],['c0','c1','c2','c3']]);
  results.push({realWebAudioPlayback:true,pausedSeek:true,firstNote,secondNote,preparedSources});

  const audio=await page.evaluate(async()=>{
    const {sdk,ok}=fixture;
    const score=ok(sdk.prepareSonificationTimeline([
      {id:'left',value:0,pan:-1},{id:'rest',value:null},{id:'right',value:1,pan:1},
    ],{missing:'rest',minFrequency:220,maxFrequency:440,noteDurationMs:100,gapMs:50}));
    const bytes=ok(sdk.exportSonificationWav(score,{sampleRate:48000,volume:.5,channels:2}));
    const midi=ok(sdk.exportSonificationMidi(score,{tempo:120}));
    const context=new OfflineAudioContext(2,48000,48000);
    const decoded=await context.decodeAudioData(bytes.slice().buffer);
    const audioRms=(channel,start,end)=>{
      const data=decoded.getChannelData(channel).slice(Math.round(start*48),Math.round(end*48));
      return Math.sqrt(data.reduce((sum,value)=>sum+value*value,0)/data.length);
    };
    const energy=[[audioRms(0,20,80),audioRms(1,20,80)],[audioRms(0,170,230),audioRms(1,170,230)],[audioRms(0,320,380),audioRms(1,320,380)]];
    return {sampleRate:decoded.sampleRate,channels:decoded.numberOfChannels,duration:decoded.duration,energy,
      score:score.events.map(({id,frequency,startMs,durationMs})=>({id,frequency,startMs,durationMs})),
      wave:Array.from(bytes),midi:Array.from(midi)};
  });
  assert.equal(audio.channels,2);
  assert.equal(audio.sampleRate,48000);
  assert(Math.abs(audio.duration-.4)<1e-6);
  assert(audio.energy[0][0]>.3&&audio.energy[0][1]<1e-4);
  assert(audio.energy[1].every(value=>value<1e-4));
  assert(audio.energy[2][1]>.3&&audio.energy[2][0]<1e-4);
  assert.deepEqual(audio.score.map(event=>event.frequency),[220,undefined,440]);
  const notes=midiEvents(Buffer.from(audio.midi));
  assert.deepEqual(notes,[
    {tick:0,status:0x90,note:57},{tick:96,status:0x80,note:57},
    {tick:288,status:0x90,note:69},{tick:384,status:0x80,note:69},
  ]);
  await writeFile(join(artifacts,'score.wav'),Buffer.from(audio.wave));
  await writeFile(join(artifacts,'score.mid'),Buffer.from(audio.midi));
  results.push({wavDecodedByBrowser:true,sampleRate:audio.sampleRate,channels:audio.channels,duration:audio.duration,energy:audio.energy,midiNoteEvents:notes});

  await page.evaluate(()=>{
    const {map,pointImages,menu}=fixture;
    map.destroy();
    pointImages.destroy();
    if(menu.isBusy())throw Error('Unexpected pending menu action.');
  });
  assert.equal(await page.locator('.nm-map,iframe').count(),0);
  assert.deepEqual(pageErrors,[]);
  assert.deepEqual(externalRequests,[]);
  await coverage?.stop(page);
  await coverage?.write();
  const report={
    schema:'neural-maps-export-browser/1',browser:browser.version(),sdkSha256:createHash('sha256').update(sdkBytes).digest('hex'),
    results,pageErrors,externalRequests,
    limits:'Headless Chromium at DPR 2, real bitmap codecs, native fullscreen and a prepared isolated print document rendered to PDF. Poppler reads and rasterizes the map PDF. Local synthetic geometry and loopback provider responses. WAV is decoded offline. MIDI events are parsed independently. PDF/UA conformance, OS printing UI, physical audio output and arbitrary custom fonts are outside this fixture.',
  };
  await mkdir(join(reportPath,'..'),{recursive:true});
  await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser?.close();
  if(server)await new Promise(resolve=>server.close(resolve));
  if(tiles)await new Promise(resolve=>tiles.close(resolve));
  await rm(temp,{recursive:true,force:true});
}

function midiEvents(bytes){
  assert.equal(bytes.subarray(0,4).toString(),'MThd');
  assert.deepEqual([bytes.readUInt16BE(8),bytes.readUInt16BE(10),bytes.readUInt16BE(12)],[0,1,480]);
  assert.equal(bytes.subarray(14,18).toString(),'MTrk');
  const end=22+bytes.readUInt32BE(18);
  assert.equal(end,bytes.length);
  let offset=22,tick=0,done=false;
  const events=[];
  const variable=()=>{
    let value=0;
    for(let i=0;i<4;i++){
      const digit=bytes[offset++];
      assert(digit!==undefined);
      value=value*128+(digit&127);
      if(digit<128)return value;
    }
    throw Error('Invalid MIDI delta.');
  };
  while(offset<end){
    tick+=variable();
    const status=bytes[offset++];
    if(status===0xff){
      const type=bytes[offset++],length=variable();
      if(type===0x51)assert.equal(bytes.readUIntBE(offset,3),500000);
      if(type===0x2f){assert.equal(length,0);assert.equal(tick,384);done=true;}
      offset+=length;
    }else if((status&0xf0)===0xc0)offset++;
    else{
      const note=bytes[offset++],velocity=bytes[offset++];
      if(status===0x90||status===0x80){
        assert.equal(velocity,status===0x90?96:0);
        events.push({tick,status,note});
      }else assert.equal(status,0xb0);
    }
  }
  assert(done);
  return events;
}
