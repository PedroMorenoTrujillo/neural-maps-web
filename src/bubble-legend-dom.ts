import {replaceMapContent} from './render-fragment.js';
import type {MapFrame} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {getBubbleLegends,bubbleLegendViewport} from './bubble-legends.js';
import {serializeBubbleLegendScene} from './bubble-legend-svg.js';

export function paintBubbleLegends(host:HTMLElement,frame:MapFrame,options:MapOptions):void{
  const result=getBubbleLegends(frame,options);
  if(result.status==='invalid'||!result.value.panels.length){host.hidden=true;return;}
  const scene=result.value,viewport=bubbleLegendViewport(frame,options,scene),height=scene.height+(scene.hiddenCount?24:0);
  host.hidden=false;host.tabIndex=0;host.style.cssText=`position:absolute;z-index:3;left:${100*viewport.x/frame.width}%;top:${100*viewport.y/frame.height}%;width:${100*viewport.width/frame.width}%;max-height:${100*viewport.height/frame.height}%;overflow:auto;overscroll-behavior:contain;box-sizing:border-box`;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${height}" viewBox="0 0 ${scene.width} ${height}" role="img" aria-label="Leyendas de tamaño de burbujas" style="display:block;max-width:none"><title>Leyendas de tamaño de burbujas</title>${serializeBubbleLegendScene(scene)}</svg>`;
  // Retain scroll and keyboard focus when camera changes leave the scale unchanged.
  if(host.getAttribute('data-bubble-signature')!==svg){replaceMapContent(host,svg);host.setAttribute('data-bubble-signature',svg);}
}
