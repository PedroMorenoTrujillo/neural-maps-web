import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,prepareGeoHeatmapLayer,prepareHeatmapGrid,createHeatmapSampler,createHeatmapColorSampler,sourceCoordinateToPixel,pixelToLonLat,mapInsetAt,hitTestArea,preparePlanarMap} from '@neural-maps/core';
import {planWebMap} from '../dist/index.js';
import {renderHeatmapImage,sampleHeatmapPixel,encodeHeatmapImage,serializeHeatmapImage} from '../dist/heatmap-interpolation.js';
import {featherHeatmapEdges} from '../dist/heatmap-blur.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Measured cells',url:'local:',license:'Test',version:'1',attribution:'Original measurements'},cells=[{id:'zero',coordinate:[0,0],value:0},{id:'east',coordinate:[2,0],value:10},{id:'north',coordinate:[0,2],value:20},{id:'northeast',coordinate:[2,2],value:30}],grid=unwrap(prepareHeatmapGrid(cells,{colSize:2,rowSize:2})),empty=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source})),layer=unwrap(prepareGeoHeatmapLayer(cells,{id:'heat',source,colSize:2,rowSize:2,affectsMapView:true})),frame=unwrap(planWebMap(empty,{areaLayers:[layer],projection:'equirectangular',width:64,height:64})),fast={yieldControl:async()=>{}};
const worldCells=Array.from({length:8},(_,i)=>({id:'world-'+i,coordinate:[-135+(i%4)*90,-45+Math.floor(i/4)*90],value:42})),worldGrid=unwrap(prepareHeatmapGrid(worldCells,{colSize:90,rowSize:90,wrapLongitude:true}));
test('feathering follows round contours at the corners of rectangular gaps',async()=>{
 const width=19,height=17,radius=8,rgba=new Uint8ClampedArray(width*height*4).fill(255);
 const alpha=(x,y)=>(y*width+x)*4+3;
 const holes=[[0,0],[1,0],[0,1],[1,1],[4,12],[13,3],[16,8]];
 for(const [x,y] of holes)rgba[alpha(x,y)]=0;
 assert(await featherHeatmapEdges(rgba,width,height,radius,4,undefined,fast.yieldControl));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const distance=Math.min(...holes.map(([hx,hy])=>Math.hypot(x-hx,y-hy)));
  const t=Math.min(1,distance/radius);
  const expected=distance===0?0:Uint8ClampedArray.of(Math.max(1,255*t*t*(3-2*t)))[0];
  assert.equal(rgba[alpha(x,y)],expected,`pixel ${x},${y}`);
 }
});
test('feathering fades only measured edges without changing the coverage or scalar values',async()=>{
 const options={...fast,includeValues:true,sourceIds:['east','north','northeast']};
 const exact=unwrap(await renderHeatmapImage(frame,grid,options));
 const softened=unwrap(await renderHeatmapImage(frame,grid,{...options,edgeFeather:6}));
 const alphas=new Set();
 for(let offset=3;offset<exact.rgba.length;offset+=4){
  const before=exact.rgba[offset],after=softened.rgba[offset];
  assert.equal(after===0,before===0);
  assert(after<=before);
  alphas.add(after);
 }
 assert(alphas.size>3&&alphas.has(0)&&alphas.has(255));
 assert.deepEqual(softened.values,exact.values);
 assert.equal(softened.sampledCount,exact.sampledCount);
 assert.equal((await renderHeatmapImage(frame,grid,{...options,edgeFeather:6,maxBufferBytes:exact.bufferBytes})).diagnostic.code,'HEATMAP_IMAGE_BUDGET');
});
test('pixel buffers sample original grid through the map inverse with exact shared Core colors',async()=>{
 const scale={domain:[0,30],colors:['#000000','#ffffff']},image=unwrap(await renderHeatmapImage(frame,grid,{...fast,colorScale:scale,includeValues:true})),sampler=unwrap(createHeatmapSampler(grid)),colors=unwrap(createHeatmapColorSampler(grid,scale)),rgba=new Uint8ClampedArray(4);assert.equal(image.kind,'derived-interpolation-image');assert.equal(image.width,64);assert.equal(image.height,64);assert.equal(image.source,grid);assert.equal(image.frame,frame);assert(image.sampledCount>0);assert(image.transparentCount>0);assert.equal(image.sampledCount+image.transparentCount,4096);assert.equal(image.bufferBytes,4096*12);assert.equal(image.paletteQuantization,0);
 let checked=0;for(let row=0;row<64;row++)for(let column=0;column<64;column++){const index=row*64+column;if(!image.rgba[index*4+3])continue;const coordinate=pixelToLonLat(frame,column+.5,row+.5,'main'),value=sampler.valueAt(coordinate);assert.equal(image.values[index],value);colors.write(value,rgba,0);assert.deepEqual([...image.rgba.slice(index*4,index*4+4)],[...rgba]);checked++;}assert.equal(checked,image.sampledCount);image.rgba.fill(0);assert.equal(unwrap(createHeatmapSampler(grid)).valueAt([0,0]),0);assert.equal(layer.map.features.length,4);assert.equal(frame.areaLayers[0].features.length,4);
});
test('original-cell picking and derived interpolation are separate, retaining zero and IDs',()=>{
 const pixel=sourceCoordinateToPixel(frame,[0,0]),sample=unwrap(sampleHeatmapPixel(frame,grid,pixel.x,pixel.y)),picked=hitTestArea(frame,pixel.x,pixel.y);assert.equal(sample.kind,'original');assert.equal(sample.value,0);assert.equal(sample.derived,false);assert.equal(sample.contributors[0].id,'zero');assert.equal(picked.feature.id,'zero');const between=sourceCoordinateToPixel(frame,[1,1]),derived=unwrap(sampleHeatmapPixel(frame,grid,between.x,between.y));assert.equal(derived.kind,'bilinear');assert(Math.abs(derived.value-15)<1e-10);assert.equal(derived.derived,true);assert.equal(derived.contributors.length,4);assert.equal(unwrap(sampleHeatmapPixel(frame,grid,-1,-1)),undefined);assert.equal(sampleHeatmapPixel(frame,grid,0,0,{viewId:'unknown'}).status,'invalid');
});
test('orthographic pixels outside the visible horizon stay transparent with rotated geographic values intact',async()=>{
 const globe=unwrap(planWebMap(empty,{width:64,height:64,projection:{name:'orthographic',rotation:[120,20,15]}})),image=unwrap(await renderHeatmapImage(globe,worldGrid,fast));assert(image.sampledCount>0);assert.equal(image.rgba[3],0);assert.equal(image.rgba[(63*64+63)*4+3],0);assert.equal(image.rgba[(32*64+32)*4+3],255);assert.equal(image.source.cells.length,8);assert.equal(image.source.cells[0].coordinate[0],-135);
});
test('inset scanline clipping uses independent projections and excludes higher overlapping fields',async()=>{
 const ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Land'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'island',properties:{name:'Island'},geometry:{type:'Polygon',coordinates:[ring(40)]}}]},{source})),view=unwrap(planWebMap(data,{width:100,height:80,projection:'equirectangular',viewBounds:{left:-Math.PI,right:Math.PI,top:-Math.PI/2,bottom:Math.PI/2},insets:[{id:'ellipse',featureIds:['island'],viewport:{x:25,y:25,width:60,height:60},shape:'ellipse',projection:'mercator'},{id:'triangle',featureIds:['land'],viewport:{x:50,y:50,width:35,height:35},field:[{x:0,y:0},{x:100,y:0},{x:50,y:100}]}]}));
 for(const viewId of ['main','ellipse','triangle']){const image=unwrap(await renderHeatmapImage(view,worldGrid,{...fast,viewId,resolution:.5}));assert(image.sampledCount>0);for(let row=0;row<image.height;row++)for(let column=0;column<image.width;column++)if(image.rgba[(row*image.width+column)*4+3]){const x=image.placement.left+(column+.5)*(image.placement.right-image.placement.left)/image.width,y=image.placement.top+(row+.5)*(image.placement.bottom-image.placement.top)/image.height;assert.equal(mapInsetAt(view,x,y)?.id??'main',viewId);}assert.equal(image.logicalWidth,viewId==='main'?view.width:view.insets.find(i=>i.id===viewId).frame.width);}
 const selected=view.insets[0],center={x:(selected.bounds.left+selected.bounds.right)/2,y:(selected.bounds.top+selected.bounds.bottom)/2};if(mapInsetAt(view,center.x,center.y)?.id==='ellipse'){assert.equal(unwrap(sampleHeatmapPixel(view,worldGrid,center.x,center.y)).value,42);assert.equal(unwrap(sampleHeatmapPixel(view,worldGrid,center.x,center.y,{viewId:'main'})),undefined);}assert.equal(data.features.length,2);
});
test('cancellation is cooperative between bounded rows and callbacks expose progress without DOM work',async()=>{
 const abort=new AbortController();abort.abort();assert.equal((await renderHeatmapImage(frame,grid,{signal:abort.signal})).diagnostic.code,'HEATMAP_RENDER_CANCELLED');const active=new AbortController(),rows=[];let yields=0;const result=await renderHeatmapImage(frame,grid,{signal:active.signal,chunkRows:8,onProgress:progress=>rows.push(progress.completedRows),yieldControl:async()=>{yields++;active.abort();}});assert.equal(result.diagnostic.code,'HEATMAP_RENDER_CANCELLED');assert.deepEqual(rows,[8]);assert.equal(yields,1);
 let scheduled=0;const completed=unwrap(await renderHeatmapImage(frame,grid,{chunkRows:8,yieldControl:async()=>{scheduled++;}}));assert.equal(scheduled,7);assert(completed.sampledCount>0);assert.equal(grid.cells.length,4);
});
test('resolution and output memory budgets fail explicitly rather than silently reducing detail',async()=>{
 for(const options of [{resolution:0},{resolution:5},{maxPixels:1},{maxBufferBytes:4},{chunkRows:0},{includeValues:'yes'},{signal:{}},{yieldControl:'bad'},{colorScale:{domain:[1,0]}},{viewId:'missing'}])assert.equal((await renderHeatmapImage(frame,grid,options)).status,'invalid');const reduced=unwrap(await renderHeatmapImage(frame,grid,{...fast,resolution:.125}));assert.equal(reduced.width,8);assert.equal(reduced.height,8);assert.equal(reduced.values,undefined);assert.equal(reduced.bufferBytes,256);
 const planar=unwrap(preparePlanarMap({type:'FeatureCollection',features:[]},{source})),planarFrame=unwrap(planWebMap(planar,{projection:'planar',width:64,height:64}));assert.equal((await renderHeatmapImage(planarFrame,grid)).diagnostic.code,'GEOGRAPHIC_HEATMAP_REQUIRED');assert.equal((await renderHeatmapImage({...frame},grid)).status,'invalid');assert.equal((await renderHeatmapImage(frame,{...grid})).status,'invalid');
});
test('Canvas PNG encoding is explicit, self-contained and releases its bitmap even on failure',async()=>{
 const image=unwrap(await renderHeatmapImage(frame,grid,fast)),{document}=parseHTML('<html><body></body></html>'),create=document.createElement.bind(document),canvases=[],png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';let failure=false,uploaded;
 document.createElement=tag=>{if(tag!=='canvas')return create(tag);const canvas={width:0,height:0,getContext:()=>({createImageData:(width,height)=>({data:new Uint8ClampedArray(width*height*4)}),putImageData(pixels){uploaded=pixels.data;if(failure)throw Error('Encoding blocked');}}),toDataURL:()=>png};canvases.push(canvas);return canvas;};const encoded=unwrap(encodeHeatmapImage(image,document));assert.equal(encoded.source,image);assert.deepEqual(uploaded,image.rgba);assert.equal(canvases[0].width,0);assert.equal(canvases[0].height,0);const svg=unwrap(serializeHeatmapImage(encoded));assert(svg.includes('data-heatmap-interpolation="main"'));assert(svg.includes('href="data:image/png;base64,'));assert(!svg.includes('http://'));assert(unwrap(serializeHeatmapImage(encoded,'view')).includes('width="64"'));
 failure=true;assert.equal(encodeHeatmapImage(image,document).diagnostic.code,'HEATMAP_ENCODE_FAILED');assert.equal(canvases[1].width,0);assert.equal(canvases[1].height,0);assert.equal(encodeHeatmapImage({...image,rgba:new Uint8ClampedArray(1)},document).status,'invalid');assert.equal(serializeHeatmapImage({...encoded,url:'https://external.invalid'}).status,'invalid');assert.equal(serializeHeatmapImage({...encoded,source:undefined}).status,'invalid');
});
test('field-edge work is bounded before preprocessing and a large field can cancel before any output rows',async()=>{
 const polygon=Array.from({length:256},(_,i)=>({x:50+49*Math.cos(i*Math.PI/128),y:50+49*Math.sin(i*Math.PI/128)})),view=unwrap(planWebMap(empty,{width:64,height:64,projection:'equirectangular',insets:[{id:'mask',geoBounds:{west:-10,east:10,south:-10,north:10},viewport:{x:5,y:5,width:90,height:90},field:polygon}]}));let yields=0,progress=0;const rejected=await renderHeatmapImage(view,worldGrid,{resolution:.125,maxPixels:64,maxWork:1000,yieldControl:async()=>{yields++;},onProgress:()=>progress++});assert.equal(rejected.diagnostic.code,'HEATMAP_WORK_BUDGET');assert.equal(yields,0);assert.equal(progress,0);const cancel=new AbortController(),result=await renderHeatmapImage(view,worldGrid,{resolution:.125,maxPixels:64,maxWork:4096,signal:cancel.signal,yieldControl:async()=>{yields++;cancel.abort();},onProgress:()=>progress++});assert.equal(result.diagnostic.code,'HEATMAP_RENDER_CANCELLED');assert.equal(yields,1);assert.equal(progress,0);assert.equal(polygon.length,256);assert(!Object.isFrozen(polygon));
});
test('asynchronous rendering snapshots output flags and its original cancellation signal',async()=>{
 const options={...fast,includeValues:false,maxBufferBytes:64*64*4,chunkRows:8,yieldControl:async()=>{options.includeValues=true;}},image=unwrap(await renderHeatmapImage(frame,grid,options));assert.equal(image.values,undefined);assert.equal(image.bufferBytes,64*64*4);const cancel=new AbortController(),cancellable={signal:cancel.signal,chunkRows:8,yieldControl:async()=>{cancellable.signal=undefined;cancel.abort();}};assert.equal((await renderHeatmapImage(frame,grid,cancellable)).diagnostic.code,'HEATMAP_RENDER_CANCELLED');
});
test('source filters mask original cell footprints without changing retained grid data or inventing IDs',async()=>{
 const sourceIds=['east'],image=unwrap(await renderHeatmapImage(frame,grid,{...fast,sourceIds})),sampler=unwrap(createHeatmapSampler(grid,{sourceIds}));assert.equal(image.bufferBytes,64*64*4+grid.cells.length);assert(image.sampledCount>0);for(let row=0;row<image.height;row++)for(let column=0;column<image.width;column++)if(image.rgba[(row*image.width+column)*4+3])assert.equal(sampler.sourceIndexAt(pixelToLonLat(frame,column+.5,row+.5,'main')),1);assert.equal(grid.cells.length,4);assert.equal((await renderHeatmapImage(frame,grid,{...fast,sourceIds:['not-original']})).status,'invalid');
});

