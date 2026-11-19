import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,createMapExportActions,prepareMap} from '../dist/index.js';

const ok=result=>{
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
};
function setup(t){
  const {document}=parseHTML('<html><body><div id="map"></div></body></html>');
  const data=ok(prepareMap({type:'FeatureCollection',features:[]},{
    source:{title:'Export fixture',url:'local:',version:'1',license:'Test fixture',attribution:'Test fixture'},
  }));
  const map=ok(createMap(document.getElementById('map'),data,{title:'Original <title>'}));
  t.after(()=>map.destroy());
  return map;
}

test('menu actions preserve order, labels, filenames and original SVG',async t=>{
  const map=setup(t),before=map.getFrame();
  const entries=[
    {id:'csv',kind:'csv',label:'Measurement table'},
    {id:'photo',kind:'svg',label:'Vector map <literal>',fileName:'original'},
  ];
  const owner=ok(createMapExportActions(map,{items:entries}));
  entries[1].fileName='changed';
  entries[1].label='Changed';
  assert.deepEqual(owner.items,[
    {id:'csv',kind:'csv',label:'Measurement table'},
    {id:'photo',kind:'svg',label:'Vector map <literal>'},
  ]);
  const artifact=ok(await owner.invoke('photo'));
  assert.equal(artifact.fileName,'original.svg');
  assert.equal(artifact.blob.type,'image/svg+xml;charset=utf-8');
  assert((await artifact.blob.text()).includes('<title>Original &lt;title&gt;</title>'));
  assert.equal(map.getFrame(),before);
  assert.equal(owner.isBusy(),false);
});

test('an outstanding callback blocks duplicates and cancellation settles even when the callback remains pending',async t=>{
  const map=setup(t);
  let signal,calls=0,resolve;
  const gate=new Promise(accept=>{resolve=accept;});
  const owner=ok(createMapExportActions(map,{items:[{
    id:'custom',label:'Deferred action',kind:'custom',
    async run(context){assert.equal(context.map,map);signal=context.signal;calls++;await gate;},
  }]}));
  const first=owner.invoke('custom');
  assert.equal(owner.isBusy(),true);
  assert.equal((await owner.invoke('custom')).diagnostic.code,'EXPORT_ACTION_BUSY');
  assert.equal(calls,1);
  assert.equal(signal.aborted,false);
  map.destroy();
  assert.equal(signal.aborted,true);
  assert.equal((await first).diagnostic.code,'EXPORT_ACTION_CANCELLED');
  assert.equal(owner.isBusy(),false);
  assert.equal((await owner.invoke('custom')).diagnostic.code,'EXPORT_ACTIONS_DESTROYED');
  resolve();
});

test('invalid configuration, callback rejection and observer errors remain diagnostics',async t=>{
  const map=setup(t);
  let getters=0;
  const accessor={id:'x',kind:'svg',get label(){getters++;return 'x';}};
  assert.equal(createMapExportActions(map,{items:[accessor]}).diagnostic.code,'INVALID_EXPORT_ACTION');
  assert.equal(getters,0);
  const same={id:'x',kind:'svg',label:'SVG'};
  for(const items of [[],[same,same],[{...same,fileName:'../file'}],[{...same,label:''}]]){
    assert.equal(createMapExportActions(map,{items}).status,'invalid');
  }
  const reported=[];
  const owner=ok(createMapExportActions(map,{
    items:[{id:'custom',kind:'custom',label:'Custom',run(){throw Error('Application callback failed.');}}],
    onError(diagnostic){reported.push(diagnostic.code);throw Error('Observer failed.');},
  }));
  assert.equal((await owner.invoke('other')).diagnostic.code,'UNKNOWN_EXPORT_ACTION');
  assert.equal((await owner.invoke('custom')).diagnostic.message,'Application callback failed.');
  assert.deepEqual(reported,['UNKNOWN_EXPORT_ACTION','EXPORT_ACTION_FAILED']);
  assert.equal(owner.isBusy(),false);
});
