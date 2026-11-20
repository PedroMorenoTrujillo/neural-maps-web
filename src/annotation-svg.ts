import type {MapFrame} from '@neural-maps/core';
import type {MapOptions,PlannedAnnotation} from './types.js';
import {getMapAnnotations} from './annotations.js';
import {escapeXml as e} from './xml.js';
import {itemOpacityVariable,peripheralItemState} from './item-appearance-svg.js';
export function serializeAnnotation(item:PlannedAnnotation,interactive:boolean,frame?:MapFrame):string{
  const source=item.source,style=source.style,attrs=`fill="${style.fill}" stroke="${style.stroke}" stroke-width="${style.strokeWidth}" stroke-linejoin="round"${style.dash.length?` stroke-dasharray="${style.dash.join(' ')}"`:''}`;
  const state=peripheralItemState(frame,{kind:'annotation',id:item.id,layerId:item.layerId,viewId:item.viewId}),opacity=itemOpacityVariable(frame,style.opacity);
  return `<g data-annotation="${e(item.id)}" data-annotation-layer="${e(item.layerId)}" data-annotation-view="${e(item.viewId)}" opacity="${style.opacity}"${state}${opacity?` style="${opacity}"`:''} aria-label="${e(item.name)}"${interactive&&source.interactive?' tabindex="0" role="button" pointer-events="visiblePainted"':' role="img" pointer-events="none"'}><title>${e(item.name)}</title>`+
    (item.path?`<path d="${item.path}" ${attrs}${source.kind==='label'||source.kind==='polyline'?' fill-opacity="0"':''}></path>`:'')+
    (item.rectangle?`<rect x="${item.rectangle.x}" y="${item.rectangle.y}" width="${item.rectangle.width}" height="${item.rectangle.height}" rx="${item.rectangle.radius}" ${attrs}></rect>`:'')+
    (item.ellipse?`<ellipse cx="${item.ellipse.cx}" cy="${item.ellipse.cy}" rx="${item.ellipse.rx}" ry="${item.ellipse.ry}" ${attrs}></ellipse>`:'')+
    item.texts.map(text=>`<text x="${text.x}" y="${text.y}" fill="${source.color}" font-family="${e(source.fontFamily)}" font-size="${source.fontSize}">${e(text.text)}</text>`).join('')+'</g>';
}
export function serializeAnnotations(frame:MapFrame,options:MapOptions,viewId='main',space:'map'|'screen'='map'):string{
  const scene=getMapAnnotations(frame,options);if(scene.status==='invalid')return '';return scene.value.items.filter(item=>item.viewId===viewId&&item.space===space).map(item=>serializeAnnotation(item,!!options.onAnnotationSelect,frame)).join('');
}
