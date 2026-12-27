import {originalItemContext} from './items.js';
import type {MapDiagnostic,MapFrame,MapQueryOptions,MapResult,XY} from '@neural-maps/core';
import type {MapItemContext,MapOptions,MapTooltipFormatterRule,MapTooltipOptions,TooltipContent} from './types.js';
import {getFrameMapAppearance} from './appearance.js';
import {sharedTooltipQuery} from './shared-tooltip.js';
import {mapInteractionRule} from './interaction.js';
import {readTooltipContent,tooltipContentFragment} from './tooltip-content.js';
import {clampTooltip,placeTooltip,tooltipGeometry} from './tooltip-placement.js';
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
  if(value.outside!==undefined&&typeof value.outside!=='boolean')return invalid('outside must be boolean.');
  if(value.nullFormatter!==undefined&&typeof value.nullFormatter!=='function'||!validFormatterRules(value.kinds,true)||!validFormatterRules(value.layers,false))return invalid('Expected bounded tooltip formatter rules by kind or layer.');
  for(const key of ['showDelay','hideDelay','stickOnContact'] as const){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(descriptor?!('value'in descriptor):key in value)return invalid('Tooltip timing options must be own data properties.');}
  for(const delay of [value.showDelay,value.hideDelay])if(delay!==undefined&&(!Number.isInteger(delay)||delay<0||delay>60000))return invalid('Tooltip delays must be integer milliseconds from 0 to 60000.');
  if(value.stickOnContact!==undefined&&typeof value.stickOnContact!=='boolean')return invalid('stickOnContact must be boolean.');
  if(value.placement!==undefined&&!['auto','top','right','bottom','left'].includes(value.placement))return invalid('Expected auto, top, right, bottom or left tooltip placement.');
  if(value.positioner!==undefined&&typeof value.positioner!=='function')return invalid('The tooltip positioner must be a function.');
  if(value.enabled!==undefined&&typeof value.enabled!=='boolean'||value.touch!==undefined&&typeof value.touch!=='boolean'||value.position!==undefined&&!['pointer','point','fixed'].includes(value.position)||value.fixedPosition!==undefined&&!['top-left','top-right','bottom-left','bottom-right'].includes(value.fixedPosition)||value.offset!==undefined&&(!Number.isFinite(value.offset)||value.offset<0||value.offset>200)||value.maxWidth!==undefined&&(!Number.isFinite(value.maxWidth)||value.maxWidth<32||value.maxWidth>1000)||value.formatter!==undefined&&typeof value.formatter!=='function'||!validShared(value.shared)||value.sharedFormatter!==undefined&&typeof value.sharedFormatter!=='function'||value.onError!==undefined&&typeof value.onError!=='function')return invalid('Invalid tooltip positioning, formatter or dimensions.');return {status:'ok',value:true};
}
/** Structured runs style text nodes only. A formatter cannot inject executable markup. */
export function mapTooltip(element:HTMLElement,viewport:HTMLElement,frame:()=>MapFrame,options:()=>MapOptions,bounds:()=>DOMRect,formatNumber:(value:number|null)=>string,alive:()=>boolean=()=>true){
  type Request=Readonly<{context:MapItemContext|undefined;anchor:XY|undefined;pointer?:XY;target?:Element;sample?:XY}>;
  type Pending=Readonly<{request:Request;frame:MapFrame;config:MapOptions['tooltip'];interaction:MapOptions['interaction'];generation:number;key:string}>;
  let owner:Element|undefined,timer:ReturnType<typeof setTimeout>|undefined,timerKind:'show'|'hide'|undefined,pending:Pending|undefined,generation=0,disposed=false,inContact=false;const shared=sharedTooltipQuery();
  let nativeTitle:{region:Element;title:Element;label:string|undefined;addedRole:boolean}|undefined;
  const visible=()=>element.style.display==='block';
  const usable=()=>!disposed&&alive();
  const browser=element.ownerDocument.defaultView;
  let portal=false;
  let reposition:(()=>void)|undefined;
  const viewportMoved=(event:Event)=>{
    const target=event.target;
    if(target&&'nodeType' in target&&element.contains(target as Node))return;
    if(reposition)reposition();else hide();
  };
  function setPortal(next:boolean){
    if(next===portal)return;
    portal=next;
    if(next){
      element.ownerDocument.body.append(element);
      browser?.addEventListener('scroll',viewportMoved,true);
      browser?.addEventListener('resize',viewportMoved);
      browser?.visualViewport?.addEventListener('scroll',viewportMoved);
      browser?.visualViewport?.addEventListener('resize',viewportMoved);
    }else{
      browser?.removeEventListener('scroll',viewportMoved,true);
      browser?.removeEventListener('resize',viewportMoved);
      browser?.visualViewport?.removeEventListener('scroll',viewportMoved);
      browser?.visualViewport?.removeEventListener('resize',viewportMoved);
      viewport.append(element);
    }
    element.style.position=next?'fixed':'absolute';
    element.style.zIndex=next?'1000':'3';
  }
  function cancel(){if(timer!==undefined)clearTimeout(timer);timer=undefined;timerKind=undefined;pending=undefined;}
  function current(request:Pending){return usable()&&request.generation===generation&&request.frame===frame()&&request.config===options().tooltip&&request.interaction===options().interaction;}

  function replaceRegionTitle(region:Element|null){
    if(region===nativeTitle?.region)return;
    if(nativeTitle){
      const {region,title,label,addedRole}=nativeTitle;
      if(addedRole&&region.getAttribute('role')==='img')region.removeAttribute('role');
      region.append(title);
      if(label!==undefined&&region.getAttribute('aria-label')===label)region.removeAttribute('aria-label');
      nativeTitle=undefined;
    }
    const title=region?.querySelector(':scope > title');
    if(region&&title){
      // Keep the accessible name while the SDK tooltip supplies the visual content.
      const label=region.hasAttribute('aria-label')?undefined:title.textContent??'';
      const addedRole=!region.hasAttribute('role');
      if(addedRole)region.setAttribute('role','img');
      if(label!==undefined)region.setAttribute('aria-label',label);
      title.remove();
      nativeTitle={region,title,label,addedRole};
    }
  }
  function detach(){replaceRegionTitle(null);if(!owner)return;const ids=(owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id&&id!==element.id);if(ids.length)owner.setAttribute('aria-describedby',ids.join(' '));else owner.removeAttribute('aria-describedby');owner=undefined;}
  function hide(){generation++;cancel();reposition=undefined;inContact=false;element.style.pointerEvents='none';element.style.display='none';element.removeAttribute('data-tooltip-truncated');element.removeAttribute('data-tooltip-count');element.removeAttribute('data-tooltip-placement');shared.clear();detach();setPortal(false);}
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
    const clientPointer=pointer&&Number.isFinite(pointer.x)&&Number.isFinite(pointer.y)?pointer:undefined;
    const mode=config?.position??(clientPointer?'pointer':'point');
    const mapAnchor=anchor??sharedContext?.pixel;
    element.style.overflow=config?.stickOnContact?'auto':'hidden';element.style.overflowWrap='anywhere';element.style.whiteSpace='pre-line';element.style.boxSizing='border-box';
    element.style.pointerEvents=config?.stickOnContact?'auto':'none';element.replaceChildren(fragment);
    const place=()=>positionTooltip(currentFrame,config,mode,mapAnchor,clientPointer,active);
    if(!place())return;
    reposition=mode==='pointer'?undefined:()=>{if(active())place();};
    if(sharedContext){element.setAttribute('data-tooltip-count',String(sharedContext.items.length));element.setAttribute('data-tooltip-truncated',String(sharedContext.truncated));}else{element.removeAttribute('data-tooltip-count');element.removeAttribute('data-tooltip-truncated');}
    let region:Element|undefined;
    if(context?.kind==='region'){
      const matches=(node:Element)=>node.getAttribute('data-feature')===context.id&&
        !node.hasAttribute('data-region-boundary')&&
        (node.closest('[data-map-inset]')?.getAttribute('data-map-inset')??'main')===(context.viewId??'main');
      const candidate=target?.closest('[data-feature]');
      region=candidate&&viewport.contains(candidate)&&matches(candidate)
        ?candidate:Array.from(viewport.querySelectorAll('[data-feature]')).find(matches);
    }
    const nextOwner=region??target;
    if(owner!==nextOwner)detach();
    owner=nextOwner;
    replaceRegionTitle(region??null);
    if(owner){const ids=new Set((owner.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean));ids.add(element.id);owner.setAttribute('aria-describedby',[...ids].join(' '));}
  }
  function positionTooltip(currentFrame:MapFrame,config:MapOptions['tooltip'],mode:NonNullable<MapTooltipOptions['position']>,mapAnchor:XY|undefined,clientPointer:XY|undefined,active:()=>boolean){
    const geometry=tooltipGeometry(viewport,bounds(),currentFrame,config?.outside===true);
    if(!geometry){hide();return false;}
    setPortal(geometry.portal);
    const available=geometry.bounds,maxWidth=Math.min(config?.maxWidth??240,available.right-available.left),maxHeight=available.bottom-available.top;
    element.style.width='max-content';element.style.maxWidth=maxWidth+'px';element.style.maxHeight=maxHeight+'px';
    element.style.paddingInline=Math.min(12,maxWidth/4)+'px';element.style.paddingBlock=Math.min(9,maxHeight/4)+'px';
    element.style.display='block';

    const measured=element.getBoundingClientRect(),size={
      width:Math.min(maxWidth,measured.width/geometry.scaleX||maxWidth),
      height:Math.min(maxHeight,measured.height/geometry.scaleY||48),
    };
    const localAnchor=mode==='pointer'&&clientPointer?geometry.local(clientPointer.x,clientPointer.y):mapAnchor?geometry.projected(mapAnchor):geometry.center;
    const suggested=placeTooltip(localAnchor,size,available,config?.offset??12,config?.placement??'auto',mode==='fixed'?config?.fixedPosition??'top-right':undefined);
    let point=suggested.point;
    if(config?.positioner){
      try{
        const next=config.positioner(Object.freeze({mode,anchor:Object.freeze({...localAnchor}),suggested:Object.freeze({...point}),bounds:Object.freeze({...available}),size:Object.freeze({...size}),side:suggested.side}));
        if(!active())return false;
        if(next!==undefined){
          if(!plainRecord(next)||!Number.isFinite(next.x)||!Number.isFinite(next.y)){error('INVALID_TOOLTIP_POSITION','Expected finite tooltip coordinates.');return false;}
          point=clampTooltip(next,size,available);
        }
      }catch{if(active())error('TOOLTIP_POSITIONER_FAILED','The tooltip positioner failed.');return false;}
    }
    element.style.left=point.x+'px';element.style.top=point.y+'px';
    if(suggested.side)element.setAttribute('data-tooltip-placement',suggested.side);else element.removeAttribute('data-tooltip-placement');
    return true;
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
