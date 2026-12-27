import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,createMap} from '../dist/index.js';
import {pixelToLonLat,lonLatToPixel} from '@neural-maps/core';

const data=prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'source-region',properties:{name:'Source region'},geometry:{type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]]]}}]},{source:{title:'Fixture',url:'https://example.org',license:'Test',version:'1',attribution:'Fixture'}}).value;
function setup(options={}){
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const cameras=[],selections=[];
  const map=createMap(document.getElementById('map'),data,{onCameraChange:c=>cameras.push(c),onSelect:f=>selections.push(f?.id),...options}).value;
  const surface=document.querySelector('.nm-map-surface'),captured=new Set(),captures=[];
  surface.getBoundingClientRect=()=>({left:40,top:20,width:400,height:230});
  surface.setPointerCapture=id=>{captured.add(id);captures.push(id);};
  surface.hasPointerCapture=id=>captured.has(id);surface.releasePointerCapture=id=>captured.delete(id);
  function pointer(type,id,x,y,{kind='touch',target=type==='pointerdown'?surface:window,button=0}={}){
    const event=new window.Event(type,{bubbles:true,cancelable:true});
    Object.assign(event,{pointerId:id,pointerType:kind,clientX:x,clientY:y,button});target.dispatchEvent(event);return event;
  }
  return {map,surface,window,document,cameras,selections,captured,captures,pointer};
}
const close=(a,b)=>assert(Math.abs(a-b)<1e-7,`${a} != ${b}`);

