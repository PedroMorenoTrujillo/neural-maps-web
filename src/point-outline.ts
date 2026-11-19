import {pointSymbolPath} from '@neural-maps/core';
import type {PlannedPoint} from '@neural-maps/core';

export function pointOutline(point:PlannedPoint,padding:number):{
  tag:'circle'|'path'; attributes:Record<string,string>;
} {
  const radius=Math.min(10000,point.radius+padding);
  if(point.symbol==='circle'){
    return {tag:'circle',attributes:{cx:String(point.x),cy:String(point.y),r:String(radius)}};
  }
  return {tag:'path',attributes:{
    d:pointSymbolPath(point.symbol,radius,point.rotation),
    transform:`translate(${point.x},${point.y})`,
    'fill-rule':'evenodd',
  }};
}
