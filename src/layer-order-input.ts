import type {MapResult} from '@neural-maps/core';
/** Snapshot preflight: reject metadata getters before the generic options copier can evaluate them.
 * Core remains responsible for selector identity, z-index values, duplicates and source catalogue budgets. */
export function validateLayerOrderInput(value:unknown):MapResult<undefined>{
 const fail=(path:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_LAYER_ORDER',message:'Layer order requires bounded dense arrays and plain own data properties.',path}});
 if(value===undefined)return {status:'ok',value:undefined};if(!Array.isArray(value)||value.length>4096)return fail('options.layerOrder');
 if(Reflect.ownKeys(value).length!==value.length+1)return fail('options.layerOrder');
 for(let index=0;index<value.length;index++){const path='options.layerOrder['+index+']',item=Object.getOwnPropertyDescriptor(value,String(index));if(!item||!('value'in item))return fail(path);const entry=item.value;
  for(const [record,allowed,at]of [[entry,['target','zIndex'],path],[entry&&Object.getOwnPropertyDescriptor(entry,'target')?.value,['kind','layerId'],path+'.target']] as const){if(!record||typeof record!=='object'||Array.isArray(record)||![Object.prototype,null].includes(Object.getPrototypeOf(record)))return fail(at);const keys=Reflect.ownKeys(record);if(keys.length>2)return fail(at);for(const key of keys)if(typeof key!=='string'||!(allowed as readonly string[]).includes(key)||!('value'in Object.getOwnPropertyDescriptor(record,key)!))return fail(at);}
 }
 return {status:'ok',value:undefined};
}
