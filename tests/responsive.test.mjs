import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap} from '../dist/index.js';
import {createMapResponsive} from '../dist/responsive.js';
import {createMapEvents} from '../dist/events.js';
import {snapshotOptions} from '../dist/snapshot.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.code+': '+result.diagnostic?.message);return result.value;};
const rule=(id,condition,options)=>({id,condition,options});
function fake(initial={}){
  let options=snapshotOptions(initial),data={},frame={width:initial.width??800,height:initial.height??500},dead=false,behavior;
  const destroys=new Set(),history=[],events=createMapEvents(()=>options,()=>frame);
  const map={
    isDestroyed:()=>dead,getData:()=>data,getFrame:()=>frame,captureState:()=>({data,options,camera:{zoom:1,panX:0,panY:0},selectedId:null,selectedArea:null}),
    subscribe:(...args)=>events.subscribe(...args),onDestroy(listener){destroys.add(listener);return ()=>destroys.delete(listener);},
    updateOptions(patch){return events.batch(()=>{history.push(patch);const before=behavior?.('before',patch);if(before)return before;const prior=frame;options=snapshotOptions({...options,...patch});frame={...frame,width:options.width??800,height:options.height??500};if(frame.width!==prior.width||frame.height!==prior.height)events.emit({type:'resize',previous:{width:prior.width,height:prior.height},size:{width:frame.width,height:frame.height}});events.emit({type:'render'});behavior?.('after',patch);return {status:'ok',value:frame};});},
    update(next,nextOptions={}){return events.batch(()=>{data=next;options=snapshotOptions(nextOptions);frame={width:options.width??800,height:options.height??500};events.emit({type:'render'});return {status:'ok',value:frame};});},
    destroy(){dead=true;for(const listener of [...destroys])listener();destroys.clear();events.close();}
  };
  return {map,history,get options(){return options;},setBehavior(next){behavior=next;},silent(patch){options=snapshotOptions({...options,...patch});},get destroyListeners(){return destroys.size;}};
}

test('responsive rules match inclusive frame dimensions and later complete option properties win',()=>{
  const f=fake({width:600,height:300,labels:{enabled:true,fontSize:20}}),owner=ok(createMapResponsive(f.map,{rules:[rule('all',{}, {showControls:true,labels:{enabled:true,fontSize:12}}),rule('small',{maxWidth:600,minHeight:300,maxHeight:300},{labels:{enabled:false}})]}));
  assert.deepEqual(owner.getState().activeRuleIds,['all','small']);assert.equal(f.options.showControls,true);assert.deepEqual({...f.options.labels},{enabled:false});
  ok(f.map.updateOptions({width:601}));assert.deepEqual(owner.getState().activeRuleIds,['all']);assert.equal(f.options.labels.fontSize,12);
  ok(f.map.updateOptions({width:600,height:301}));assert.deepEqual(owner.getState().activeRuleIds,['all']);
  owner.destroy();assert.equal(f.options.labels.fontSize,20);assert.equal(f.options.showControls,undefined);assert.equal(f.options.width,600);assert.equal(f.options.height,301);
});

test('unchanged render and size events never write presentation options again',()=>{
  const f=fake(),owner=ok(createMapResponsive(f.map,{maxUpdates:1,rules:[rule('all',{}, {showLabels:false})]}));assert.equal(f.history.length,1);
  for(let i=0;i<100;i++)ok(f.map.updateOptions({title:'External '+i}));assert.equal(f.history.length,101);
  for(let i=0;i<10;i++)ok(owner.refresh());assert.equal(f.history.length,101);
  owner.destroy();assert.equal(f.options.title,'External 99');assert.equal(f.options.showLabels,undefined);
});

