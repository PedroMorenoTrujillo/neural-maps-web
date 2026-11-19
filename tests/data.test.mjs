import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {parseHTML} from 'linkedom';
import {prepareMap,createMap,readHtmlTable,readMapHtmlTable,loadMapData,createDataLoader,createMapCatalog,createMapCatalogLoader,transformMapTable} from '../dist/index.js';
const source={title:'Test',url:'local:',license:'Test',version:'1',attribution:'Test'},unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},prepare=id=>unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:id},geometry:null}]},{source})),data=prepare('a');
function setup(){const {document}=parseHTML('<html><body><div id="map"></div></body></html>');return unwrap(createMap(document.getElementById('map'),data));}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('HTML cell text retains keys and values without evaluating markup; merged and nested tables reject',()=>{
 const {document}=parseHTML('<table id="data"><thead><tr><th>id</th><th>value</th></tr></thead><tbody><tr><td><b>01</b></td><td>0</td></tr><tr><td>&lt;literal&gt;</td><td></td></tr></tbody></table>'),table=document.getElementById('data'),parsed=unwrap(readHtmlTable(table));assert.deepEqual(parsed,{columns:['id','value'],rows:[['01','0'],['<literal>','']]});assert(Object.isFrozen(parsed.rows[0]));assert.equal(table.querySelectorAll('b').length,1);table.querySelector('b').parentNode.setAttribute('colspan','2');assert.equal(readHtmlTable(table).diagnostic.code,'MERGED_HTML_CELLS');table.innerHTML='<tr><td><table></table></td></tr>';assert.equal(readHtmlTable(table).diagnostic.code,'NESTED_HTML_TABLE');
});
test('latest measurement refresh wins, aborts stale loads and preserves source geography',async()=>{
 const map=setup(),requests=[],loader=unwrap(createDataLoader(map,{autoStart:false,load(context){const request={context,...deferred()};requests.push(request);return request.promise;}})),a=loader.refresh(),b=loader.refresh();assert(requests[0].context.signal.aborted);requests[0].resolve([{featureId:'a',value:10}]);requests[1].resolve([{featureId:'a',value:0}]);assert.equal((await a).diagnostic.code,'DATA_LOAD_CANCELLED');assert.equal((await b).status,'ok');assert.equal(map.getFrame().baseFeatures[0].value,0);assert.equal(map.getData(),data);assert.equal(loader.getState().loading,false);map.destroy();assert(loader.getState().destroyed);
});
test('load/validation errors and source replacement retain the current map',async()=>{
 const errors=[],map=setup(),before=map.getFrame(),loader=unwrap(createDataLoader(map,{autoStart:false,load:async()=>[{featureId:'a',value:Infinity}],onError:d=>errors.push(d)}));assert.equal((await loader.refresh()).status,'invalid');assert.equal(map.getFrame(),before);assert.equal(errors.length,1);loader.destroy();const nullLoader=unwrap(createDataLoader(map,{autoStart:false,load:async()=>null}));assert.equal((await nullLoader.refresh()).diagnostic.code,'INVALID_MEASUREMENTS');assert.equal(map.getFrame(),before);nullLoader.destroy();
 const pending=deferred(),next=unwrap(createDataLoader(map,{autoStart:false,load:()=>pending.promise})),request=next.refresh(),other=prepare('b');unwrap(map.update(other,{}));const replaced=map.getFrame();pending.resolve([{featureId:'a',value:99}]);assert.equal((await request).diagnostic.code,'DATA_SOURCE_CHANGED');assert.equal(map.getFrame(),replaced);map.destroy();
});
test('stop before automatic startup prevents any load; stop/destroy abort pending requests',async()=>{
 const map=setup();let calls=0;const first=unwrap(createDataLoader(map,{load:async()=>{calls++;return [];}}));first.stop();await Promise.resolve();assert.equal(calls,0);first.start();await Promise.resolve();assert.equal(calls,1);first.destroy();
 let signal;const pending=deferred(),second=unwrap(createDataLoader(map,{autoStart:false,load:context=>{signal=context.signal;return pending.promise;}})),request=second.refresh();map.destroy();assert(signal.aborted);pending.resolve([]);assert.equal((await request).diagnostic.code,'DATA_LOAD_CANCELLED');assert(second.getState().destroyed);
});
test('polling schedules only after settlement and stopping clears the next request',async()=>{
 const map=setup(),pending=deferred(),settled=deferred();let calls=0;const loader=unwrap(createDataLoader(map,{autoStart:false,intervalMs:250,load:()=>{calls++;if(calls===1)return pending.promise;settled.resolve();return Promise.resolve([{featureId:'a',value:calls}]);}}));loader.start();await new Promise(resolve=>setTimeout(resolve,280));assert.equal(calls,1);pending.resolve([{featureId:'a',value:1}]);await Promise.race([settled.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Polling did not resume.')),1000))]);loader.stop();const count=calls;await new Promise(resolve=>setTimeout(resolve,280));assert.equal(calls,count);map.destroy();
});

test('HTML import applies explicit column and decimal mapping while retaining literal rows',()=>{
  const geometry=unwrap(prepareMap({
    type:'FeatureCollection',
    features:['01','02','03','04'].map((id,index)=>({type:'Feature',id,properties:{code:'source-'+index},geometry:null})),
  },{source}));
  const {document}=parseHTML(`<table>
    <thead><tr><th>key</th><th>reading</th><th>note</th></tr></thead>
    <tbody><tr><td>source-0</td><td>0</td><td>&lt;text&gt;</td></tr>
    <tr><td>source-1</td><td></td><td></td></tr>
    <tr><td>source-2</td><td>5,5</td><td></td></tr>
    <tr><td>foreign</td><td>3</td><td></td></tr></tbody>
  </table>`);
  const table=document.querySelector('table');
  const result=unwrap(readMapHtmlTable(geometry,table,{
    idColumn:'key',valueColumn:1,mapKey:'code',decimalPoint:',',
  }));
  assert.deepEqual(result.data,[{featureId:'01',value:0},{featureId:'02',value:null},{featureId:'03',value:5.5}]);
  assert.deepEqual(result.unmatchedKeys,['foreign']);
  assert.equal(result.table.rows[0][2],'<text>');
  assert.equal(result.table.rows.length,4);
  table.querySelector('tbody td:nth-child(2)').textContent='=2+2';
  assert.equal(readMapHtmlTable(geometry,table,{idColumn:0,valueColumn:1,mapKey:'code'}).diagnostic.code,'INVALID_CSV_NUMBER');
});

test('pinned JSON data joins keyed arrays, objects and transformed DataTable columns',async()=>{
  const geojson={
    type:'FeatureCollection',
    features:['a','b','c'].map((id,index)=>({
      type:'Feature',id,properties:{code:'code-'+index},
      geometry:{type:'Point',coordinates:[index,0]},
    })),
  };
  const bytes=new TextEncoder().encode(JSON.stringify(geojson));
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const entry={id:'measurements',title:'Original measurements',source:{...source,url:'maps/measurements.geo.json'},urls:['maps/measurements.geo.json'],
    format:'geojson',sha256:digest(bytes),bytes:bytes.length,
    count:{features:3,positions:3},resolution:'original',coordinateSpace:'geographic',bounds:[0,-1,2,1],
  };
  const catalog=unwrap(createMapCatalog([entry]));
  let requests=0;
  const loader=unwrap(createMapCatalogLoader(catalog,{
    digest:async bytes=>digest(bytes),fetch:async()=>{requests++;return new Response(bytes);},
  }));
  const values=[0,null,undefined];
  const keys=['code-0','code-1','code-2'];
  const table=unwrap(transformMapTable({
    columns:['source','code-0','code-1','code-2','unknown'],
    rows:[['measurement',0,null,undefined,8],['caption','zero','empty','missing','foreign']],
  },{transpose:true})).table;
  const options={table:{idKey:'source',valueKey:'measurement',nameKey:'caption',mapKey:'code'}};
  const data=unwrap(await loadMapData(loader,'measurements',table,options));
  const original=data.map;
  const keyedRows=keys.map((key,index)=>[key,values[index]]);
  const tuples=unwrap(await loadMapData(loader,'measurements',keyedRows,{table:{mapKey:'code'}}));
  const objects=unwrap(await loadMapData(loader,'measurements',keys.map((id,index)=>({id,value:values[index]})),{table:{mapKey:'code'}}));
  const positional=unwrap(await loadMapData(loader,'measurements',values));
  assert.equal(requests,1);
  assert.equal(data.map,original);
  assert.equal(tuples.map,original);
  assert.deepEqual(data.data,[{featureId:'a',value:0},{featureId:'b',value:null}]);
  assert.deepEqual(tuples.data,data.data);
  assert.deepEqual(objects.data,data.data);
  assert.deepEqual(positional.data,data.data);
  assert.deepEqual(data.unmatchedKeys,['unknown']);
  assert.deepEqual(data.table.rows.map(row=>row.availability),['value','null','absent','value']);
  assert.deepEqual(data.matches.map(match=>match.featureId),['a','b','c',undefined]);
  const map=setup();
  const before=map.getFrame();
  const bad=await loadMapData(loader,'measurements',[[1,NaN]]);
  assert.equal(bad.status,'invalid');
  assert.equal(map.getFrame(),before);
  unwrap(map.update(data.map,{data:data.data}));
  assert.deepEqual(map.getFrame().baseFeatures.map(feature=>[feature.id,feature.availability]),[['a','value'],['b','null'],['c','absent']]);
  assert.equal(original.features[2].properties.code,'code-2');
  map.destroy();
  const cached=loadMapData(loader,'measurements',values);
  loader.cancel();
  assert.equal((await cached).diagnostic.code,'CATALOG_LOAD_CANCELLED');
  loader.destroy();
});

test('measurement loader isolates observer errors and does not start work after observer cancellation',async()=>{
  const map=setup();
  let loads=0;
  const loader=unwrap(createDataLoader(map,{
    autoStart:false,
    load:async()=>{loads++;return [{featureId:'a',value:1}];},
    onState(state){if(state.loading)loader.stop();throw Error('ui callback');},
  }));
  const result=await loader.refresh();
  assert.equal(result.diagnostic.code,'DATA_LOAD_CANCELLED');
  assert.equal(loads,0);
  assert.equal(loader.getState().loading,false);
  loader.destroy();
  const failure=unwrap(createDataLoader(map,{
    autoStart:false,
    async load(){throw Error('unavailable');},
    onError(){throw Error('ui callback');},
  }));
  assert.equal((await failure.refresh()).diagnostic.code,'DATA_LOAD_ERROR');
  assert.equal(failure.getState().loading,false);
  map.destroy();
});
