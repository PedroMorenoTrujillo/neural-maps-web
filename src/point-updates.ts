import type {MapFrame,MapResult,PreparedPointLayer} from '@neural-maps/core';
import {updateMapLayers} from './layer-updates.js';
import type {MapController} from './types.js';

/** Replace one original source layer and its ID-bound flows in one transactional map update. */
export function updatePointLayer(map:MapController,layer:PreparedPointLayer,options:Readonly<{rebindFlows?:boolean}>={}):MapResult<MapFrame>{
  const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_POINT_UPDATE',message,path:'pointLayers'}});
  if(map.isDestroyed())return invalid('Map was destroyed.');
  if(!layer||typeof layer.id!=='string')return invalid('Expected a prepared point layer.');
  if(options.rebindFlows!==undefined&&typeof options.rebindFlows!=='boolean')return invalid('rebindFlows must be boolean.');
  const previous=map.captureState().options.pointLayers;
  if(!previous?.some(source=>source.id===layer.id))return invalid('Point layer does not exist.');
  if(options.rebindFlows!==false)return updateMapLayers(map,[{action:'set',kind:'point',layer}]);
  return map.updateOptions({pointLayers:previous.map(source=>source.id===layer.id?layer:source)});
}
