import {isPreparedPointImage} from '@neural-maps/core';
import type {MapItemContext,MapLabelRule} from './types.js';
import type {ResolvedMapAppearance} from './appearance.js';
import {resolveRegionStyle} from './appearance.js';

const tokens=/\{(name|value|id|kind|layerId|viewId|availability|properties\.[\w$-]+)\}/g;

/** Substitute an explicit, shallow set of source fields. The renderer escapes the resulting text. */
export function formatLabel(format:string,context:MapItemContext):string {
  function field(token:string):string {
    let value:unknown;
    if(token.startsWith('properties.')) {
      if(context.kind!=='region'&&context.kind!=='area')return '';
      const properties=context.feature.properties;
      const name=token.slice('properties.'.length);
      value=properties&&Object.hasOwn(properties,name)?properties[name]:undefined;
    }else if(token==='value'){
      value=context.aggregate?context.value:context.availability==='absent'?undefined:context.value;
    }else{
      value=context[token as 'name'|'id'|'kind'|'layerId'|'viewId'|'availability'];
    }
    if(value===null)return 'null';
    if(typeof value==='string'||typeof value==='number'||typeof value==='boolean')return String(value);
    return '';
  }
  let text='',offset=0;
  for(const match of format.matchAll(tokens)){
    text+=format.slice(offset,match.index);
    text+=field(match[1]!).slice(0,Math.max(0,4096-text.length));
    if(text.length>=4096)return text.slice(0,4096);
    offset=match.index+match[0].length;
  }
  return (text+format.slice(offset)).slice(0,4096);
}

function rgb(color:string):readonly [number,number,number]|undefined {
  if(!/^#[\da-f]{6}$/i.test(color))return;
  const channel=(offset:number)=>parseInt(color.slice(offset,offset+2),16)/255;
  return [channel(1),channel(3),channel(5)];
}

function luminance(color:readonly number[]):number {
  const weights=[.2126,.7152,.0722];
  return color.reduce((sum,channel,index)=>sum+weights[index]!*(channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4),0);
}

export function labelColors(context:MapItemContext,rule:MapLabelRule,appearance:ResolvedMapAppearance):Readonly<{color:string;haloColor:string}> {
  if(rule.contrast!=='auto')return {color:rule.color??appearance.textColor,haloColor:rule.haloColor??appearance.surface};
  let fill:string|undefined;
  let opacity=1;
  switch(context.kind){
    case 'region':
    case 'area': {
      const style=resolveRegionStyle(context.feature,appearance,'normal','area',undefined,context.layerId);
      fill=style.fill;
      opacity=style.opacity;
      break;
    }
    case 'tile': fill=context.tile.color;break;
    case 'point':
    case 'bubble':
    case 'cluster':
      if(!isPreparedPointImage(context.point.symbol)){fill=context.point.color;opacity=context.point.opacity;}
      break;
  }
  const background=rgb(appearance.background)??[1,1,1];
  const foreground=fill===undefined?undefined:rgb(fill);
  const blended=foreground?.map((value,index)=>value*opacity+background[index]!*(1-opacity))??background;
  // Equality between black and white contrast is sqrt(1.05 * .05) - .05.
  const dark=luminance(blended)>=.1791288;
  return {color:rule.color??(dark?'#000000':'#ffffff'),haloColor:rule.haloColor??(dark?'#ffffff':'#000000')};
}