test('application conditions can hide a layer and restore it without a resize',()=>{
  const f=fake({width:390,hiddenLayers:['basemap']});
  let detailOpen=false,failCondition=false;
  const owner=ok(createMapResponsive(f.map,{rules:[
    rule('compact-detail',{maxWidth:500,matches:({width})=>{
      assert.equal(width,390);
      if(failCondition)throw Error('Test condition failure');
      return detailOpen;
    }},{hiddenLayers:['basemap','secondary']}),
  ]}));
  assert.deepEqual(owner.getState().activeRuleIds,[]);
  detailOpen=true;
  ok(owner.refresh());
  assert.deepEqual(f.options.hiddenLayers,['basemap','secondary']);
  failCondition=true;
  assert.equal(owner.refresh().diagnostic.code,'RESPONSIVE_CONDITION_FAILED');
  assert.deepEqual(f.options.hiddenLayers,['basemap','secondary']);
  failCondition=false;
  detailOpen=false;
  ok(owner.refresh());
  assert.deepEqual(f.options.hiddenLayers,['basemap']);
  owner.destroy();
});

test('caller mutation cannot alter prepared rules, conditions or nested option arrays',()=>{
  const f=fake({width:400}),rules=[rule('small',{maxWidth:500},{appearance:{regions:{dash:[2,3]}},labels:{enabled:false}})],owner=ok(createMapResponsive(f.map,{rules}));
  rules[0].condition.maxWidth=1;rules[0].options.appearance.regions.dash[0]=99;rules[0].options.labels.enabled=true;rules.push(rule('extra',{}, {showControls:false}));
  ok(f.map.updateOptions({width:450}));assert.deepEqual(owner.getState().activeRuleIds,['small']);assert.deepEqual(f.options.appearance.regions.dash,[2,3]);assert.equal(f.options.labels.enabled,false);owner.destroy();
});

test('external complete option changes become the new base while responsive rules remain applied',()=>{
  const formatter=()=>'',f=fake({width:400,labels:{enabled:true,fontSize:12,formatter},theme:'light'}),owner=ok(createMapResponsive(f.map,{rules:[rule('small',{maxWidth:500},{labels:{enabled:false},theme:'dark'})]}));
  const external={enabled:true,fontSize:18,formatter};ok(f.map.updateOptions({labels:external,theme:'high-contrast',description:'Keep'}));
  assert.equal(f.options.labels.enabled,false);assert.equal(f.options.theme,'dark');
  ok(f.map.updateOptions({width:700}));assert.equal(f.options.labels.fontSize,18);assert.equal(f.options.labels.formatter,formatter);assert.equal(f.options.theme,'high-contrast');assert.equal(f.options.description,'Keep');owner.destroy();
});

test('disabling, exiting and destruction restore only properties that still hold the last owner value',()=>{
  const f=fake({width:400,showControls:true,showLabels:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('small',{maxWidth:500},{showControls:false,showLabels:false})]}));
  f.silent({showControls:'external-marker'});owner.destroy();assert.equal(f.options.showControls,'external-marker');assert.equal(f.options.showLabels,true);assert.equal(owner.getState().destroyed,true);assert.equal(owner.refresh().diagnostic.code,'RESPONSIVE_DESTROYED');
  const second=ok(createMapResponsive(f.map,{rules:[rule('small',{maxWidth:500},{showLabels:false})]}));ok(second.setEnabled(false));assert.equal(f.options.showLabels,true);assert.equal(second.getState().enabled,false);ok(second.setEnabled(true));assert.equal(f.options.showLabels,false);ok(f.map.updateOptions({width:800}));assert.equal(f.options.showLabels,true);second.destroy();
});

test('source replacement abandons old source leases and never restores old presentation into the new map',()=>{
  const f=fake({title:'Old',showLabels:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('all',{}, {title:'Responsive',showLabels:false})]}));
  ok(f.map.update({}, {title:'New',showLabels:true,width:400}));assert.equal(f.options.title,'Responsive');owner.destroy();assert.equal(f.options.title,'New');assert.equal(f.options.showLabels,true);
  const g=fake({title:'Old'}),other=ok(createMapResponsive(g.map,{rules:[rule('all',{}, {title:'Same'})]}));ok(g.map.update({}, {title:'Same'}));other.destroy();assert.equal(g.options.title,'Same');
});

