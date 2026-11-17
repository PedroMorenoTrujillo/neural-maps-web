import {getPreparedRouteAvailability} from '@neural-maps/core';
import type {MapRegion,PlannedPoint,PlannedRoute,PlannedMarker,PreparedRouteLayer,TilePoint,XY} from '@neural-maps/core';
import type {MapItemContext,MapOptions} from './types.js';
export const regionItem=(feature:MapRegion,viewId='main',layerId?:string):MapItemContext=>Object.freeze({kind:layerId===undefined?'region':'area',id:feature.id,name:feature.name,value:feature.value,viewId,layerId,feature});
export const pointItem=(point:PlannedPoint,type:'point'|'bubble'='point',viewId=point.viewId??'main'):MapItemContext=>Object.freeze({kind:point.count>1?'cluster':type,id:point.id,name:point.name,value:point.value,viewId,layerId:point.layerId,point});
type RouteSourceOptions=Pick<MapOptions,'routeLayers'>;
const routeSources=new WeakMap<readonly PreparedRouteLayer[],ReadonlyMap<string,PreparedRouteLayer>>();
/** Prepared source flags are authoritative; a visual weight of 1 alone proves nothing. */
export function originalRouteAvailability(route:Pick<PlannedRoute,'id'|'layerId'>,options:RouteSourceOptions):'value'|'null'|'absent'|undefined {
  const layers=options.routeLayers;if(!layers)return;let source:PreparedRouteLayer|undefined;
  if(Object.isFrozen(layers)){let index=routeSources.get(layers);if(!index){index=new Map(layers.map(layer=>[layer.id,layer]));routeSources.set(layers,index);}source=index.get(route.layerId);}
  else source=layers.find(layer=>layer.id===route.layerId);
  return source?getPreparedRouteAvailability(source,route.id):undefined;
}
export const routeItem=(route:PlannedRoute,viewId=route.viewId??'main',options?:RouteSourceOptions):MapItemContext=>{
  const availability=options?originalRouteAvailability(route,options):undefined,value=availability==='absent'||availability==='null'?null:route.value;
  return Object.freeze({kind:'route',id:route.id,name:route.name,value,...(availability===undefined?{}:{availability}),viewId,layerId:route.layerId,route});
};
/** Preserve detailed Core-query metadata while normalizing source-aware route contexts. */
export function originalRouteContext(context:MapItemContext,options:RouteSourceOptions):MapItemContext {
  if(context.kind!=='route')return context;const availability=originalRouteAvailability(context.route,options)??context.availability;if(availability===undefined)return context;
  const value=availability==='absent'||availability==='null'?null:context.route.value;
  return context.value===value&&context.availability===availability?context:Object.freeze({...context,value,availability});
}
export const tileItem=(tile:TilePoint,viewId=tile.viewId??'main'):MapItemContext=>Object.freeze({kind:'tile',id:tile.id,name:tile.name,value:tile.value,viewId,layerId:tile.layerId,tile});
export const markerItem=(marker:PlannedMarker,viewId='main'):MapItemContext=>Object.freeze({kind:'marker',id:marker.id,name:marker.name,value:marker.value??null,viewId,marker});
export function routeAnchor(route:PlannedRoute):XY|undefined {
  if(route.curves.length){const c=route.curves[Math.floor(route.curves.length/2)]!;return {x:(c.start.x+2*c.control.x+c.end.x)/4,y:(c.start.y+2*c.control.y+c.end.y)/4};}
  let length=0;for(const line of route.lines)for(let i=1;i<line.length;i++)length+=Math.hypot(line[i]!.x-line[i-1]!.x,line[i]!.y-line[i-1]!.y);
  let remaining=length/2;for(const line of route.lines)for(let i=1;i<line.length;i++){const a=line[i-1]!,b=line[i]!,segment=Math.hypot(b.x-a.x,b.y-a.y);if(remaining<=segment&&segment>0)return {x:a.x+(b.x-a.x)*remaining/segment,y:a.y+(b.y-a.y)*remaining/segment};remaining-=segment;}return route.lines[0]?.[0];
}
