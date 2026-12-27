import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,createMapAccessibility,prepareMap,preparePointLayer} from '../dist/index.js';

const source={title:'Fixture',url:'local:',license:'Test',version:'1',attribution:'Test fixture'};
const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};

test('the explorer announces and formats included layers and keeps hidden layers out of navigation',()=>{
  const {document}=parseHTML('<main id="map"></main>');
  const geometry=ok(prepareMap({type:'Feature',id:'base',geometry:{
    type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]],
  }},{source}));
  const points=id=>ok(preparePointLayer([{id:'station',name:'North',coordinate:[1,1],value:0}],{id}));
  const host=document.getElementById('map');
  const map=ok(createMap(host,geometry,{pointLayers:[points('stations'),points('auxiliary')]}));
  const owner=ok(createMapAccessibility(map,{
    keyboard:{order:['points']},
    layers:{stations:{description:'Weather readings.',itemFormat:'{layerDescription} {name} {value}'},auxiliary:false},
  }));
  try{
    assert.equal(owner.getState().itemCount,1);
    assert.match(host.querySelector('[id$="-summary"]').textContent,/Weather readings/);
    assert.match(host.querySelector('[data-map-a11y-item]').textContent,/Weather readings\. North 0/);
    assert.equal(owner.focusItem({kind:'point',layerId:'auxiliary',id:'station'}).status,'invalid');
    ok(map.setLayerVisibility('stations',false));
    assert.equal(owner.getState().itemCount,0);
    ok(map.setLayerVisibility('stations',true));
    assert.equal(owner.getState().itemCount,1);
  }finally{
    map.destroy();
  }
});
