import {patchPointLayer,rebindFlowLayer} from '@neural-maps/core';
import type {
  MapDatum,MapFrame,MapResult,PointPatch,PreparedAreaLayer,PreparedPointLayer,
  PreparedRasterLayer,PreparedRouteLayer,PreparedTileLayer,
} from '@neural-maps/core';
import type {MapController,MapOptions} from './types.js';

interface LayerTypes {
  area:PreparedAreaLayer;
  point:PreparedPointLayer;
  raster:PreparedRasterLayer;
  route:PreparedRouteLayer;
  tile:PreparedTileLayer;
}
export type MapLayerKind=keyof LayerTypes;
type SetLayer={ [K in MapLayerKind]:Readonly<{action:'set';kind:K;layer:LayerTypes[K]}> }[MapLayerKind];
export type MapLayerChange=SetLayer
  | Readonly<{action:'remove';id:string}>
  | Readonly<{action:'visibility';id:string;visible:boolean}>
  | Readonly<{action:'patchPoints';id:string;changes:readonly PointPatch[]}>;

export interface MapLayerUpdateOptions {readonly data?:readonly MapDatum[];}

const kinds=['area','point','raster','route','tile'] as const;
const properties={area:'areaLayers',point:'pointLayers',raster:'rasterLayers',route:'routeLayers',tile:'tileLayers'} as const;
const invalid=(message:string,path='changes'):MapResult<never>=>({
  status:'invalid',diagnostic:{code:'INVALID_LAYER_UPDATE',message,path},
});
type State={ [K in MapLayerKind]:Map<string,LayerTypes[K]> };

function record(value:unknown):Record<string,unknown>|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const prototype=Object.getPrototypeOf(value);
  if(prototype!==null&&prototype!==Object.prototype)return;
  const output:Record<string,unknown>=Object.create(null);
  for(const name of Object.keys(value)){
    const property=Object.getOwnPropertyDescriptor(value,name)!;
    if(!('value' in property))return;
    output[name]=property.value;
  }
  return output;
}
function id(value:unknown):value is string{
  return typeof value==='string'&&value.trim().length>0&&value.length<=2048;
}
function set(state:State,change:SetLayer,identity:string){
  switch(change.kind){
    case 'area':state.area.set(identity,change.layer);return;
    case 'point':state.point.set(identity,change.layer);return;
    case 'raster':state.raster.set(identity,change.layer);return;
    case 'route':state.route.set(identity,change.layer);return;
    case 'tile':state.tile.set(identity,change.layer);return;
  }
}

