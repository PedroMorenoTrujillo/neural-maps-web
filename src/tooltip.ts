import {originalItemContext} from './items.js';
import type {MapDiagnostic,MapFrame,MapQueryOptions,MapResult,XY} from '@neural-maps/core';
import type {MapItemContext,MapOptions,MapTooltipFormatterRule,MapTooltipOptions,TooltipContent} from './types.js';
import {getFrameMapAppearance} from './appearance.js';
import {sharedTooltipQuery} from './shared-tooltip.js';
import {mapInteractionRule} from './interaction.js';
import {readTooltipContent,tooltipContentFragment} from './tooltip-content.js';
const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_TOOLTIP_OPTIONS',message,path:'options.tooltip'}});
const emptyShared:MapQueryOptions=Object.freeze({});
const queryKinds=new Set(['region','area','tile','point','bubble','cluster','route','marker']);
function plainRecord(value:unknown):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&
   Object.getOwnPropertyNames(value).every(key=>'value' in Object.getOwnPropertyDescriptor(value,key)!);
}
function validFormatterRules(value:unknown,kinds:boolean):boolean{
 if(value===undefined)return true;
 if(!plainRecord(value))return false;
 const entries=Object.entries(value);
 if(entries.length>(kinds?queryKinds.size:1000))return false;
 return entries.every(([id,rule])=>
  (kinds?queryKinds.has(id):id.trim().length>0&&id.length<=2048)&&plainRecord(rule)&&
  Object.getOwnPropertyNames(rule).every(key=>
    (key==='formatter'||key==='nullFormatter')&&(rule[key]===undefined||typeof rule[key]==='function')));
}
function itemFormatter(config:MapTooltipOptions|undefined,item:MapItemContext):MapTooltipFormatterRule['formatter']{
 if(!config)return;
 const kind=config.kinds?.[item.kind];
 const layer=item.layerId&&config.layers&&Object.hasOwn(config.layers,item.layerId)?config.layers[item.layerId]:undefined;
 if(item.availability==='null'){
  const nullFormatter=layer?.nullFormatter??kind?.nullFormatter??config.nullFormatter;
  if(nullFormatter)return nullFormatter;
 }
 return layer?.formatter??kind?.formatter??config.formatter;
}
function validShared(value:unknown):boolean{
 if(value===undefined||typeof value==='boolean')return true;if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const o=value as Record<string,unknown>;if(Object.getPrototypeOf(o)!==Object.prototype&&Object.getPrototypeOf(o)!==null||Object.keys(o).some(key=>!('value' in Object.getOwnPropertyDescriptor(o,key)!)))return false;if(Object.keys(o).some(key=>!['kinds','layers','excludeLayers','tolerance','maxItems'].includes(key)))return false;
 if(o.tolerance!==undefined&&(typeof o.tolerance!=='number'||!Number.isFinite(o.tolerance)||o.tolerance<0||o.tolerance>128)||o.maxItems!==undefined&&(typeof o.maxItems!=='number'||!Number.isInteger(o.maxItems)||o.maxItems<1||o.maxItems>256))return false;
 const dense=(list:unknown[]):boolean=>{for(let i=0;i<list.length;i++){const descriptor=Object.getOwnPropertyDescriptor(list,String(i));if(!descriptor||!('value' in descriptor))return false;}return true;};
 if(o.kinds!==undefined&&(!Array.isArray(o.kinds)||o.kinds.length>8||!dense(o.kinds)||new Set(o.kinds).size!==o.kinds.length||o.kinds.some(kind=>!queryKinds.has(kind))))return false;
 for(const key of ['layers','excludeLayers']){const list=o[key];if(list!==undefined&&(!Array.isArray(list)||list.length>1000||!dense(list)||new Set(list).size!==list.length||list.some(layer=>typeof layer!=='string'||!layer.trim()||layer.length>2048)))return false;}return true;
}
export function validateTooltip(options:MapOptions):MapResult<true>{
  if(options.tooltip===undefined)return {status:'ok',value:true};
  if(!plainRecord(options.tooltip))return invalid('Expected tooltip options with plain data properties.');
  const value=options.tooltip as MapTooltipOptions;
  if(value.nullFormatter!==undefined&&typeof value.nullFormatter!=='function'||!validFormatterRules(value.kinds,true)||!validFormatterRules(value.layers,false))return invalid('Expected bounded tooltip formatter rules by kind or layer.');
  for(const key of ['showDelay','hideDelay','stickOnContact'] as const){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(descriptor?!('value'in descriptor):key in value)return invalid('Tooltip timing options must be own data properties.');}
  for(const delay of [value.showDelay,value.hideDelay])if(delay!==undefined&&(!Number.isInteger(delay)||delay<0||delay>60000))return invalid('Tooltip delays must be integer milliseconds from 0 to 60000.');
  if(value.stickOnContact!==undefined&&typeof value.stickOnContact!=='boolean')return invalid('stickOnContact must be boolean.');
  if(value.enabled!==undefined&&typeof value.enabled!=='boolean'||value.touch!==undefined&&typeof value.touch!=='boolean'||value.position!==undefined&&!['pointer','point','fixed'].includes(value.position)||value.fixedPosition!==undefined&&!['top-left','top-right','bottom-left','bottom-right'].includes(value.fixedPosition)||value.offset!==undefined&&(!Number.isFinite(value.offset)||value.offset<0||value.offset>200)||value.maxWidth!==undefined&&(!Number.isFinite(value.maxWidth)||value.maxWidth<32||value.maxWidth>1000)||value.formatter!==undefined&&typeof value.formatter!=='function'||!validShared(value.shared)||value.sharedFormatter!==undefined&&typeof value.sharedFormatter!=='function'||value.onError!==undefined&&typeof value.onError!=='function')return invalid('Invalid tooltip positioning, formatter or dimensions.');return {status:'ok',value:true};
}
/** Structured runs style text nodes only. A formatter cannot inject executable markup. */
export function mapTooltip(element:HTMLElement,viewport:HTMLElement,frame:()=>MapFrame,options:()=>MapOptions,bounds:()=>DOMRect,formatNumber:(value:number|null)=>string,alive:()=>boolean=()=>true){
  type Request=Readonly<{context:MapItemContext|undefined;anchor:XY|undefined;pointer?:XY;target?:Element;sample?:XY}>;
  type Pending=Readonly<{request:Request;frame:MapFrame;config:MapOptions['tooltip'];interaction:MapOptions['interaction'];generation:number;key:string}>;
  let owner:Element|undefined,timer:ReturnType<typeof setTimeout>|undefined,timerKind:'show'|'hide'|undefined,pending:Pending|undefined,generation=0,disposed=false,inContact=false;const shared=sharedTooltipQuery();
  const visible=()=>element.style.display==='block';
  const usable=()=>!disposed&&alive();
  function cancel(){if(timer!==undefined)clearTimeout(timer);timer=undefined;timerKind=undefined;pending=undefined;}
  function current(request:Pending){return usable()&&request.generation===generation&&request.frame===frame()&&request.config===options().tooltip&&request.interaction===options().interaction;}

  function detach(){if(!owner)return;const ids=(owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id&&id!==element.id);if(ids.length)owner.setAttribute('aria-describedby',ids.join(' '));else owner.removeAttribute('aria-describedby');owner=undefined;}
  function hide(){generation++;cancel();inContact=false;element.style.pointerEvents='none';element.style.display='none';element.removeAttribute('data-tooltip-truncated');element.removeAttribute('data-tooltip-count');shared.clear();detach();}
  function error(code:string,message:string){hide();if(!alive())return;const diagnostic:MapDiagnostic=Object.freeze({code,message,path:'options.tooltip'});try{options().tooltip?.onError?.(diagnostic);}catch{/* Tooltip observers cannot interrupt input events. */}}
  function render({context,anchor,pointer,target,sample}:Request,token:number){
    const currentFrame=frame(),config=options().tooltip,interaction=options().interaction;const active=()=>usable()&&generation===token&&frame()===currentFrame&&options().tooltip===config&&options().interaction===interaction;if(!usable()||config?.enabled===false||!mapInteractionRule(interaction).tooltip||!config?.shared&&context&&!mapInteractionRule(interaction,context).tooltip){hide();return;}
    const appearance=getFrameMapAppearance(currentFrame,options());element.style.background=appearance.tooltipBackground;element.style.color=appearance.tooltipText;element.style.fontFamily=appearance.fontFamily;
    let content:string|TooltipContent|null|false,sharedContext:import('./shared-tooltip.js').MapSharedTooltipContext|undefined;
    try{
      if(config?.shared){const at=sample??anchor;if(!at){hide();return;}const result=shared.query(currentFrame,at.x,at.y,typeof config.shared==='object'?config.shared:emptyShared,interaction);if(result.status==='invalid'){error(result.diagnostic.code,result.diagnostic.message);return;}sharedContext=result.value;if(!sharedContext.items.length){hide();return;}
        content=config.sharedFormatter?config.sharedFormatter(sharedContext):{title:sharedContext.primary?.name,lines:[...sharedContext.items.map(item=>item.layerName+' · '+item.name+(item.aggregate?' · Agregado':'')+': '+(item.availability==='absent'?'Sin valor':item.availability==='null'?'Sin datos (null)':formatNumber(item.value))),...(sharedContext.truncated?['Hay más elementos. Aumenta tooltip.shared.maxItems para consultarlos.']:[])]};
      }else{
        if(!context){hide();return;}
        const original=originalItemContext(context,options());
        const formatter=itemFormatter(config,original);
        content=formatter?formatter(original):original.name+(original.aggregate?' · Agregado':'')+' · '+(original.availability==='absent'?'Sin valor':original.availability==='null'?'Sin datos (null)':formatNumber(original.value));
      }
    }catch{if(active())error('TOOLTIP_FORMATTER_FAILED','The tooltip formatter failed.');return;}
    if(!active())return;
    if(content===null||content===false){hide();return;}const parsed=readTooltipContent(content,!!sharedContext);if(parsed.status==='invalid'){error(parsed.diagnostic.code,parsed.diagnostic.message);return;}
    let fragment:DocumentFragment;try{fragment=tooltipContentFragment(element.ownerDocument,parsed.value);}catch{error('INVALID_TOOLTIP_CONTENT','Unable to render tooltip text.');return;}
    if(!active())return;
    element.style.pointerEvents=config?.stickOnContact?'auto':'none';element.replaceChildren(fragment);
    if(sharedContext){element.setAttribute('data-tooltip-count',String(sharedContext.items.length));element.setAttribute('data-tooltip-truncated',String(sharedContext.truncated));}else{element.removeAttribute('data-tooltip-count');element.removeAttribute('data-tooltip-truncated');}
    if(owner!==target)detach();owner=target;if(owner){const ids=new Set((owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean));ids.add(element.id);owner.setAttribute('aria-describedby',[...ids].join(' '));}
    const box=viewport.getBoundingClientRect(),drawing=bounds(),width=box.width||drawing.width||frame().width,height=box.height||drawing.height||frame().height,gap=config?.offset??12;
    element.style.maxWidth=Math.max(1,Math.min(config?.maxWidth??240,width-16))+'px';element.style.maxHeight=Math.max(1,height-16)+'px';element.style.overflow='hidden';element.style.whiteSpace='pre-line';element.style.boxSizing='border-box';element.style.display='block';
    const measured=element.getBoundingClientRect(),w=Math.min(width-16,measured.width||Math.min(config?.maxWidth??240,width-16)),h=Math.min(height-16,measured.height||48),position=config?.position??(pointer?'pointer':'point');
    const projected=anchor?{x:drawing.left-box.left+anchor.x*(drawing.width||frame().width)/frame().width,y:drawing.top-box.top+anchor.y*(drawing.height||frame().height)/frame().height}:undefined;
    const p=position==='pointer'&&pointer?{x:pointer.x-box.left,y:pointer.y-box.top}:projected??{x:width/2,y:height/2};
    let x=p.x+gap,y=p.y-h-gap;if(position==='fixed'){const corner=config?.fixedPosition??'top-right';x=corner.endsWith('right')?width-w-gap:gap;y=corner.startsWith('bottom')?height-h-gap:gap;}else{if(x+w>width-8)x=p.x-w-gap;if(y<8)y=p.y+gap;}
    element.style.left=Math.max(8,Math.min(width-w-8,x))+'px';element.style.top=Math.max(8,Math.min(height-h-8,y))+'px';
  }
  function show(context:MapItemContext|undefined,anchor:XY|undefined,pointer?:XY,target?:Element,sample?:XY){cancel();inContact=false;generation++;render({context,anchor,pointer,target,sample},generation);}
  function hover(context:MapItemContext|undefined,anchor:XY|undefined,pointer?:XY,target?:Element,sample?:XY){
    const config=options().tooltip,interaction=options().interaction;
    if(!usable()||config?.enabled===false||!mapInteractionRule(interaction).tooltip||!config?.shared&&(!context||!mapInteractionRule(interaction,context).tooltip)){hide();return;}
    if(config?.stickOnContact&&inContact&&visible())return;
    const request={context,anchor,pointer,target,sample},key=JSON.stringify(context?[context.kind,context.layerId,context.id,context.viewId]:['shared']);
    if(timerKind==='show'&&pending&&current(pending)&&pending.key===key){pending={...pending,request};return;}
    if(visible()||!config?.showDelay){show(context,anchor,pointer,target,sample);return;}
    cancel();generation++;pending={request,key,generation,frame:frame(),config,interaction};timerKind='show';
    const scheduledGeneration=generation;timer=setTimeout(()=>{if(generation!==scheduledGeneration||timerKind!=='show')return;const queued=pending;timer=undefined;timerKind=undefined;pending=undefined;if(queued&&current(queued))render(queued.request,queued.generation);},config.showDelay);
  }
  function leave(relatedTarget?:EventTarget|null,traveling=false){
    if(!usable()){hide();return;}const config=options().tooltip;
    const node=relatedTarget as Node|null|undefined;
    if(config?.stickOnContact&&visible()&&(inContact||node&&typeof node.nodeType==='number'&&element.contains(node)||traveling)){cancel();return;}
    if(timerKind==='show'||!visible()){hide();return;}
    if(!config?.hideDelay){hide();return;}if(timerKind==='hide')return;
    cancel();generation++;const request={generation,frame:frame(),config,interaction:options().interaction};timerKind='hide';
    timer=setTimeout(()=>{if(generation!==request.generation||timerKind!=='hide')return;timer=undefined;timerKind=undefined;if(usable()&&frame()===request.frame&&options().tooltip===request.config&&options().interaction===request.interaction)hide();},config.hideDelay);
  }
  function contact(active:boolean,insideMap=false){if(!options().tooltip?.stickOnContact||!visible())return;inContact=active;if(active||insideMap){cancel();return;}leave();}
  return {hide,show,hover,leave,contact,destroy(){hide();disposed=true;}};
}
