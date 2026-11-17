import type {MapFrame,MapResult} from '@neural-maps/core';
import type {BubbleLegendMapOptions,MapBubbleLegendPanel,MapBubbleLegendScene} from './bubble-legends.js';
import {getBubbleLegends,bubbleLegendViewport} from './bubble-legends.js';
import {escapeXml as e} from './xml.js';
export function serializeBubbleLegendPanel(panel:MapBubbleLegendPanel,scene:MapBubbleLegendScene):string {
  return `<g data-bubble-legend="${e(panel.id)}" data-bubble-layer="${e(panel.context.layerId)}" data-bubble-view="${e(panel.context.viewId)}"><title>${e(panel.title)}</title><desc>Escala por ${panel.description.sizeBy==='area'?'área':'radio'}. Valores originales; las burbujas usan radios en píxeles.${panel.clustered?' Los grupos usan otra escala.':''}</desc><rect x="0" y="0" width="${panel.width}" height="${panel.height}" fill="${scene.background}" stroke="${scene.borderColor}"/>`+
    panel.glyphs.map(glyph=>`<path fill-rule="evenodd" stroke-linejoin="round" data-bubble-value="${glyph.value}" d="${glyph.path}" transform="translate(${glyph.x},${glyph.y})" fill="${glyph.color}" fill-opacity="${glyph.opacity}" stroke="${glyph.stroke}" stroke-width="${glyph.strokeWidth}"><title>${e(glyph.label)}</title></path>`).join('')+
    panel.texts.map(text=>`<text x="${text.x}" y="${text.y}" text-anchor="${text.anchor}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" font-weight="${text.bold?'600':'400'}" fill="${scene.textColor}">${e(text.text)}</text>`).join('')+'</g>';
}
export function serializeBubbleLegendScene(scene:MapBubbleLegendScene):string {
  return scene.panels.map(panel=>`<g transform="translate(${panel.x},${panel.y})">${serializeBubbleLegendPanel(panel,scene)}</g>`).join('')+(scene.hiddenCount?`<text x="10" y="${scene.height+16}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" fill="${scene.textColor}">+${scene.hiddenCount} escalas de tamaño</text>`:'');
}
export function serializeMapBubbleLegends(frame:MapFrame,options:BubbleLegendMapOptions,namespace:string):string {
  const result=getBubbleLegends(frame,options);if(result.status==='invalid'||!result.value.panels.length)return '';const scene=result.value,b=bubbleLegendViewport(frame,options,scene),clip=namespace+'-bubble-clip';
  return `<g data-map-bubble-legends="" transform="translate(${b.x},${b.y})"><defs><clipPath id="${e(clip)}"><rect width="${b.width}" height="${b.height}"/></clipPath></defs><g clip-path="url(#${e(clip)})">${serializeBubbleLegendScene(scene)}</g></g>`;
}
/** A complete standalone SVG, independent of the map's live clipping viewport. */
export function renderBubbleLegendsSvg(frame:MapFrame,options:BubbleLegendMapOptions={}):MapResult<string>{
  const result=getBubbleLegends(frame,options);if(result.status==='invalid')return result;const scene=result.value,width=Math.max(1,scene.width),height=Math.max(1,scene.height+(scene.hiddenCount?24:0));return {status:'ok',value:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Leyendas de tamaño de burbujas"><title>Leyendas de tamaño de burbujas</title>${serializeBubbleLegendScene(scene)}</svg>`};
}