test('invalid rules, callbacks, resources and unsafe options fail before installing or modifying an owner',()=>{
  const f=fake();for(const rules of [[rule('x',{}, {width:10})],[rule('x',{}, {camera:{zoom:2}})],[rule('x',{}, {data:[]})],[rule('x',{}, {labels:{formatter:()=>''}})],[rule('x',{}, {tooltip:{formatter:()=>''}})],[rule('x',{minWidth:5,maxWidth:1},{showLabels:false})],[rule('x',{maxWidth:NaN},{})],[rule('x',{callback:()=>true},{})],[rule('x',{},{}),rule('x',{}, {})],Array.from({length:65},(_,i)=>rule('x'+i,{},{}))])assert.equal(createMapResponsive(f.map,{rules}).status,'invalid');
  const cycle={};cycle.next=cycle;assert.equal(createMapResponsive(f.map,{rules:[rule('x',{}, {appearance:cycle})]}).status,'invalid');
  const access={};Object.defineProperty(access,'showLabels',{enumerable:true,get(){throw Error('Must not read');}});assert.equal(createMapResponsive(f.map,{rules:[rule('x',{},access)]}).status,'invalid');
  assert.equal(f.history.length,0);assert.equal(f.destroyListeners,0);
  const owner=ok(createMapResponsive(f.map,{rules:[]}));assert.equal(createMapResponsive(f.map,{rules:[]}).diagnostic.code,'MAP_RESPONSIVE_OWNED');owner.destroy();
  assert.equal(createMapResponsive(f.map,{rules:[],maxUpdates:0}).status,'invalid');assert.equal(createMapResponsive(f.map,{rules:[],maxUpdates:65}).status,'invalid');assert.equal(createMapResponsive(f.map,{rules:[],onState:3}).status,'invalid');
});

test('invalid rule replacement leaves prior rules and active leases intact',()=>{
  const f=fake({showLabels:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('original',{}, {showLabels:false})]}));assert.equal(owner.updateRules([rule('bad',{}, {height:12})]).status,'invalid');assert.deepEqual(owner.getState().activeRuleIds,['original']);assert.equal(f.options.showLabels,false);owner.destroy();assert.equal(f.options.showLabels,true);
});

test('controller rejection is atomic, preserves prior rules and permits explicit recovery',()=>{
  const errors=[],f=fake({showLabels:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('old',{}, {showLabels:false})],onError:error=>errors.push(error)}));
  f.setBehavior((phase,patch)=>phase==='before'&&Object.hasOwn(patch,'showControls')?{status:'invalid',diagnostic:{code:'CUSTOM',message:'Rejected controls',path:'showControls'}}:undefined);
  assert.equal(owner.updateRules([rule('new',{}, {showControls:false})]).diagnostic.code,'RESPONSIVE_UPDATE_REJECTED');assert.deepEqual(owner.getState().activeRuleIds,['old']);assert.equal(f.options.showLabels,false);assert.equal(f.options.showControls,undefined);assert.equal(errors.length,1);f.setBehavior();ok(owner.refresh());owner.destroy();assert.equal(f.options.showLabels,true);
});

test('a controller throw after committing rolls back only owned fields and keeps external changes',()=>{
  const f=fake({showLabels:true,showControls:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('old',{}, {showLabels:false})]}));let thrown=false;
  f.setBehavior((phase,patch)=>{if(phase==='after'&&!thrown&&patch.showControls===false){thrown=true;f.silent({title:'External'});throw Error('After commit');}});
  assert.equal(owner.updateRules([rule('new',{}, {showControls:false})]).diagnostic.code,'RESPONSIVE_UPDATE_FAILED');assert.equal(f.options.showControls,true);assert.equal(f.options.showLabels,false);assert.equal(f.options.title,'External');owner.destroy();assert.equal(f.options.showLabels,true);
});

