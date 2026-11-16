import {rebindFlowLayer} from '@neural-maps/core';
import type {MapFrame,MapResult,PreparedPointLayer,PreparedRouteLayer} from '@neural-maps/core';
import type {MapController} from './types.js';
/** Replace one original source layer and its ID-bound flows in one transactional map update. */
export function updatePointLayer(map:MapController,layer:PreparedPointLayer,options:Readonly<{rebindFlows?:boolean}>={}):MapResult<MapFrame>{
  const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_POINT_UPDATE',message,path:'pointLayers'}});
  if(map.isDestroyed())return invalid('Map was destroyed.');if(!layer||typeof layer.id!=='string')return invalid('Expected a prepared point layer.');if(options.rebindFlows!==undefined&&typeof options.rebindFlows!=='boolean')return invalid('rebindFlows must be boolean.');
  const previous=map.captureState().options;if(!previous.pointLayers?.some(source=>source.id===layer.id))return invalid('Point layer does not exist.');
  const pointLayers=previous.pointLayers.map(source=>source.id===layer.id?layer:source),routeLayers:PreparedRouteLayer[]=[];
  for(const route of previous.routeLayers??[]){if(options.rebindFlows!==false&&route.flowData){const next=rebindFlowLayer(route,pointLayers);if(next.status==='invalid')return next;routeLayers.push(next.value);}else routeLayers.push(route);}
  return map.updateOptions({pointLayers,routeLayers});
}
