import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,getColorLegends,prepareMap,preparePointLayer} from '../dist/index.js';

const source={title:'Fixture',url:'local:',license:'Test',version:'1',attribution:'Test fixture'};
const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};

test('one axis legend controls class visibility across regions and points',()=>{
  const {document}=parseHTML('<!doctype html><html><body><main id="map"></main></body></html>');
  const base=ok(prepareMap({type:'FeatureCollection',features:[{
    type:'Feature',id:'region',properties:{name:'Example'},geometry:{
      type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]],
    },
  }]},{source}));
  const points=ok(preparePointLayer([{id:'test',coordinate:[1,1],value:0}],{id:'points'}));
  const map=ok(createMap(document.getElementById('map'),base,{
    data:[{featureId:'region',value:0}],pointLayers:[points],
    colorAxes:[{id:'index',title:'Shared index',regions:true,layers:['points'],scale:{
      classes:[{to:5,color:'#314f72'},{from:5,color:'#b44c36'}],
    }}],
    colorLegend:{axes:{index:{classToggle:'automatic'}}},
  }));
  try{
    const legends=()=>ok(getColorLegends(map.getFrame(),map.captureState().options)).panels;
    assert.equal(legends().length,1);
    const [panel]=legends();
    assert.equal(panel.title,'Shared index');
    assert.equal(panel.context.axis.id,'index');
    assert.equal(panel.classRows.length,2);
    ok(map.setColorClassVisibility(panel.id,0,false));
    assert.deepEqual(map.captureState().options.hiddenColorClasses.regions,[0]);
    assert.deepEqual(map.captureState().options.hiddenColorClasses.layers.points,[0]);
    assert.equal(map.getFrame().baseFeatures[0].path,'');
    assert.equal(map.getFrame().pointLayers[0].points.length,0);
    ok(map.setColorClassVisibility(panel.id,0,true));
    assert.equal(map.getFrame().pointLayers[0].points.length,1);
  }finally{
    map.destroy();
  }
});