/** Apply a batch by original layer ID through one accepted map transaction. */
export function updateMapLayers(map:MapController,changes:readonly MapLayerChange[],measurements:MapLayerUpdateOptions={}):MapResult<MapFrame>{
  if(map.isDestroyed())return invalid('Map was destroyed.');
  if(!Array.isArray(changes)||changes.length>4096)return invalid('Expected up to 4096 layer changes.');
  const settings=record(measurements);
  if(!settings||Object.keys(settings).some(key=>key!=='data')||settings.data!==undefined&&!Array.isArray(settings.data))
    return invalid('Expected an optional array of measurements.','measurements');
  if(!changes.length)return settings.data===undefined?{status:'ok',value:map.getFrame()}:map.updateOptions({data:measurements.data});
  const previous=map.captureState().options;
  const layerMap=<K extends MapLayerKind>(layers:readonly LayerTypes[K][]|undefined)=>new Map(
    layers?.map(layer=>[layer.id,layer]),
  );
  const state:State={
    area:layerMap<'area'>(previous.areaLayers),
    point:layerMap<'point'>(previous.pointLayers),
    raster:layerMap<'raster'>(previous.rasterLayers),
    route:layerMap<'route'>(previous.routeLayers),
    tile:layerMap<'tile'>(previous.tileLayers),
  };
  const ownership=new Map<string,MapLayerKind>();
  for(const kind of kinds)for(const identity of state[kind].keys())ownership.set(identity,kind);
  const hidden=new Set(previous.hiddenLayers??[]);
  const dirty=new Set<MapLayerKind>();
  const removed=new Set<string>();
  const newRoutes=new Set<string>();
  for(let row=0;row<changes.length;row++){
    const path='changes['+row+']';
    const descriptor=Object.getOwnPropertyDescriptor(changes,String(row));
    const op=descriptor&&'value' in descriptor?record(descriptor.value):undefined;
    if(!op)return invalid('Expected a plain layer change without accessors.',path);
    if(op.action==='set'){
      const kind=op.kind as MapLayerKind;
      const layer=op.layer;
      const descriptor=layer&&typeof layer==='object'?Object.getOwnPropertyDescriptor(layer,'id'):undefined;
      const identity=descriptor&&'value'in descriptor?descriptor.value:undefined;
      if(!kinds.includes(kind)||!id(identity))return invalid('Expected a prepared layer and its family.',path);
      const priorKind=ownership.get(identity);
      if(priorKind!==undefined&&priorKind!==kind)return invalid('A layer ID already belongs to a different family.',path);
      if(state[kind].get(identity)===layer)continue;
      set(state,op as unknown as SetLayer,identity);
      ownership.set(identity,kind);
      dirty.add(kind);
      if(kind==='route')newRoutes.add(identity);
      continue;
    }
    if(!id(op.id))return invalid('Expected an original layer ID.',path);
    const kind=ownership.get(op.id);
    if(!kind)return invalid('The layer ID is not present in the current batch.',path);
    switch(op.action){
      case 'remove':
        state[kind].delete(op.id);
        ownership.delete(op.id);
        hidden.delete(op.id);
        removed.add(op.id);
        dirty.add(kind);
        break;
      case 'visibility':
        if(typeof op.visible!=='boolean')return invalid('Expected a boolean visibility.',path);
        if(op.visible)hidden.delete(op.id);
        else hidden.add(op.id);
        break;
      case 'patchPoints': {
        if(kind!=='point'||!Array.isArray(op.changes))return invalid('Expected point patches for a point layer.',path);
        const before=state.point.get(op.id)!;
        const result=patchPointLayer(before,op.changes);
        if(result.status==='invalid')return result;
        if(result.value!==before){
          state.point.set(op.id,result.value);
          dirty.add('point');
        }
        break;
      }
      default:return invalid('Unknown layer change action.',path);
    }
  }
  if(dirty.has('point')||newRoutes.size){
    const sources=[...state.point.values()];
    for(const [identity,route] of state.route){
      if(!dirty.has('point')&&!newRoutes.has(identity))continue;
      const links=Object.getOwnPropertyDescriptor(route,'flowData');
      if(!links||!('value'in links)||!links.value)continue;
      const result=rebindFlowLayer(route,sources);
      if(result.status==='invalid')return result;
      if(result.value!==route){
        state.route.set(identity,result.value);
        dirty.add('route');
      }
    }
  }
  const options:Record<string,unknown>={};
  if(settings.data!==undefined)options.data=settings.data;
  for(const kind of dirty)options[properties[kind]]=[...state[kind].values()];
  const priorHidden=previous.hiddenLayers??[];
  if(hidden.size!==priorHidden.length||priorHidden.some(identity=>!hidden.has(identity)))options.hiddenLayers=[...hidden];
  // A removed identity can be used again in the same batch. Its new source gets fresh view overrides.
  if(removed.size){
    if(previous.layerOrder)options.layerOrder=previous.layerOrder.filter(entry=>
      !('layerId' in entry.target)||!removed.has(entry.target.layerId));
    if(previous.hiddenColorClasses?.layers)options.hiddenColorClasses={
      ...previous.hiddenColorClasses,
      layers:Object.fromEntries(Object.entries(previous.hiddenColorClasses.layers).filter(([identity])=>!removed.has(identity))),
    };
    if(previous.colorAxes)options.colorAxes=previous.colorAxes
      .map(axis=>({...axis,layers:axis.layers.filter(id=>ownership.has(id))}))
      .filter(axis=>axis.regions||axis.layers.length>0);
  }
  return Object.keys(options).length?map.updateOptions(options as MapOptions):{status:'ok',value:map.getFrame()};
}
