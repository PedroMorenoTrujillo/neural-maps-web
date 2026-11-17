import type {MapFrame,MapResult,XY} from '@neural-maps/core';
import type {MapItemContext,MapOptions,TooltipContent} from './types.js';
import {getFrameMapAppearance} from './appearance.js';
const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_TOOLTIP_OPTIONS',message,path:'options.tooltip'}});
export function validateTooltip(options:MapOptions):MapResult<true>{
  const value=options.tooltip;if(value===undefined)return {status:'ok',value:true};if(!value||typeof value!=='object')return invalid('Expected tooltip options.');
  if(value.enabled!==undefined&&typeof value.enabled!=='boolean'||value.touch!==undefined&&typeof value.touch!=='boolean'||value.position!==undefined&&!['pointer','point','fixed'].includes(value.position)||value.fixedPosition!==undefined&&!['top-left','top-right','bottom-left','bottom-right'].includes(value.fixedPosition)||value.offset!==undefined&&(!Number.isFinite(value.offset)||value.offset<0||value.offset>200)||value.maxWidth!==undefined&&(!Number.isFinite(value.maxWidth)||value.maxWidth<32||value.maxWidth>1000)||value.formatter!==undefined&&typeof value.formatter!=='function')return invalid('Invalid tooltip positioning, formatter or dimensions.');return {status:'ok',value:true};
}
/** Text nodes form the only content boundary. A formatter cannot inject executable markup. */
export function mapTooltip(element:HTMLElement,viewport:HTMLElement,frame:()=>MapFrame,options:()=>MapOptions,bounds:()=>DOMRect,formatNumber:(value:number|null)=>string){
  let owner:Element|undefined;
  function detach(){if(!owner)return;const ids=(owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id&&id!==element.id);if(ids.length)owner.setAttribute('aria-describedby',ids.join(' '));else owner.removeAttribute('aria-describedby');owner=undefined;}
  function hide(){element.style.display='none';detach();}
  return {hide,show(context:MapItemContext,anchor:XY|undefined,pointer?:XY,target?:Element){
    const appearance=getFrameMapAppearance(frame(),options());element.style.background=appearance.tooltipBackground;element.style.color=appearance.tooltipText;element.style.fontFamily=appearance.fontFamily;
    const config=options().tooltip;if(config?.enabled===false){hide();return;}
    let content:string|TooltipContent|null|false;try{content=config?.formatter?config.formatter(context):context.name+' · '+formatNumber(context.value);}catch{hide();return;}
    if(content===null||content===false){hide();return;}const document=element.ownerDocument;
    if(typeof content==='string'){if(content.length>16000){hide();return;}element.textContent=content;}
    else if(content&&typeof content==='object'&&Array.isArray(content.lines)&&content.lines.length<=128&&content.lines.every(line=>typeof line==='string'&&line.length<=4000)&&(content.title===undefined||typeof content.title==='string'&&content.title.length<=4000)){
      element.replaceChildren();if(content.title!==undefined){const title=document.createElement('strong');title.textContent=content.title;title.style.display='block';element.append(title);}for(const line of content.lines){const row=document.createElement('div');row.textContent=line;element.append(row);}
    }else{hide();return;}
    if(owner!==target)detach();owner=target;if(owner){const ids=new Set((owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean));ids.add(element.id);owner.setAttribute('aria-describedby',[...ids].join(' '));}
    const box=viewport.getBoundingClientRect(),drawing=bounds(),width=box.width||drawing.width||frame().width,height=box.height||drawing.height||frame().height,gap=config?.offset??12;
    element.style.maxWidth=Math.max(1,Math.min(config?.maxWidth??240,width-16))+'px';element.style.maxHeight=Math.max(1,height-16)+'px';element.style.overflow='hidden';element.style.whiteSpace='pre-line';element.style.boxSizing='border-box';element.style.display='block';
    const measured=element.getBoundingClientRect(),w=Math.min(width-16,measured.width||Math.min(config?.maxWidth??240,width-16)),h=Math.min(height-16,measured.height||48),position=config?.position??(pointer?'pointer':'point');
    const projected=anchor?{x:drawing.left-box.left+anchor.x*(drawing.width||frame().width)/frame().width,y:drawing.top-box.top+anchor.y*(drawing.height||frame().height)/frame().height}:undefined;
    const p=position==='pointer'&&pointer?{x:pointer.x-box.left,y:pointer.y-box.top}:projected??{x:width/2,y:height/2};
    let x=p.x+gap,y=p.y-h-gap;if(position==='fixed'){const corner=config?.fixedPosition??'top-right';x=corner.endsWith('right')?width-w-gap:gap;y=corner.startsWith('bottom')?height-h-gap:gap;}else{if(x+w>width-8)x=p.x-w-gap;if(y<8)y=p.y+gap;}
    element.style.left=Math.max(8,Math.min(width-w-8,x))+'px';element.style.top=Math.max(8,Math.min(height-h-8,y))+'px';
  }};
}