test('reentrant observers reconcile the latest enabled value and isolate observer exceptions',()=>{
  const errors=[],states=[],f=fake({showLabels:true});let owner,toggle=false;
  owner=ok(createMapResponsive(f.map,{enabled:false,rules:[rule('all',{}, {showLabels:false})],onState:state=>{states.push(state);if(owner&&toggle&&state.enabled){toggle=false;ok(owner.setEnabled(false));}},onError:error=>errors.push(error)}));toggle=true;ok(owner.setEnabled(true));assert.equal(owner.getState().enabled,false);assert.equal(f.options.showLabels,true);owner.destroy();
  const g=fake(),other=ok(createMapResponsive(g.map,{rules:[],onState(){throw Error('State observer');},onError(){throw Error('Error observer');}}));assert.equal(other.getState().diagnostic.code,'RESPONSIVE_ERROR_OBSERVER_FAILED');assert.equal(other.getState().status,'ready');other.destroy();assert(states.every(Object.isFrozen));assert.equal(errors.length,0);
});

test('queued event feedback reaches the owner write budget without timers or infinite error recovery',()=>{
  const f=fake({showLabels:true}),errors=[];let conflict=false,owner;
  f.map.subscribe(event=>{if(conflict&&event.type==='render'&&f.options.showLabels===false)f.map.updateOptions({showLabels:true});},{types:['render']});
  owner=ok(createMapResponsive(f.map,{enabled:false,maxUpdates:4,rules:[rule('all',{}, {showLabels:false})],onError:error=>{errors.push(error);assert.equal(owner.refresh().diagnostic.code,'RESPONSIVE_CALLBACK_REENTRANCY');}}));conflict=true;const result=owner.setEnabled(true);assert.equal(result.status,'invalid');assert.equal(errors.at(-1).code,'RESPONSIVE_UPDATE_BUDGET');assert(f.history.length<=10);conflict=false;owner.destroy();
});

test('destroy always releases owner guard and subscriptions even when restoration fails',()=>{
  const errors=[],f=fake({showLabels:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('all',{}, {showLabels:false})],onError:error=>errors.push(error)}));
  f.setBehavior(phase=>{if(phase==='before')throw Error('Restore failed');});owner.destroy();assert.equal(f.destroyListeners,0);assert.equal(owner.getState().destroyed,true);assert.equal(errors.at(-1).code,'RESPONSIVE_RESTORE_FAILED');f.setBehavior();const next=ok(createMapResponsive(f.map,{rules:[]}));next.destroy();
});

test('map destruction releases owner without applying any restoration to a dead controller',()=>{
  const f=fake(),owner=ok(createMapResponsive(f.map,{rules:[rule('all',{}, {showLabels:false})]})),count=f.history.length;f.map.destroy();assert.equal(owner.getState().destroyed,true);assert.equal(f.history.length,count);assert.equal(createMapResponsive(f.map,{rules:[]}).diagnostic.code,'MAP_DESTROYED');owner.destroy();
});

test('real map responds to actual dimensions, reuses source geometry and restores appearance through linkedom',()=>{
  const {document}=parseHTML('<html><body><div id="map"></div></body></html>'),source={title:'Fixture',url:'local:',license:'Test',version:'1',attribution:'Authored fixture'};
  const data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'region',properties:{name:'Original'},geometry:{type:'Polygon',coordinates:[[[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]]}}]},{source}));
  const map=ok(createMap(document.getElementById('map'),data,{width:800,height:500,theme:'light',showControls:true,showLabels:true})),original=JSON.stringify(data),initial=map.getFrame();
  const owner=ok(createMapResponsive(map,{rules:[rule('mobile',{maxWidth:500},{theme:'dark',showControls:false,labels:{enabled:false},colorLegend:false})]}));
  assert.deepEqual(owner.getState().activeRuleIds,[]);ok(map.updateOptions({width:375,height:600}));assert.deepEqual(owner.getState().activeRuleIds,['mobile']);assert.equal(map.captureState().options.theme,'dark');assert.equal(map.captureState().options.showControls,false);assert.equal(map.getFrame().width,375);assert.strictEqual(map.getData(),data);assert.equal(JSON.stringify(data),original);
  const layout=map.getFrame().layout;ok(owner.refresh());assert.strictEqual(map.getFrame().layout,layout);ok(map.updateOptions({theme:'high-contrast'}));assert.equal(map.captureState().options.theme,'dark');ok(map.updateOptions({width:900}));assert.equal(map.captureState().options.theme,'high-contrast');assert.equal(map.captureState().options.showControls,true);assert.equal(map.captureState().options.labels,undefined);assert.strictEqual(map.getData(),data);assert.deepEqual(map.getFrame().baseFeatures.map(f=>f.id),initial.baseFeatures.map(f=>f.id));owner.destroy();map.destroy();
});

