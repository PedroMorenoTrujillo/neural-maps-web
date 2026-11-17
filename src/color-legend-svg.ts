import type {MapFrame,MapResult} from '@neural-maps/core';
import type {MapOptions,MapColorLegendPanel,MapColorLegendScene} from './types.js';
import {getColorLegends,colorLegendViewport} from './color-legends.js';
import {escapeXml as e} from './xml.js';
export function serializeColorLegendPanel(panel:MapColorLegendPanel,scene:MapColorLegendScene,namespace:string):string{
  const id=namespace+'-gradient';return `<g data-color-legend="${e(panel.id)}" data-color-kind="${panel.context.kind}"${panel.context.layerId===undefined?'':` data-color-layer="${e(panel.context.layerId)}"`}><title>${e(panel.title)}</title><desc>${panel.description.kind==='classes'?'Clases inclusivas; se aplica la primera coincidencia.':'Escala '+panel.description.type+'.'}${panel.pageCount>1?' Página '+(panel.page+1)+' de '+panel.pageCount+'.':''}</desc>`+
    panel.rects.map(rect=>`<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" fill="${rect.fill}"${rect.stroke?` stroke="${rect.stroke}"`:''}${rect.classIndex===undefined?'':` data-color-class-index="${rect.classIndex}"`}${rect.opacity===undefined?'':` opacity="${rect.opacity}"`}/>`).join('')+
    (panel.gradient?`<defs><linearGradient id="${id}" x1="0%" y1="${panel.gradient.orientation==='vertical'?'100%':'0%'}" x2="${panel.gradient.orientation==='vertical'?'0%':'100%'}" y2="0%">${panel.description.stops.map(stop=>`<stop offset="${stop.offset*100}%" stop-color="${stop.color}"/>`).join('')}</linearGradient></defs><rect data-color-gradient="" x="${panel.gradient.x}" y="${panel.gradient.y}" width="${panel.gradient.width}" height="${panel.gradient.height}" fill="url(#${id})"/>`:'')+
    panel.lines.map(line=>`<line x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}" stroke="${scene.textColor}"/>`).join('')+
    panel.texts.map(text=>`<text x="${text.x}" y="${text.y}" text-anchor="${text.anchor}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" font-weight="${text.bold?'600':'400'}" fill="${scene.textColor}"${text.classIndex===undefined?'':` data-color-class-index="${text.classIndex}"`}${text.opacity===undefined?'':` opacity="${text.opacity}"`}${text.textDecoration?` text-decoration="${text.textDecoration}"`:''}>${e(text.text)}</text>`).join('')+'</g>';
}
export function serializeColorLegendScene(scene:MapColorLegendScene,namespace:string):string{return scene.panels.map((panel,i)=>`<g transform="translate(0,${panel.y})">${serializeColorLegendPanel(panel,scene,namespace+'-'+i)}</g>`).join('')+(scene.hiddenCount?`<text x="10" y="${scene.height+16}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" fill="${scene.textColor}">+${scene.hiddenCount} escalas</text>`:'');}
export function serializeMapColorLegends(frame:MapFrame,options:MapOptions,namespace:string):string{
  const result=getColorLegends(frame,options);if(result.status==='invalid'||!result.value.panels.length)return '';const scene=result.value,b=colorLegendViewport(frame,options,scene),clip=namespace+'-color-clip';
  return `<g data-map-color-legends="" transform="translate(${b.x},${b.y})"><defs><clipPath id="${clip}"><rect width="${b.width}" height="${b.height}"/></clipPath></defs><g clip-path="url(#${clip})">${serializeColorLegendScene(scene,namespace+'-color')}</g></g>`;
}
let legends=0;
/** Standalone, DOM-free legend export. Class legends export their configured current page. */
export function renderColorLegendsSvg(frame:MapFrame,options:MapOptions={}):MapResult<string>{
  const result=getColorLegends(frame,options);if(result.status==='invalid')return result;const scene=result.value,width=Math.max(1,scene.width),height=Math.max(1,scene.height+(scene.hiddenCount?24:0));return {status:'ok',value:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Leyendas de color"><title>Leyendas de color</title>${serializeColorLegendScene(scene,'nm-legend-'+(++legends))}</svg>`};
}
