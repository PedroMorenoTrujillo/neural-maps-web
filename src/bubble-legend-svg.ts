import {isPreparedPointImage} from '@neural-maps/core';
import type {MapFrame,MapResult} from '@neural-maps/core';
import type {BubbleLegendGlyph,BubbleLegendMapOptions,MapBubbleLegendPanel,MapBubbleLegendScene} from './bubble-legends.js';
import {getBubbleLegends,bubbleLegendViewport,getBubbleLegendImageContext} from './bubble-legends.js';
import {getPointImageGlyph,serializePointImageGlyph} from './point-image-svg.js';
import type {PointImageGlyphInput} from './point-image-svg.js';
import {isPointImageResources,resolvePointImage} from './point-image-resources.js';
import type {PointImageResources} from './point-image-types.js';
import {PointImageError,imageInvalid} from './point-image-source.js';
import {escapeXml as e} from './xml.js';

export interface BubbleLegendImageRenderOptions {
  readonly resources?:PointImageResources;readonly namespace?:string;
  /** false only when an enclosing SVG already owns matching image definitions. */
  readonly includeDefinitions?:boolean;
}
interface ImageContext {readonly resources:PointImageResources|undefined;readonly namespace:string;readonly includeDefinitions:boolean;}
let fallbackNamespace=0;
function imageContext(owner:MapBubbleLegendScene|MapBubbleLegendPanel,options?:BubbleLegendImageRenderOptions):ImageContext {
  const stored=getBubbleLegendImageContext(owner);return {resources:options?.resources??stored?.resources,namespace:options?.namespace??stored?.namespace??'neural-bubble-standalone-'+(++fallbackNamespace),includeDefinitions:options?.includeDefinitions??true};
}
const revision=(resources:PointImageResources|undefined)=>isPointImageResources(resources)?resources.getState().revision:undefined;
function unchanged(resources:PointImageResources|undefined,before:number|undefined):void {if(revision(resources)!==before)throw new PointImageError('POINT_IMAGE_STORE_CHANGED','Image resources changed while preparing bubble legend SVG.');}
const input=(panel:MapBubbleLegendPanel,glyph:BubbleLegendGlyph):PointImageGlyphInput=>({symbol:panel.description.symbol,radius:glyph.radius,rotation:panel.description.rotation,opacity:glyph.opacity,stroke:glyph.stroke,strokeWidth:glyph.strokeWidth});
function definitions(panels:readonly MapBubbleLegendPanel[],context:ImageContext):string {
  if(!context.includeDefinitions)return '';const assets=new Map<number,string>();
  for(const panel of panels){if(!isPreparedPointImage(panel.description.symbol))continue;const glyph=panel.glyphs.find(candidate=>candidate.radius>0);if(!glyph)continue;
    const ready=resolvePointImage(context.resources,panel.description.symbol);if(ready.status==='invalid'||assets.has(ready.value.assetId))continue;
    const metadata=getPointImageGlyph(input(panel,glyph),context.resources,context.namespace)!;assets.set(ready.value.assetId,`<image id="${e(metadata.definitionId!)}" href="${e(ready.value.pngDataUrl)}" width="1" height="1" preserveAspectRatio="none"/>`);
  }
  return assets.size?'<defs data-point-image-definitions="">'+[...assets.values()].join('')+'</defs>':'';
}
function serializePanel(panel:MapBubbleLegendPanel,scene:MapBubbleLegendScene,context:ImageContext):string {
  const glyphs=panel.glyphs.map(glyph=>isPreparedPointImage(panel.description.symbol)?`<g data-bubble-value="${glyph.value}" transform="translate(${glyph.x},${glyph.y})"><title>${e(glyph.label)}</title>${serializePointImageGlyph(input(panel,glyph),context.resources,context.namespace)}</g>`:`<path fill-rule="evenodd" stroke-linejoin="round" data-bubble-value="${glyph.value}" d="${glyph.path}" transform="translate(${glyph.x},${glyph.y})" fill="${glyph.color}" fill-opacity="${glyph.opacity}" stroke="${glyph.stroke}" stroke-width="${glyph.strokeWidth}"><title>${e(glyph.label)}</title></path>`).join('');
  return `<g data-bubble-legend="${e(panel.id)}" data-bubble-layer="${e(panel.context.layerId)}" data-bubble-view="${e(panel.context.viewId)}"><title>${e(panel.title)}</title><desc>Escala por ${panel.description.sizeBy==='area'?'área':'radio'}. Valores originales; las burbujas usan radios en píxeles.${panel.clustered?' Los grupos usan otra escala.':''}${isPreparedPointImage(panel.description.symbol)?' La imagen conserva sus colores originales.':''}</desc><rect x="0" y="0" width="${panel.width}" height="${panel.height}" fill="${scene.background}" stroke="${scene.borderColor}"/>`+glyphs+
    panel.texts.map(text=>`<text x="${text.x}" y="${text.y}" text-anchor="${text.anchor}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" font-weight="${text.bold?'600':'400'}" fill="${scene.textColor}">${e(text.text)}</text>`).join('')+'</g>';
}
/** Live rendering permits pending/error placeholders; standalone exports validate separately. */
export function serializeBubbleLegendPanel(panel:MapBubbleLegendPanel,scene:MapBubbleLegendScene,options?:BubbleLegendImageRenderOptions):string {
  const context=imageContext(panel,options),before=revision(context.resources);try{return definitions([panel],context)+serializePanel(panel,scene,context);}finally{unchanged(context.resources,before);}
}
export function serializeBubbleLegendScene(scene:MapBubbleLegendScene,options?:BubbleLegendImageRenderOptions):string {
  const context=imageContext(scene,options),before=revision(context.resources);
  try{return definitions(scene.panels,context)+scene.panels.map(panel=>`<g transform="translate(${panel.x},${panel.y})">${serializePanel(panel,scene,context)}</g>`).join('')+(scene.hiddenCount?`<text x="10" y="${scene.height+16}" font-family="${e(scene.fontFamily)}" font-size="${scene.fontSize}" fill="${scene.textColor}">+${scene.hiddenCount} escalas de tamaño</text>`:'');}
  finally{unchanged(context.resources,before);}
}
export function serializeMapBubbleLegends(frame:MapFrame,options:BubbleLegendMapOptions,namespace:string,imageOptions?:BubbleLegendImageRenderOptions):string {
  const resources=imageOptions?.resources??options.pointImages,before=revision(resources);
  try{const result=getBubbleLegends(frame,options);if(result.status==='invalid'||!result.value.panels.length)return '';const scene=result.value,b=bubbleLegendViewport(frame,options,scene),clip=namespace+'-bubble-clip';
    return `<g data-map-bubble-legends="" transform="translate(${b.x},${b.y})"><defs><clipPath id="${e(clip)}"><rect width="${b.width}" height="${b.height}"/></clipPath></defs><g clip-path="url(#${e(clip)})">${serializeBubbleLegendScene(scene,{...imageOptions,resources})}</g></g>`;
  }finally{unchanged(resources,before);}
}
/** A complete standalone SVG. Export never substitutes placeholders for missing image pixels. */
function renderBubbleLegendsSvgChecked(frame:MapFrame,options:BubbleLegendMapOptions):MapResult<string>{
  const resources=options.pointImages,before=revision(resources);
  try{const result=getBubbleLegends(frame,options);if(result.status==='invalid')return result;const scene=result.value;
    for(const panel of scene.panels)if(isPreparedPointImage(panel.description.symbol)&&panel.glyphs.some(glyph=>glyph.radius>0)){const ready=resolvePointImage(resources,panel.description.symbol);if(ready.status==='invalid')return ready;}
    const width=Math.max(1,scene.width),height=Math.max(1,scene.height+(scene.hiddenCount?24:0));return {status:'ok',value:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Leyendas de tamaño de burbujas"><title>Leyendas de tamaño de burbujas</title>${serializeBubbleLegendScene(scene)}</svg>`};
  }finally{unchanged(resources,before);}
}

export function renderBubbleLegendsSvg(frame:MapFrame,options:BubbleLegendMapOptions={}):MapResult<string>{
  try{return renderBubbleLegendsSvgChecked(frame,options);}catch(error){return imageInvalid(error);}
}
