import {getPreparedRouteAvailability,getPreparedPointAvailability,getPreparedPoint} from '@neural-maps/core';
import type {MapRegion,PlannedPoint,PlannedRoute,PlannedMarker,PreparedRouteLayer,PreparedPointLayer,TilePoint,XY} from '@neural-maps/core';
import type {MapItemContext,MapOptions} from './types.js';
type Availability='value'|'null'|'absent';
type RouteSourceOptions=Pick<MapOptions,'routeLayers'>;
type ItemSourceOptions=Pick<MapOptions,'pointLayers'|'routeLayers'>;
const routeSources=new WeakMap<readonly PreparedRouteLayer[],ReadonlyMap<string,PreparedRouteLayer>>(),pointSources=new WeakMap<readonly PreparedPointLayer[],ReadonlyMap<string,PreparedPointLayer>>();
/** Cache immutable SDK snapshots only; mutable caller-owned lists must be checked anew. */
function sourceLayer<T extends {readonly id:string}>(layers:readonly T[]|undefined,id:string,cache:WeakMap<readonly T[],ReadonlyMap<string,T>>):T|undefined {
 if(!layers)return;if(!Object.isFrozen(layers))return layers.find(layer=>layer.id===id);
 let index=cache.get(layers);if(!index){index=new Map(layers.map(layer=>[layer.id,layer]));cache.set(layers,index);}return index.get(id);
}
const state=(value:number|null|undefined):Availability=>value===undefined?'absent':value===null?'null':'value';
function measurement(value:number|null|undefined,availability:Availability|undefined,aggregate=false){return {value:availability==='absent'||availability==='null'?null:value??null,availability,sourceValue:aggregate||availability===undefined||availability==='absent'?undefined:availability==='null'?null:value,aggregate};}
export const regionItem=(feature:MapRegion,viewId='main',layerId?:string):MapItemContext=>Object.freeze({kind:layerId===undefined?'region':'area',id:feature.id,name:feature.name,...measurement(feature.value,feature.availability),viewId,layerId,feature});
export const pointItem=(point:PlannedPoint,type:'point'|'bubble'='point',viewId=point.viewId??'main',options?:ItemSourceOptions):MapItemContext=>originalItemContext(Object.freeze({kind:point.count>1?'cluster':type,id:point.id,name:point.name,value:point.value,viewId,layerId:point.layerId,point}),options??{});
/** Prepared source flags are authoritative; a visual weight of 1 alone proves nothing. */
export function originalRouteAvailability(route:Pick<PlannedRoute,'id'|'layerId'>,options:RouteSourceOptions):Availability|undefined {
 const source=sourceLayer(options.routeLayers,route.layerId,routeSources);return source?getPreparedRouteAvailability(source,route.id):undefined;
}
export const routeItem=(route:PlannedRoute,viewId=route.viewId??'main',options?:RouteSourceOptions):MapItemContext=>originalItemContext(Object.freeze({kind:'route',id:route.id,name:route.name,value:route.value,viewId,layerId:route.layerId,route}),options??{});
/** Preserve detailed query metadata, normalize every input channel, and never inspect cluster members. */
export function originalItemContext(context:MapItemContext,options:ItemSourceOptions):MapItemContext {
 let availability=context.availability,value:number|null|undefined=context.value;const aggregate=context.kind==='cluster';
 switch(context.kind){
 case 'region':case 'area':availability=context.feature.availability;value=context.feature.value;break;
 case 'point':case 'bubble':{const source=sourceLayer(options.pointLayers,context.point.layerId,pointSources);if(source){availability=getPreparedPointAvailability(source,context.id);value=getPreparedPoint(source,context.id)?.value;}break;}
 case 'cluster':availability=state(context.value);break;
 case 'route':availability=originalRouteAvailability(context.route,options)??availability;value=context.route.value;break;
 case 'tile':value=context.tile.value;availability=context.tile.availability;break;
 case 'marker':value=context.marker.value;availability=state(value);break;
 }
 const legacyValue=availability==='absent'||availability==='null'?null:value??null,sourceValue=aggregate||availability===undefined||availability==='absent'?undefined:availability==='null'?null:value;
 return Object.hasOwn(context,'availability')&&Object.hasOwn(context,'sourceValue')&&Object.hasOwn(context,'aggregate')&&context.value===legacyValue&&context.availability===availability&&context.sourceValue===sourceValue&&context.aggregate===aggregate?context:Object.freeze({...context,value:legacyValue,availability,sourceValue,aggregate});
}
/** Compatibility alias for internal consumers that previously normalized routes only. */
export const originalRouteContext=originalItemContext;
export const tileItem=(tile:TilePoint,viewId=tile.viewId??'main'):MapItemContext=>Object.freeze({kind:'tile',id:tile.id,name:tile.name,...measurement(tile.value,tile.availability),viewId,layerId:tile.layerId,tile});
export const markerItem=(marker:PlannedMarker,viewId='main'):MapItemContext=>Object.freeze({kind:'marker',id:marker.id,name:marker.name,...measurement(marker.value,state(marker.value)),viewId,marker});
export function routeAnchor(route:PlannedRoute):XY|undefined {
  if(route.curves.length){const c=route.curves[Math.floor(route.curves.length/2)]!;return {x:(c.start.x+2*c.control.x+c.end.x)/4,y:(c.start.y+2*c.control.y+c.end.y)/4};}
  let length=0;for(const line of route.lines)for(let i=1;i<line.length;i++)length+=Math.hypot(line[i]!.x-line[i-1]!.x,line[i]!.y-line[i-1]!.y);
  let remaining=length/2;for(const line of route.lines)for(let i=1;i<line.length;i++){const a=line[i-1]!,b=line[i]!,segment=Math.hypot(b.x-a.x,b.y-a.y);if(remaining<=segment&&segment>0)return {x:a.x+(b.x-a.x)*remaining/segment,y:a.y+(b.y-a.y)*remaining/segment};remaining-=segment;}return route.lines[0]?.[0];
}
