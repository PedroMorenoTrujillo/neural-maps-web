import type {MapFrame,MapResult,PointLayerFrame} from '@neural-maps/core';
const indexes=new WeakMap<MapFrame,ReadonlyMap<string,PointLayerFrame>>();
/** Select authentic layer frames in an explicit paint order; never manufacture a reduced MapFrame. */
export function orderedPointLayers(frame:MapFrame,ids?:readonly string[]):MapResult<readonly PointLayerFrame[]>{
  if(ids===undefined)return {status:'ok',value:frame.pointLayers};
  const invalid=():MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_POINT_LAYER_ORDER',message:'Expected at most 4096 unique IDs of point layers present in this view.',path:'orderedLayerIds'}});
  if(!Array.isArray(ids)||ids.length>4096)return invalid();
  let index=indexes.get(frame);if(!index){index=new Map(frame.pointLayers.map(layer=>[layer.id,layer]));indexes.set(frame,index);}
  const seen=new Set<string>(),layers:PointLayerFrame[]=[];
  for(let i=0;i<ids.length;i++){const descriptor=Object.getOwnPropertyDescriptor(ids,String(i)),id=descriptor&&'value'in descriptor?descriptor.value:undefined;if(typeof id!=='string'||!id||seen.has(id))return invalid();const layer=index.get(id);if(!layer)return invalid();seen.add(id);layers.push(layer);}
  return {status:'ok',value:Object.freeze(layers)};
}
