import {createColorScaleSampler,prepareHiddenColorClasses} from '@neural-maps/core';
import type {ColorScale,MapResult} from '@neural-maps/core';
export interface HeatmapColorClassMask {readonly colorScale:ColorScale;readonly hiddenClasses:readonly number[];}
const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_HEATMAP_COLOR_MASK',message,path:'heatmapImage.colorClassMask'}});
/** One compiled scalar predicate per image/inspection configuration; no per-pixel result objects. */
export function prepareHeatmapColorMask(input:HeatmapColorClassMask|undefined):MapResult<((value:number)=>boolean)|undefined>{
 if(input===undefined)return {status:'ok',value:undefined};
 try{
  if(!input||typeof input!=='object'||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))return invalid('Expected a source palette and hidden class indices.');
  const keys=Reflect.ownKeys(input);if(keys.length!==2||keys.some(key=>key!=='colorScale'&&key!=='hiddenClasses'))return invalid('Expected only colorScale and hiddenClasses.');
  const descriptors=Object.getOwnPropertyDescriptors(input);if(keys.some(key=>!('value'in descriptors[key as string]!)))return invalid('Color mask accessors are not supported.');
  const visibility=prepareHiddenColorClasses({regions:descriptors.hiddenClasses!.value});if(visibility.status==='invalid')return visibility;
  const sampler=createColorScaleSampler(descriptors.colorScale!.value);if(sampler.status==='invalid')return sampler;
  const indices=visibility.value?.regions??[];if(indices.some(index=>index>=sampler.value.classCount))return invalid('Hidden class indices must belong to the original source palette.');
  if(!indices.length)return {status:'ok',value:undefined};const hidden=new Set(indices),compiled=sampler.value;
  return {status:'ok',value:value=>{const index=compiled.classIndexAt(value);return index===undefined||!hidden.has(index);}};
 }catch{return invalid('Unable to read a bounded color class mask.');}
}
