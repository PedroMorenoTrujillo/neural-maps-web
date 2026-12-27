import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,createMapLayerDataLoader,prepareMap,preparePointLayer} from '../dist/index.js';

const source={title:'Fixture',url:'local:',license:'Test',version:'1',attribution:'Test geometry'};
const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};

test('refreshes base and point observations atomically and cancels stale feeds',async()=>{
  const {document}=parseHTML('<main id="map"></main>');
  const geometry=ok(prepareMap({type:'FeatureCollection',features:[{
    type:'Feature',id:'region',properties:{name:'Region'},geometry:{
      type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]],
    },
  }]},{source}));
  const layer=ok(preparePointLayer([{id:'station',coordinate:[1,1],value:2}],{id:'stations'}));
  const map=ok(createMap(document.getElementById('map'),geometry,{pointLayers:[layer]}));
  let request=0;
  const loader=ok(createMapLayerDataLoader(map,{autoStart:false,load:()=>{
    request++;
    if(request===1)return new Promise(()=>{});
    if(request===2)return {data:[{featureId:'region',value:0}],changes:[
      {action:'patchPoints',id:'stations',changes:[{id:'station',value:null}]},
    ]};
    return {data:[{featureId:'region',value:10}],changes:[{action:'remove',id:'missing'}]};
  }}));
  try{
    const previous=loader.refresh();
    const frame=ok(await loader.refresh());
    assert.equal((await previous).diagnostic.code,'DATA_LOAD_CANCELLED');
    assert.equal(frame.baseFeatures[0].value,0);
    assert.equal(map.captureState().options.pointLayers[0].points[0].value,null);
    assert.equal((await loader.refresh()).status,'invalid');
    assert.equal(map.getFrame(),frame);
    assert.equal(map.getData(),geometry);
  }finally{
    map.destroy();
  }
});