test('destroying the owner from a controller callback restores in-flight fields without orphaning new options',()=>{
  for(const phase of ['before','after']){
    const f=fake({showLabels:true,showControls:true}),owner=ok(createMapResponsive(f.map,{rules:[rule('old',{}, {showLabels:false})]}));let once=false;
    f.setBehavior((current,patch)=>{if(current===phase&&!once&&patch.showControls===false){once=true;owner.destroy();}});
    ok(owner.updateRules([rule('new',{}, {showLabels:false,showControls:false})]));
    assert.equal(owner.getState().destroyed,true);assert.equal(f.options.showLabels,true);assert.equal(f.options.showControls,true);assert.equal(f.destroyListeners,0);
    f.setBehavior();const replacement=ok(createMapResponsive(f.map,{rules:[]}));replacement.destroy();
  }
});

test('source replacement from an update callback drops in-flight leases before considering new-source options',()=>{
  const f=fake({width:400,title:'Old',showLabels:true});let replaced=false;
  f.setBehavior((phase,patch)=>{if(phase==='after'&&!replaced&&patch.showLabels===false){replaced=true;ok(f.map.update({}, {width:900,title:'New',showLabels:true}));}});
  const owner=ok(createMapResponsive(f.map,{rules:[rule('compact',{maxWidth:500},{showLabels:false,title:'Compact'})]}));
  assert.deepEqual(owner.getState().activeRuleIds,[]);assert.deepEqual(owner.getState().ownedKeys,[]);assert.equal(f.options.title,'New');assert.equal(f.options.showLabels,true);owner.destroy();assert.equal(f.options.title,'New');
});

test('failed construction releases its owner guard and destruction subscription',()=>{
  const f=fake({showLabels:true});f.setBehavior(phase=>phase==='before'?{status:'invalid',diagnostic:{code:'REJECT',message:'No apply',path:'options'}}:undefined);
  assert.equal(createMapResponsive(f.map,{rules:[rule('all',{}, {showLabels:false})]}).diagnostic.code,'RESPONSIVE_UPDATE_REJECTED');assert.equal(f.destroyListeners,0);assert.equal(f.options.showLabels,true);f.setBehavior();const owner=ok(createMapResponsive(f.map,{rules:[]}));owner.destroy();
});

test('a throw after destruction during planning cannot reinstall an orphaned responsive value',()=>{
  const f=fake({showControls:true}),owner=ok(createMapResponsive(f.map,{rules:[]}));let destroying=false;
  f.setBehavior((phase,patch)=>{if(patch.showControls===false){if(phase==='before'){destroying=true;owner.destroy();}else if(destroying)throw Error('Commit after destruction');}});
  assert.equal(owner.updateRules([rule('all',{}, {showControls:false})]).status,'invalid');assert.equal(f.options.showControls,true);assert.equal(owner.getState().destroyed,true);
});

test('sparse rule arrays and accessor entries are rejected without evaluating application code',()=>{
  const f=fake(),rows=new Array(1);assert.equal(createMapResponsive(f.map,{rules:rows}).status,'invalid');let calls=0;
  Object.defineProperty(rows,'0',{enumerable:true,get(){calls++;throw Error('Must not evaluate');}});
  assert.equal(createMapResponsive(f.map,{rules:rows}).status,'invalid');assert.equal(calls,0);assert.equal(f.history.length,0);
});
