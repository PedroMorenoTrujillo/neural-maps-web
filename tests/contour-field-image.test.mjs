import assert from 'node:assert/strict';
import test from 'node:test';
import {encodeContourFieldImage,planWebMap,prepareContourLayers,prepareMap,renderContourFieldImage,sampleContourFieldPixel,serializeContourFieldImage,sourceCoordinateToPixel} from '../dist/index.js';
import * as optional from '../dist/entries/heatmap.js';

const source={title:'Scalar fixture',url:'local:',license:'Test',version:'1',attribution:'Test'};
const geometry={type:'Feature',id:'surface',properties:{},geometry:{type:'Polygon',coordinates:[[[0,0],[2,0],[2,1],[0,1],[0,0]]]}};
function ok(result){
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
}
const planar=ok(prepareMap(geometry,{source,coordinateSpace:'planar'}));
const geographic=ok(prepareMap(geometry,{source}));
const grid={x:[0,1,2],y:[0,1],values:[0,0,null,0,8,20]};
const contour=ok(prepareContourLayers(grid,{id:'height',source,levels:[4],prepareField:true,colorScale:{domain:[0,8],colors:['#000000','#ffffff']}}));
const plan=()=>ok(planWebMap(planar,{width:128,height:96,areaLayers:[contour.bands],routeLayers:[contour.lines]}));
const close=(actual,expected)=>assert(Math.abs(actual-expected)<1e-8,actual+' was not '+expected);

test('the optional contour image preserves holes and samples its projected mesh instead of band midpoints',async()=>{
  const frame=plan();
  const image=ok(await optional.renderContourFieldImage(frame,contour.field,{includeValues:true,yieldControl:async()=>{}}));
  assert.equal(image.source,contour.field);assert.equal(image.frame,frame);
  assert.deepEqual(image.paletteDomain,[0,8]);assert(image.sampledCount>0&&image.transparentCount>0);
  const at=coordinate=>{
    const point=sourceCoordinateToPixel(frame,coordinate);
    const pixel=Math.floor(point.y*image.height/frame.height)*image.width+Math.floor(point.x*image.width/frame.width);
    return {point,rgba:Array.from(image.rgba.slice(pixel*4,pixel*4+4)),value:image.values[pixel]};
  };
  const measured=at([.65,.25]),hole=at([1.5,.25]);
  close(ok(sampleContourFieldPixel(frame,contour.field,measured.point.x,measured.point.y)),2);
  assert.equal(measured.rgba[3],255);assert(measured.value>1.5&&measured.value<2.5);
  assert.deepEqual(hole.rgba,[0,0,0,0]);assert.equal(hole.value,0);
  assert.equal(ok(sampleContourFieldPixel(frame,contour.field,hole.point.x,hole.point.y)),undefined);
  assert.equal(image.bufferBytes,image.width*image.height*12);
});

test('rendering supports bounded cancellation, coordinate-space validation and safe SVG export',async()=>{
  const frame=plan();
  const abort=new AbortController();
  const cancelled=await renderContourFieldImage(frame,contour.field,{signal:abort.signal,chunkRows:1,onProgress(){abort.abort();}});
  assert.equal(cancelled.diagnostic.code,'CONTOUR_RENDER_CANCELLED');
  assert.equal((await renderContourFieldImage(frame,contour.field,{maxPixels:4})).diagnostic.code,'CONTOUR_IMAGE_BUDGET');
  assert.equal((await renderContourFieldImage(frame,contour.field,{maxWork:4})).diagnostic.code,'CONTOUR_WORK_BUDGET');
  assert.equal((await renderContourFieldImage(ok(planWebMap(geographic,{})),contour.field)).diagnostic.code,'CONTOUR_FIELD_SPACE_MISMATCH');
  const image=ok(await renderContourFieldImage(frame,contour.field,{resolution:.125}));
  let canvas;
  const document={createElement(){return canvas={width:0,height:0,getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}}),toDataURL:()=>'data:image/png;base64,AAAA'};}};
  const encoded=ok(encodeContourFieldImage(image,document));
  const svg=ok(serializeContourFieldImage(encoded,'view'));
  assert(svg.includes('data-contour-field="main"')&&svg.includes('data:image/png;base64,AAAA'));
  assert.equal(serializeContourFieldImage({...encoded,url:'javascript:bad'}).status,'invalid');
  assert.equal(canvas.width,0);assert.equal(canvas.height,0);
});
