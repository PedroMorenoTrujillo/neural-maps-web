import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {exportMapImage,exportMapPdf,planMapImageExport} from '../dist/image-export.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function setup(t){
 const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),root=document.getElementById('map'),frame={width:400,height:200,rasterLayers:[]},destroyers=new Set();let destroyed=false;
 const sourceSvg='<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><g data-feature="original"/><g data-map-inset="island"/><text data-annotation="note">Literal &lt;text&gt;</text><g data-color-legend="current-page"/></svg>';
 const map={getFrame:()=>frame,getElement:()=>root,exportSvg:()=>sourceSvg,captureState:()=>({options:{title:'Original map'}}),isDestroyed:()=>destroyed,onDestroy(fn){destroyers.add(fn);return()=>destroyers.delete(fn);},destroy(){destroyed=true;for(const fn of destroyers)fn();}},canvases=[],images=[],urls=[],revoked=[],blobs=[],descriptor=Object.getOwnPropertyDescriptor(window,'Image'),create=document.createElement.bind(document),oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
 let decode=async()=>{},encode=(callback,type)=>callback(new Blob([new Uint8Array([255,216,255,217])],{type}));
 class Image {constructor(){images.push(this);}decode(){return decode();}removeAttribute(name){if(name==='src')this.src='';}}
 Object.defineProperty(document,'defaultView',{configurable:true,value:{Image,URL,setTimeout,clearTimeout}});URL.createObjectURL=blob=>{blobs.push(blob);const url='blob:test-'+urls.length;urls.push(url);return url;};URL.revokeObjectURL=url=>revoked.push(url);
 document.createElement=tag=>{if(tag!=='canvas')return create(tag);const calls=[],context={fillStyle:'',fillRect(...args){calls.push(['fill',this.fillStyle,...args]);},drawImage(...args){calls.push(['draw',...args]);}},canvas={width:0,height:0,calls,getContext:()=>context,toBlob(callback,type,quality){calls.push(['encode',type,quality]);encode(callback,type);}};canvases.push(canvas);return canvas;};
 t.after(()=>{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;if(descriptor)Object.defineProperty(window,'Image',descriptor);else delete window.Image;});
 return {document,window,map,frame,sourceSvg,canvases,images,urls,revoked,blobs,destroyers,setDecode:fn=>decode=fn,setEncode:fn=>encode=fn};
}
test('pure image sizing preserves aspect ratio and applies a hard bitmap budget',()=>{
 const frame={width:400,height:200};assert.deepEqual(unwrap(planMapImageExport(frame)),{type:'image/png',width:800,height:400,x:0,y:0,drawWidth:800,drawHeight:400,quality:.92,background:'transparent'});
 assert.equal(unwrap(planMapImageExport(frame,{width:100,scale:3})).height,150);assert.equal(unwrap(planMapImageExport(frame,{height:100,scale:1})).width,200);
 const boxed=unwrap(planMapImageExport(frame,{width:100,height:100,scale:1}));assert.equal(boxed.y,25);assert.equal(boxed.drawHeight,50);
 assert.equal(unwrap(planMapImageExport(frame,{type:'image/jpeg'})).background,'#ffffff');
 for(const options of [{width:8193,scale:1},{width:8192,height:8192,scale:1},{scale:0},{scale:Infinity},{quality:2},{type:'image/gif'},{background:'url(secret)'},{type:'image/jpeg',background:'transparent'},{width:0},null])assert.equal(planMapImageExport(frame,options).status,'invalid');
 assert.equal(planMapImageExport({width:NaN,height:20}).status,'invalid');
});
test('JPEG rasterizes the complete captured SVG, letterboxes and cleans all transient resources',async t=>{
 const s=setup(t),before={...s.frame},result=unwrap(await exportMapImage(s.map,{type:'image/jpeg',width:100,height:100,scale:1,quality:.8,background:'#aabbcc'}));assert.equal(result.type,'image/jpeg');assert.equal(await s.blobs[0].text(),s.sourceSvg);assert.deepEqual(s.frame,before);
 const canvas=s.canvases[0];assert.deepEqual(canvas.calls[0],['fill','#aabbcc',0,0,100,100]);assert.deepEqual(canvas.calls[1].slice(2),[0,25,100,50]);assert.deepEqual(canvas.calls[2],['encode','image/jpeg',.8]);assert.equal(canvas.width,0);assert.equal(canvas.height,0);assert.equal(s.images[0].src,'');assert.deepEqual(s.revoked,s.urls);assert.equal(s.destroyers.size,0);
});
test('transparent WebP, unsupported encoders and null encodings produce honest results',async t=>{
 const s=setup(t);assert.equal(unwrap(await exportMapImage(s.map,{type:'image/webp'})).type,'image/webp');assert(!s.canvases[0].calls.some(c=>c[0]==='fill'));
 s.setEncode(callback=>callback(new Blob(['png'],{type:'image/png'})));assert.equal((await exportMapImage(s.map,{type:'image/webp'})).diagnostic.code,'IMAGE_TYPE_UNSUPPORTED');
 s.setEncode(callback=>callback(null));assert.equal((await exportMapImage(s.map)).diagnostic.code,'IMAGE_EXPORT_FAILED');assert(s.canvases.every(c=>!c.width&&!c.height));assert.equal(s.destroyers.size,0);
});
test('decode failures, missing Canvas and destruction cancel without leaving object URLs',async t=>{
 const s=setup(t);s.setDecode(async()=>{throw Error('decode blocked');});assert.equal((await exportMapImage(s.map)).diagnostic.message,'decode blocked');assert.deepEqual(s.revoked,s.urls);
 const pending=deferred();s.setDecode(()=>pending.promise);const promise=exportMapImage(s.map);await Promise.resolve();await Promise.resolve();s.map.destroy();assert.equal((await promise).diagnostic.code,'MAP_DESTROYED');assert.deepEqual(s.revoked,s.urls);assert.equal(s.destroyers.size,0);pending.resolve();assert.equal((await exportMapImage(s.map)).diagnostic.code,'MAP_DESTROYED');
});
test('invalid requests allocate no image, canvas or URL',async t=>{
 const s=setup(t);assert.equal((await exportMapImage(s.map,{width:10000})).diagnostic.code,'IMAGE_EXPORT_BUDGET');assert.equal(s.images.length,0);assert.equal(s.canvases.length,0);assert.equal(s.urls.length,0);
});
test('PDF embeds one JPEG with accurate byte offsets, Unicode metadata and stable paper size across resolution',async t=>{
 const s=setup(t),blob=unwrap(await exportMapPdf(s.map,{title:'España () / <literal>',description:'Área Ω',language:'es-ES',scale:2}));assert.equal(blob.type,'application/pdf');const bytes=new Uint8Array(await blob.arrayBuffer()),text=new TextDecoder('latin1').decode(bytes);assert(text.startsWith('%PDF-1.4'));assert(text.includes('/MediaBox [0 0 300 150]'));assert(text.includes('/Width 800 /Height 400'));assert(text.includes('/Filter /DCTDecode'));assert(text.includes('/Title <feff004500730070006100f10061'));
 assert(text.includes('/StructTreeRoot 7 0 R /Lang (es-ES)'));
 assert(text.includes('/Figure <</MCID 0>> BDC'));
 assert(text.includes('/S /Figure /P 7 0 R /Pg 3 0 R /K 0 /Alt <feff00c1007200650061002003a9>'));
 const start=Number(text.match(/startxref\n(\d+)/)[1]);assert.equal(new TextDecoder().decode(bytes.slice(start,start+4)),'xref');const lines=text.slice(start).split('\n');for(let id=1;id<=8;id++){const offset=Number(lines[id+2].slice(0,10));assert.equal(new TextDecoder().decode(bytes.slice(offset,offset+7)),id+' 0 obj');}
 assert.equal((await exportMapPdf(s.map,{title:'x'.repeat(1001)})).status,'invalid');
 assert.equal((await exportMapPdf(s.map,{language:'en) /extra ('})).status,'invalid');
 assert.equal((await exportMapPdf(s.map,{description:''})).status,'invalid');
});