test('one touch pans in logical pixels with a preview and one final camera commit',()=>{
  const s=setup(),before=s.map.getFrame();assert.equal(s.surface.style.touchAction,'none');
  s.pointer('pointerdown',1,140,120);s.pointer('pointermove',1,165,138);
  assert.equal(s.map.getFrame(),before);assert.equal(s.cameras.length,0);
  assert(s.surface.querySelector('[data-map-geometry]').getAttribute('transform').includes('translate(50,36)'));
  s.pointer('pointerup',1,165,138);close(s.map.getFrame().camera.panX,50);close(s.map.getFrame().camera.panY,36);assert.equal(s.cameras.length,1);
  assert.deepEqual(s.map.getFrame().features.map(f=>f.id),['source-region']);assert.equal(s.captured.size,0);s.map.destroy();
});
test('pinch preserves the geographic anchor while its midpoint moves',()=>{
  const s=setup(),start=s.map.getFrame(),anchor=pixelToLonLat(start,300,200);
  s.pointer('pointerdown',1,140,120);s.pointer('pointerdown',2,240,120);
  s.pointer('pointermove',1,100,140);s.pointer('pointermove',2,300,140);
  assert.equal(s.cameras.length,0);s.pointer('pointerup',1,100,140);assert.equal(s.cameras.length,0);s.pointer('pointerup',2,300,140);
  const frame=s.map.getFrame(),point=lonLatToPixel(frame,anchor);close(frame.camera.zoom,2);close(point.x,320);close(point.y,240);assert.equal(s.cameras.length,1);s.map.destroy();
});
test('one-to-two-to-one finger transitions preserve the accumulated pan and zoom',()=>{
  const s=setup();s.pointer('pointerdown',1,100,100);s.pointer('pointermove',1,120,110);
  s.pointer('pointerdown',2,220,110);s.pointer('pointermove',2,320,110);s.pointer('pointerup',2,320,110);
  const transform=s.surface.querySelector('[data-map-geometry]').getAttribute('transform');s.pointer('pointermove',1,120,110);assert.equal(s.surface.querySelector('[data-map-geometry]').getAttribute('transform'),transform);
  s.pointer('pointermove',1,130,120);s.pointer('pointerup',1,130,120);close(s.map.getFrame().camera.zoom,2);assert.equal(s.cameras.length,1);s.map.destroy();
});
test('a plain tap keeps the SVG target and selects without a pan or pointer capture',()=>{
  const s=setup(),path=s.surface.querySelector('[data-feature]');s.pointer('pointerdown',1,140,120,{target:path});s.pointer('pointerup',1,140,120,{target:path});
  assert.equal(s.captures.length,0);path.dispatchEvent(new s.window.Event('click',{bubbles:true}));assert.deepEqual(s.selections,['source-region']);assert.equal(s.cameras.length,0);s.map.destroy();
});
test('synthetic clicks after a drag are suppressed, but the next real tap works',()=>{
  const s=setup();s.pointer('pointerdown',1,140,120);s.pointer('pointermove',1,165,120);s.pointer('pointerup',1,165,120);
  s.surface.dispatchEvent(new s.window.Event('click',{bubbles:true}));assert.equal(s.selections.length,0);
  const path=s.surface.querySelector('[data-feature]');s.pointer('pointerdown',2,140,120,{target:path});s.pointer('pointerup',2,140,120,{target:path});path.dispatchEvent(new s.window.Event('click',{bubbles:true}));assert.deepEqual(s.selections,['source-region']);s.map.destroy();
});
test('page touch mode leaves scrolling/zoom to the browser and can be toggled back',()=>{
  const s=setup({touchInteraction:'page'}),before=s.map.getFrame();assert.equal(s.surface.style.touchAction,'auto');
  s.pointer('pointerdown',1,140,120);const move=s.pointer('pointermove',1,140,160);s.pointer('pointerup',1,140,160);assert.equal(move.defaultPrevented,false);assert.equal(s.map.getFrame(),before);assert.equal(s.cameras.length,0);
  assert.equal(s.map.updateOptions({touchInteraction:'map'}).status,'ok');assert.equal(s.surface.style.touchAction,'none');s.pointer('pointerdown',2,140,120);s.pointer('pointermove',2,140,150);s.pointer('pointerup',2,140,150);close(s.map.getFrame().camera.panY,60);s.map.destroy();
});
test('controlled camera receives one proposal and does not self-apply a touch gesture',()=>{
  const s=setup({camera:{zoom:1,panX:0,panY:0}});s.pointer('pointerdown',1,140,120);s.pointer('pointermove',1,160,130);s.pointer('pointerup',1,160,130);
  assert.equal(s.map.getFrame().camera.panX,0);assert.equal(s.cameras.length,1);close(s.cameras[0].panX,40);assert.equal(s.surface.querySelector('[data-map-geometry]').getAttribute('transform'),null);s.map.destroy();
});
test('cancellation, lost capture and blur discard previews without committing',()=>{
  for(const reason of ['pointercancel','lostpointercapture','blur']){const s=setup(),before=s.map.getFrame();s.pointer('pointerdown',1,140,120);s.pointer('pointermove',1,170,140);
    if(reason==='blur')s.window.dispatchEvent(new s.window.Event('blur'));else {if(reason==='lostpointercapture')s.captured.delete(1);s.pointer(reason,1,170,140,{target:reason==='lostpointercapture'?s.surface:s.window});}
    assert.equal(s.map.getFrame(),before);assert.equal(s.cameras.length,0);assert.equal(s.captured.size,0);assert.equal(s.surface.querySelector('[data-map-geometry]').getAttribute('transform'),null);s.pointer('pointerup',1,170,140);assert.equal(s.cameras.length,0);s.map.destroy();}
});
test('updates and destruction safely interrupt active gestures',()=>{
  const s=setup();s.pointer('pointerdown',1,140,120);s.pointer('pointermove',1,170,140);assert.equal(s.map.updateOptions({projection:'mercator'}).status,'ok');s.pointer('pointerup',1,170,140);assert.equal(s.cameras.length,0);assert.equal(s.map.getFrame().projection,'mercator');
  s.pointer('pointerdown',2,140,120);s.pointer('pointermove',2,170,140);s.map.destroy();s.pointer('pointerup',2,170,140);assert.equal(s.cameras.length,0);assert.equal(s.captured.size,0);
});
test('pinch zoom clamps and coincident touch points stay finite',()=>{
  const s=setup();s.pointer('pointerdown',1,140,120);s.pointer('pointerdown',2,150,120);s.pointer('pointermove',2,10000,120);s.pointer('pointerup',2,10000,120);s.pointer('pointerup',1,140,120);assert.equal(s.map.getFrame().camera.zoom,64);s.map.resetView();
  s.pointer('pointerdown',3,140,120);s.pointer('pointerdown',4,140,120);s.pointer('pointermove',4,160,120);s.pointer('pointerup',4,160,120);s.pointer('pointerup',3,140,120);assert(Object.values(s.map.getFrame().camera).every(Number.isFinite));s.map.destroy();
});
test('mouse dragging is preserved and invalid touch options are transactional',()=>{
  const s=setup();s.pointer('pointerdown',1,140,120,{kind:'mouse'});s.pointer('pointermove',1,170,140,{kind:'mouse'});s.pointer('pointerup',1,170,140,{kind:'mouse'});close(s.map.getFrame().camera.panX,60);
  const frame=s.map.getFrame();assert.equal(s.map.updateOptions({touchInteraction:'invalid'}).status,'invalid');assert.equal(s.map.getFrame(),frame);assert.equal(s.surface.style.touchAction,'none');assert.equal(s.document.querySelector('button[aria-label="Acercar"]').style.width,'44px');s.map.destroy();
});

