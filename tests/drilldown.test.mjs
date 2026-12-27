import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap,preparePointLayer,createMap,createDrilldown} from '../dist/index.js';
const source={title:'Source fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Synthetic fixture'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const geo=(id,size)=>unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[-size,-size],[size,-size],[size,size],[-size,size],[-size,-size]]]}}]},{source}));
const rootData=geo('parent',10),childData=geo('child',4),root={id:'root',title:'Root',data:rootData,links:{parent:'detail'}},detail={id:'detail',title:'Detail',data:childData};
function setup(options={}){const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),controller=unwrap(createMap(host,rootData,options));return {document,host,controller};}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('snapshots preserve immutable source ownership and restore uncontrolled camera/selection without freezing callers',()=>{
 const rows=[{featureId:'parent',value:5}],pointLayer=unwrap(preparePointLayer([{id:'p',coordinate:[0,0]}],{id:'points'})),{controller}=setup({data:rows,pointLayers:[pointLayer]});controller.select('parent');controller.zoomBy(3);const snapshot=controller.captureState();assert.equal(snapshot.data,rootData);assert.equal(snapshot.options.pointLayers[0],pointLayer);assert(Object.isFrozen(snapshot.options.data));assert(!Object.isFrozen(rows));rows[0].value=100;controller.update(childData,{});assert.equal(controller.restoreState(snapshot).status,'ok');assert.equal(controller.getFrame().baseFeatures[0].value,5);assert.equal(controller.getFrame().camera.zoom,3);assert(controller.exportSvg().includes('data-selected="true"'));controller.zoomBy(2);assert.equal(controller.getFrame().camera.zoom,6);controller.destroy();
});
test('preloaded drilldown restores each parent state, titles and source measurements',async()=>{
 const {controller}=setup({data:[{featureId:'parent',value:10}]});controller.zoomBy(2);controller.select('parent');const nav=unwrap(createDrilldown(controller,{root,levels:[detail]}));assert.equal((await nav.drillFeature('parent')).status,'ok');assert.equal(controller.getData(),childData);assert.deepEqual(controller.getFrame().unmatchedDataIds,[]);assert.equal(controller.getFrame().camera.zoom,1);assert.deepEqual(nav.getState().path.map(p=>p.id),['root','detail']);assert.equal(nav.drillUp().status,'ok');assert.equal(controller.getData(),rootData);assert.equal(controller.getFrame().camera.zoom,2);assert.equal(controller.getFrame().baseFeatures[0].value,10);assert(controller.exportSvg().includes('data-selected="true"'));assert.equal(nav.getState().currentId,'root');controller.zoomBy(2);assert.equal(controller.getFrame().camera.zoom,4);controller.destroy();assert(nav.getState().destroyed);
});
test('async loading captures the latest parent view and rejects stale results after cancellation',async()=>{
 const {controller}=setup(),requests=[];const nav=unwrap(createDrilldown(controller,{root,load(id,context){const request={id,context,...deferred()};requests.push(request);return request.promise;}})),first=nav.drillFeature('parent');assert.equal(nav.getState().loadingId,'detail');controller.zoomBy(2);nav.cancel();assert(requests[0].context.signal.aborted);requests[0].resolve(detail);assert.equal((await first).diagnostic.code,'DRILLDOWN_CANCELLED');assert.equal(controller.getData(),rootData);
 const second=nav.drillFeature('parent');controller.zoomBy(2);requests[1].resolve(detail);assert.equal((await second).status,'ok');nav.drillUp();assert.equal(controller.getFrame().camera.zoom,4);controller.destroy();
});
test('last navigation wins and Back at root cancels pending detail without undoing current camera',async()=>{
 const {controller}=setup(),requests=[];const nav=unwrap(createDrilldown(controller,{root,load(id,context){const request={id,context,...deferred()};requests.push(request);return request.promise;}})),first=nav.drillTo('detail'),second=nav.drillTo('other');assert(requests[0].context.signal.aborted);requests[0].resolve(detail);requests[1].resolve({id:'other',title:'Other',data:childData});assert.equal((await first).status,'invalid');assert.equal((await second).status,'ok');assert.equal(nav.getState().currentId,'other');nav.drillUp();const pending=nav.drillTo('detail');controller.zoomBy(3);nav.drillUp();assert(requests[2].context.signal.aborted);assert.equal(controller.getFrame().camera.zoom,3);requests[2].resolve(detail);assert.equal((await pending).status,'invalid');controller.destroy();
});
test('bad source data, mismatched levels and loader errors leave the current map unchanged',async()=>{
 for(const load of [async()=>{throw Error('Failed source');},async()=>({...detail,id:'wrong'}),async()=>({...detail,data:{...childData}})]){const {controller}=setup(),before=controller.getFrame(),nav=unwrap(createDrilldown(controller,{root,load}));assert.equal((await nav.drillTo('detail')).status,'invalid');assert.equal(controller.getFrame(),before);assert.equal(nav.getState().loadingId,undefined);assert.equal(nav.getState().path.length,1);controller.destroy();}
});
test('preloaded definitions remain available with a zero lazy cache budget and hierarchy links use real IDs',async()=>{
 const {controller}=setup();assert.equal(createDrilldown(controller,{root:{...root,links:{invented:'detail'}}}).status,'invalid');const other={id:'other',title:'Other',data:childData},nav=unwrap(createDrilldown(controller,{root,levels:[detail,other],maxCachedLevels:0}));assert.equal((await nav.drillTo('detail')).status,'ok');nav.drillUp();assert.equal((await nav.drillTo('other')).status,'ok');assert.equal((await nav.drillTo('root')).diagnostic.code,'DRILLDOWN_CYCLE');controller.destroy();
});
test('destroy always aborts pending navigation and cleans resources even if another listener throws',async()=>{
 const {controller,host}=setup();controller.onDestroy(()=>{throw Error('External listener');});const pending=deferred();let signal;const nav=unwrap(createDrilldown(controller,{root,load(id,context){signal=context.signal;return pending.promise;}})),result=nav.drillTo('detail');assert.throws(()=>controller.destroy(),AggregateError);assert.equal(host.children.length,0);assert(signal.aborted);assert(nav.getState().destroyed);pending.resolve(detail);assert.equal((await result).diagnostic.code,'DRILLDOWN_CANCELLED');controller.destroy();
});

