import {queryMapItems,pixelToSourceCoordinate} from '@neural-maps/core';
import {queryInteractionItems} from './interaction.js';
import type {MapInteractionOptions} from './interaction.js';
import type {MapFrame,MapQueryItem,MapQueryOptions,MapQueryResult,MapResult,Position,SourceMetadata,XY} from '@neural-maps/core';

export interface MapSharedTooltipContext extends Omit<MapQueryResult,'coordinateSpace'> {
 readonly primary:MapQueryItem|undefined;
 readonly pixel:Readonly<XY>;
 readonly source:SourceMetadata;
 readonly coordinateSpace:'geographic'|'planar'|'grid'|undefined;
 /** Pointer inverse in geographic/planar space; the primary cell's original grid XY for a tile. */
 readonly sourceCoordinate:Position|undefined;
 /** Longitude/latitude only. Tile-grid and planar coordinates never populate this field. */
 readonly coordinate:Position|undefined;
 readonly limit:number;
}
/** A bounded topmost-view query. Items retain their original values, availability and source identities. */
export function querySharedTooltip(frame:MapFrame,x:number,y:number,options:MapQueryOptions={}):MapResult<MapSharedTooltipContext>{
 const queried=queryMapItems(frame,x,y,options);if(queried.status==='invalid')return queried;
 return sharedContext(frame,x,y,options,queried.value);
}
function sharedContext(frame:MapFrame,x:number,y:number,options:MapQueryOptions,result:MapQueryResult):MapResult<MapSharedTooltipContext>{
 const items=result.items.some(item=>item.aggregate&&item.sourceValue!==undefined)?Object.freeze(result.items.map(item=>item.aggregate?Object.freeze({...item,sourceValue:undefined}):item)):result.items;
 const primary=items[0],space=primary?.coordinateSpace??result.coordinateSpace;
 const coordinate=space==='grid'?primary?.sourceCoordinate:result.viewId?pixelToSourceCoordinate(frame,x,y,result.viewId):undefined;
 const sourceCoordinate=coordinate?Object.freeze([...coordinate]) as Position:undefined;
 return Object.freeze({status:'ok',value:Object.freeze({...result,items,primary,pixel:Object.freeze({x,y}),source:frame.source,coordinateSpace:space,sourceCoordinate,coordinate:space==='geographic'?sourceCoordinate:undefined,limit:options.maxItems??16})});
}

/** One entry per tooltip owner; no frame/global point-list materialization or unbounded position cache. */
export function sharedTooltipQuery(){
 let previous:Readonly<{frame:MapFrame;x:number;y:number;options:MapQueryOptions;interaction:MapInteractionOptions|undefined;result:MapResult<MapSharedTooltipContext>}>|undefined;
 return {clear(){previous=undefined;},query(frame:MapFrame,x:number,y:number,options:MapQueryOptions,interaction?:MapInteractionOptions){if(previous?.frame===frame&&previous.x===x&&previous.y===y&&previous.options===options&&previous.interaction===interaction)return previous.result;const query=interaction===undefined?undefined:queryInteractionItems(frame,x,y,options,interaction,'tooltip'),result=query===undefined?querySharedTooltip(frame,x,y,options):query.status==='invalid'?query:sharedContext(frame,x,y,options,query.value);previous={frame,x,y,options,interaction,result};return result;}};
}
