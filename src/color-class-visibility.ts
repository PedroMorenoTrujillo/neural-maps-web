import {prepareHiddenColorClasses} from '@neural-maps/core';
import type {MapResult,HiddenColorClasses} from '@neural-maps/core';
import type {MapColorLegendPanel,MapOptions} from './types.js';
export function validateHiddenColorClassOption(options:Pick<MapOptions,'hiddenColorClasses'>):MapResult<true>{
  if('hiddenColorClasses' in options){const descriptor=Object.getOwnPropertyDescriptor(options,'hiddenColorClasses');if(!descriptor||!('value'in descriptor))return {status:'invalid',diagnostic:{code:'INVALID_COLOR_CLASS_VISIBILITY',message:'hiddenColorClasses must be an own data property.',path:'options.hiddenColorClasses'}};if(descriptor.value!==undefined){const hidden=prepareHiddenColorClasses(descriptor.value);if(hidden.status==='invalid')return hidden;}}
  return {status:'ok',value:true};
}
/** Declarative state only; membership/filtering remains exclusively in Core. */
export function colorClassVisibilityOptions(options:MapOptions,panel:MapColorLegendPanel,index:number,visible:boolean):Readonly<{hiddenClasses:HiddenColorClasses;hiddenClassIndices:readonly number[]}>{
 const hidden=new Set(panel.hiddenClasses);if(visible)hidden.delete(index);else hidden.add(index);
 const hiddenClassIndices=Object.freeze([...hidden].sort((a,b)=>a-b)),base=options.hiddenColorClasses??{};
 const hiddenClasses=panel.context.kind==='map'?Object.freeze({...base,regions:hiddenClassIndices}):Object.freeze({...base,layers:Object.freeze({...base.layers,[panel.context.layerId!]:hiddenClassIndices})});
 return Object.freeze({hiddenClasses,hiddenClassIndices});
}