test('configured drilldown fades accepted levels and restores parent camera, opacity and resources',async()=>{
  const {controller}=setup();
  const rootNode=controller.getElement();
  rootNode.style.setProperty('opacity','.8');
  let time=0,next=0;
  const pending=new Map();
  const scheduler={
    now:()=>time,
    request(callback){pending.set(++next,callback);return next;},
    cancel(handle){pending.delete(handle);},
  };
  const step=timestamp=>{
    time=timestamp;
    const callbacks=[...pending.values()];
    pending.clear();
    for(const callback of callbacks)callback(timestamp);
  };
  controller.zoomBy(2);
  const before=controller.getFrame().camera;
  const nav=unwrap(createDrilldown(controller,{
    root,levels:[detail],transition:{duration:200,easing:'linear',scheduler},
  }));
  assert.equal(rootNode.style.getPropertyValue('opacity'),'.8');
  assert.equal(pending.size,0);
  unwrap(await nav.drillFeature('parent'));
  assert.equal(controller.getData(),childData);
  assert.equal(rootNode.style.getPropertyValue('opacity'),'0');
  assert.equal(pending.size,1);
  step(100);
  assert.equal(Number(rootNode.style.getPropertyValue('opacity')),.4);
  unwrap(nav.drillUp());
  assert.equal(controller.getData(),rootData);
  assert.deepEqual(controller.getFrame().camera,before);
  assert.equal(pending.size,1);
  step(300);
  assert.equal(rootNode.style.getPropertyValue('opacity'),'.8');
  assert.equal(pending.size,0);
  unwrap(await nav.drillFeature('parent'));
  nav.destroy();
  assert.equal(rootNode.style.getPropertyValue('opacity'),'.8');
  assert.equal(pending.size,0);
  controller.destroy();
});

test('reduced drilldown commits immediately without a temporary opacity or animation frame',async()=>{
  const {controller}=setup();
  let scheduled=0;
  const nav=unwrap(createDrilldown(controller,{
    root,levels:[detail],transition:{reducedMotion:'respect',getMedia:()=>({matches:true}),scheduler:{
      now:()=>0,request(){scheduled++;return 1;},cancel(){},
    }},
  }));
  unwrap(await nav.drillFeature('parent'));
  assert.equal(controller.getData(),childData);
  assert.equal(controller.getElement().style.getPropertyValue('opacity')??'','');
  unwrap(nav.drillUp());
  assert.equal(controller.getData(),rootData);
  assert.equal(scheduled,0);
  controller.destroy();
});