test('visual blur smooths colors while retaining scalar pixels, alpha masks and cancellation',async()=>{
 const options={...fast,resolution:1,includeValues:true,method:'nearest'};
 const exact=unwrap(await renderHeatmapImage(frame,grid,options));
 const smooth=unwrap(await renderHeatmapImage(frame,grid,{...options,blur:3}));
 assert.notDeepEqual(smooth.rgba,exact.rgba);
 assert.deepEqual([...smooth.rgba.filter((_,index)=>index%4===3)],[...exact.rgba.filter((_,index)=>index%4===3)]);
 assert.deepEqual(smooth.values,exact.values);
 assert.equal(smooth.source,exact.source);
 assert.equal(smooth.sampledCount,exact.sampledCount);
 assert.equal((await renderHeatmapImage(frame,grid,{...options,blur:3,maxBufferBytes:exact.bufferBytes})).diagnostic.code,'HEATMAP_IMAGE_BUDGET');
 assert.equal((await renderHeatmapImage(frame,grid,{...options,blur:3,maxWork:exact.width*exact.height})).diagnostic.code,'HEATMAP_WORK_BUDGET');
 const abort=new AbortController();
 let rowsReady=false;
 const aborted=await renderHeatmapImage(frame,grid,{...options,blur:3,chunkRows:8,signal:abort.signal,
  onProgress({completedRows,totalRows}){rowsReady=completedRows===totalRows;},
  yieldControl:async()=>{if(rowsReady)abort.abort();},
 });
 assert.equal(aborted.diagnostic.code,'HEATMAP_RENDER_CANCELLED');
});
