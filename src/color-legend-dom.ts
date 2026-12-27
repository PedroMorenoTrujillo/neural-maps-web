import {replaceMapContent} from './render-fragment.js';
import type {MapFrame} from '@neural-maps/core';
import type {MapOptions,MapItemContext} from './types.js';
import {getColorLegends} from './color-legends.js';
import {serializeColorLegendPanel} from './color-legend-svg.js';
import {colorLegendIndicator} from './color-legend-indicator.js';
import {escapeXml as e} from './xml.js';
/** Native class buttons and pagination stay outside the geographic gesture surface. */
export function colorLegendRenderer(){
  let signature='';const indicator=colorLegendIndicator();
  return {update(container:HTMLElement,frame:MapFrame,options:MapOptions,namespace:string){
    const result=getColorLegends(frame,options);if(result.status==='invalid'||!result.value.panels.length){indicator.clear();container.hidden=true;container.replaceChildren();signature='';return;}
    const scene=result.value,config=options.colorLegend===false?undefined:options.colorLegend,position=config?.position??'top-right';container.hidden=false;
    container.style.cssText=`position:absolute;z-index:4;width:${scene.width}px;max-width:calc(100% - 28px);max-height:calc(100% - ${options.showControls===false?28:84}px);overflow:auto;box-sizing:border-box;font:11px/1.4 ${scene.fontFamily};color:${scene.textColor};outline-offset:3px;${position.endsWith('right')?'right:14px':'left:14px'};${position.startsWith('bottom')?'bottom:'+(options.showControls===false?14:70)+'px':'top:14px'};`;
    const next=JSON.stringify(scene);if(next===signature){indicator.bind(container,frame,options,scene);return;}
    indicator.clear();const focused=container.ownerDocument.activeElement as Element|null,focusId=focused?.getAttribute('data-color-legend-id'),focusDirection=focused?.getAttribute('data-color-direction'),focusClass=focused?.getAttribute('data-color-class');
    replaceMapContent(container,scene.panels.map((panel,index)=>`<section aria-label="${e(panel.title)}" style="margin-bottom:8px"><div style="position:relative"><svg xmlns="http://www.w3.org/2000/svg" width="${panel.width}" height="${panel.height}" viewBox="0 0 ${panel.width} ${panel.height}" role="img" aria-label="${e(panel.title)}" style="display:block;width:100%;height:auto">${serializeColorLegendPanel(panel,scene,namespace+'-color-'+index)}</svg>`+
      (panel.classToggle==='disabled'?'':panel.classRows.map(row=>`<button type="button" data-color-legend-id="${e(panel.id)}" data-color-class="${row.index}" aria-label="${e(row.label)}" aria-pressed="${row.visible}" style="position:absolute;left:${row.x/panel.width*100}%;top:${row.y/panel.height*100}%;width:${row.width/panel.width*100}%;height:${row.height/panel.height*100}%;min-height:0;padding:0;border:0;border-radius:3px;background:transparent;cursor:pointer;outline-offset:-2px"><span style="position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">${e(row.label)}</span></button>`).join(''))+
      '</div>'+
      (panel.pageCount>1?`<div role="group" aria-label="Páginas de ${e(panel.title)}" style="display:flex;gap:6px;background:${scene.panels[0]?.rects[0]?.fill??'#ffffff'};padding:0 6px 6px;justify-content:space-between"><button type="button" data-color-legend-id="${e(panel.id)}" data-color-direction="previous" data-color-page="${panel.page-1}"${panel.page===0?' disabled':''} style="min-height:36px;cursor:pointer">Anterior</button><button type="button" data-color-legend-id="${e(panel.id)}" data-color-direction="next" data-color-page="${panel.page+1}"${panel.page===panel.pageCount-1?' disabled':''} style="min-height:36px;cursor:pointer">Siguiente</button></div>`:'')+'</section>').join('')+(scene.hiddenCount?`<small>+${scene.hiddenCount} escalas</small>`:''));signature=next;
    indicator.bind(container,frame,options,scene);
    if(focusId){const buttons=[...container.querySelectorAll<HTMLButtonElement>('[data-color-legend-id]')].filter(button=>button.getAttribute('data-color-legend-id')===focusId),target=buttons.find(button=>!button.disabled&&(focusClass!==null?button.getAttribute('data-color-class')===focusClass:button.getAttribute('data-color-direction')===focusDirection))??buttons.find(button=>!button.disabled);target?.focus();}
  },showIndicator:(item:MapItemContext|undefined)=>indicator.show(item),clearIndicator:()=>indicator.clear(),destroy:()=>indicator.destroy()};
}