// Chromium's implicit touch capture transfers from the pressed SVG child to
// the surface. The child's bubbled loss must not cancel the acquired gesture.
test('implicit child capture transfer keeps drag and pinch continuous',()=>{
 for(const pinch of [false,true]){
  const s=setup(),child=s.surface.querySelector('[data-feature]');
  s.pointer('pointerdown',1,140,120,{target:child});s.pointer('pointermove',1,160,130);
  s.pointer('lostpointercapture',1,160,130,{target:child});
  assert(s.captured.has(1));assert(s.surface.querySelector('[data-map-geometry]').hasAttribute('transform'));
  if(pinch){s.pointer('pointerdown',2,240,130,{target:child});s.pointer('lostpointercapture',2,240,130,{target:child});s.pointer('pointermove',2,320,130);s.pointer('pointerup',2,320,130);}
  s.pointer('pointermove',1,170,140);s.pointer('pointerup',1,170,140);
  assert.equal(s.cameras.length,1);assert(s.map.getFrame().camera.panX!==0);assert.equal(s.map.getFrame().camera.zoom,pinch?2:1);assert.equal(s.captured.size,0);s.map.destroy();
 }
});

test('drag preview and final camera stop at projected edges on both axes at every zoom',()=>{
  for(const kind of ['mouse','touch'])for(const zoom of [.5,1,64]){
    const s=setup();
    s.map.setCamera({panX:0,panY:0,zoom});
    for(const sign of [1,-1]){
      let last;
      for(let i=0;i<3;i++){
        s.pointer('pointerdown',1,180,120,{kind});
        s.pointer('pointermove',1,sign*1e6,sign*1e6,{kind});
        const preview=s.surface.querySelector('[data-map-geometry]').style.transform;
        assert(!preview?.includes('2000000'));
        s.pointer('pointerup',1,sign*1e6,sign*1e6,{kind});
        const frame=s.map.getFrame(),bounds=frame.features[0].bounds;
        assert(bounds.right>0&&bounds.left<frame.width&&bounds.top<frame.height&&bounds.bottom>0);
        if(last)assert.deepEqual(frame.camera,last);
        last=frame.camera;
      }
    }
    s.map.resetView();
    assert.deepEqual(s.map.getFrame().camera,{panX:0,panY:0,zoom:1});
    s.map.destroy();
  }
});

test('free pan is opt-in and explicit camera positioning stays available',()=>{
  const s=setup({navigation:{panBounds:'none'}});
  s.pointer('pointerdown',1,160,120);
  s.pointer('pointermove',1,2160,2120);
  s.pointer('pointerup',1,2160,2120);
  close(s.map.getFrame().camera.panX,4000);
  assert.equal(s.map.updateOptions({navigation:{panBounds:'wrong'}}).status,'invalid');
  s.map.updateOptions({navigation:{panBounds:'map'}});
  s.map.setCamera({zoom:1,panX:3000,panY:3000});
  close(s.map.getFrame().camera.panX,3000);
  s.map.destroy();
});