test('destroying a map during tile preparation aborts held image loads before SVG encoding',async t=>{
  const s=setup(t),held=deferred();
  s.frame.rasterLayers=[{tiles:[{url:'/tiles/held.png'}]}];
  s.setDecode(()=>held.promise);
  const pending=exportMapImage(s.map);
  assert.equal(s.images[0].src,'/tiles/held.png');
  s.map.destroy();
  assert.equal((await pending).diagnostic.code,'MAP_DESTROYED');
  assert.equal(s.images[0].src,'');
  assert.equal(s.canvases.length,0);
  assert.equal(s.urls.length,0);
  held.resolve();
});

test('a visible heading reserves an output strip and leaves the map aspect ratio intact',()=>{
  const frame={width:400,height:200};
  const plan=unwrap(planMapImageExport(frame,{width:400,height:260,scale:2,heading:'Title Ω <literal>'}));
  assert.equal(plan.heading,'Title Ω <literal>');
  assert.equal(plan.headingHeight,64);
  assert.equal(plan.drawWidth/plan.drawHeight,2);
  assert(plan.y>=plan.headingHeight);
  for(const heading of ['',42,'two\nlines','x'.repeat(257)]){
    assert.equal(planMapImageExport(frame,{heading}).diagnostic.code,'INVALID_IMAGE_HEADING');
  }
  assert.equal(planMapImageExport(frame,{heading:'Title',width:30,height:30,scale:1}).diagnostic.code,'INVALID_IMAGE_HEADING');
});

test('abort rejects an in-flight bitmap without destroying the live map and lets a fresh export succeed',async t=>{
  const s=setup(t),hold=deferred(),abort=new AbortController();
  s.setDecode(()=>hold.promise);
  const pending=exportMapImage(s.map,{signal:abort.signal});
  await Promise.resolve();
  assert.equal(s.urls.length,1);
  abort.abort();
  assert.equal((await pending).diagnostic.code,'IMAGE_EXPORT_CANCELLED');
  assert.deepEqual(s.revoked,s.urls);
  assert.equal(s.map.isDestroyed(),false);
  assert.equal(s.destroyers.size,0);
  hold.resolve();
  s.setDecode(async()=>{});
  assert.equal(unwrap(await exportMapImage(s.map)).type,'image/png');
});
