import type {MapResult} from '@neural-maps/core';
import type {MapOptions} from './types.js';
export function validateLayerLabels(options:MapOptions):MapResult<true>{
  const labels=options.layerLabels;if(labels===undefined)return {status:'ok',value:true};const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_LAYER_LABELS',message,path:'options.layerLabels'}});
  if(!labels||typeof labels!=='object'||Array.isArray(labels)||(Object.getPrototypeOf(labels)!==Object.prototype&&Object.getPrototypeOf(labels)!==null))return invalid('Expected a plain layer label dictionary.');const keys=Object.keys(labels);if(keys.length>100000)return invalid('Layer label count exceeds its budget.');
  for(const key of keys){const field=Object.getOwnPropertyDescriptor(labels,key);if(!field||!('value' in field)||typeof field.value!=='string'||field.value.length>2048)return invalid('Layer labels must contain plain text of at most 2048 characters.');}return {status:'ok',value:true};
}
/** IDs such as constructor and __proto__ have exactly the same lookup rules as any other source ID. */
export function mapLayerLabel(options:MapOptions,id:string,fallback:string):string{const field=options.layerLabels&&Object.getOwnPropertyDescriptor(options.layerLabels,id);return field&&'value' in field&&typeof field.value==='string'?field.value:fallback;}