function zoomFixture(options={},settings={},extra={}){
  const data=unwrap(prepareMap({type:'FeatureCollection',features:[0,34].map((x,i)=>({
    type:'Feature',id:i?'other':'parent',properties:{name:'Region '+i},
    geometry:{type:'Polygon',coordinates:[[[x,0],[x+2,0],[x+2,2],[x,2],[x,0]]]}
  }))},{source}));
  const {controller}=setup();
  unwrap(controller.update(data,options));
  let time=0,next=0;
  const pending=new Map();
  const scheduler={
    now:()=>time,
    request(callback){pending.set(++next,callback);return next;},
    cancel(handle){pending.delete(handle);},
  };
  const nav=unwrap(createDrilldown(controller,{
    root:{...root,data},levels:[detail],...extra,
    transition:{zoomToFeature:true,duration:100,easing:'linear',scheduler,...settings}
  }));
  function step(ms){
    time+=ms;
    const callbacks=[...pending.values()];
    pending.clear();
    for(const cb of callbacks)cb(time);
  }
  return {controller,nav,data,step,pending};
}
test('region zoom precedes replacement, fades detail and reverses to the saved camera and selection',async()=>{
  const {controller,nav,data,step,pending}=zoomFixture();
  controller.select('parent');
  controller.zoomBy(1.3);
  const before=controller.captureState();
  const enter=nav.drillFeature('parent');
  await Promise.resolve();
  assert.equal(pending.size,1);
  step(50);
  const mid=controller.getFrame().camera;
  assert.ok(mid.zoom>before.camera.zoom);
  assert.equal(controller.getData(),data);
  assert.equal(nav.getState().loadingId,'detail');
  step(50);
  unwrap(await enter);
  assert.equal(controller.getData(),childData);
  const host=controller.getElement(),outgoing=()=>host.querySelector('[data-map-outgoing]');
  assert.equal(host.style.getPropertyValue('opacity'),'');
  assert.equal(outgoing().getAttribute('aria-hidden'),'true');
  assert.equal(outgoing().hasAttribute('inert'),true);
  step(50);
  assert.equal(outgoing().style.opacity,'0.5');
  step(50);
  assert.equal(outgoing(),null);
  unwrap(nav.drillUp());
  assert.equal(controller.getData(),data);
  assert.ok(controller.getFrame().camera.zoom>mid.zoom);
  step(50);
  assert.ok(Math.abs(controller.getFrame().camera.zoom-mid.zoom)<1e-8);
  assert.equal(outgoing().style.opacity,'0.5');
  step(50);
  assert.equal(outgoing(),null);
  assert.deepEqual(controller.captureState().camera,before.camera);
  assert.equal(controller.captureState().selectedId,'parent');
  assert.equal(pending.size,0);
  controller.destroy();
});
test('zoom cancellation, supersession, user camera and invalid child never commit stale levels',async()=>{
  for(const action of ['cancel','back','destroy','supersede','external','invalid']){
    const {controller,nav,data,step,pending}=zoomFixture({}, {},action==='invalid'?{levels:[{...detail,options:{width:-1}}]}:{});
    const before=controller.captureState();
    const enter=nav.drillFeature('parent');
    await Promise.resolve();
    step(50);
    assert.ok(controller.getFrame().camera.zoom>before.camera.zoom);
    if(action==='cancel')nav.cancel();
    if(action==='back')nav.drillUp();
    if(action==='destroy')nav.destroy();
    if(action==='supersede'){const newer=nav.drillFeature('parent');nav.cancel();await newer;}
    if(action==='external')controller.setCamera({zoom:2,panX:3,panY:5});
    if(action==='invalid')step(50);
    const result=await enter;
    assert.equal(result.status,'invalid',action);
    assert.equal(controller.getData(),data);
    assert.deepEqual(controller.getFrame().camera,action==='external'?{zoom:2,panX:3,panY:5}:before.camera,action);
    assert.equal(pending.size,0);
    controller.destroy();
  }
});
test('no camera staging with reduced motion, zero duration or a controlled camera',async()=>{
  for(const [options,settings] of [[{},{getMedia:()=>({matches:true})}],[{},{duration:0}],[{camera:{zoom:2,panX:0,panY:0}},{}]]){
    const {controller,nav,step,pending}=zoomFixture(options,settings);
    const moves=[];
    controller.subscribe(event=>{if(event.type==='camera')moves.push(event.camera);});
    unwrap(await nav.drillFeature('parent'));
    step(100);
    unwrap(nav.drillUp());
    step(100);
    assert.deepEqual(moves,options.camera?[{zoom:1,panX:0,panY:0},options.camera]:[]);
    assert.equal(pending.size,0);
    controller.destroy();
  }
});

test('Back can be interrupted and reduced motion can change between levels',async()=>{
  for(const reduce of [false,true]){
    const media={matches:false};
    const {controller,nav,step,pending}=zoomFixture({}, {getMedia:()=>media});
    const before=controller.captureState();
    const enter=nav.drillFeature('parent');
    await Promise.resolve();
    step(100);
    unwrap(await enter);
    media.matches=reduce;
    unwrap(nav.drillUp());
    if(!reduce){
      step(45);
      assert.ok(controller.getFrame().camera.zoom>before.camera.zoom);
      nav.cancel();
    }
    assert.deepEqual(controller.getFrame().camera,before.camera);
    assert.equal(pending.size,0);
    controller.destroy();
  }
});
test('transition flag validation never invokes accessors and rejects incorrect types',()=>{
  const {controller}=setup();
  let called=false;
  for(const transition of [{zoomToFeature:'true'},{get zoomToFeature(){called=true;return true;}}]){
    assert.equal(createDrilldown(controller,{root,transition}).status,'invalid');
  }
  assert.equal(called,false);
  controller.destroy();
});
