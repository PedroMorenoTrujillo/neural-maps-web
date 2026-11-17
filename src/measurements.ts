import {prepareMapData} from '@neural-maps/core';
import type {MapDatum,MapResult,PreparedMapData} from '@neural-maps/core';
import {isOwnedSnapshot} from './snapshot.js';

const compiled=new WeakMap<readonly MapDatum[],PreparedMapData>();
/** Cache only accepted, owned measurement arrays. Mutable standalone inputs always
 * reach Core as raw rows and are validated afresh on every plan. Public Web
 * options remain arrays for composition, sonification and original-data exports. */
export function getPlanningMapData(input:readonly MapDatum[]|undefined):MapResult<readonly MapDatum[]|PreparedMapData|undefined>{
  if(input===undefined)return {status:'ok',value:undefined};
  if(!Array.isArray(input))return {status:'invalid',diagnostic:{code:'INVALID_MAP_MEASUREMENTS',message:'Web measurement options must be an array of original ID/value rows.',path:'options.data'}};
  if(!isOwnedSnapshot(input))return {status:'ok',value:input};
  const prior=compiled.get(input);if(prior)return {status:'ok',value:prior};
  const result=prepareMapData(input);if(result.status==='invalid')return result;compiled.set(input,result.value);return {status:'ok',value:result.value};
}
