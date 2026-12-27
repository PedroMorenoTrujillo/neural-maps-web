import type {MapFrame,MapRegion,MapResult} from '@neural-maps/core';
export type MapThemeName='light'|'dark'|'high-contrast';
export interface MapTheme {
  readonly base?:MapThemeName;readonly background?:string;readonly surface?:string;readonly border?:string;
  readonly text?:string;readonly mutedText?:string;readonly accent?:string;readonly selection?:string;readonly regionStroke?:string;
  readonly tooltipBackground?:string;readonly tooltipText?:string;readonly contrastText?:string;readonly fontFamily?:string;
}
export interface MapRegionShadow {
  readonly color?:string;
  readonly offsetX?:number;
  readonly offsetY?:number;
  readonly opacity?:number;
  readonly blur?:number;
}
export interface RegionStyle {readonly fill?:string;readonly stroke?:string;readonly strokeWidth?:number;readonly opacity?:number;readonly dash?:readonly number[];readonly shadow?:boolean|MapRegionShadow;}
export type MapRegionState='normal'|'selected'|'hover'|'inactive';
export interface MapRegionStates {readonly selected?:RegionStyle;readonly hover?:RegionStyle;readonly inactive?:RegionStyle;}
export interface MapRegionAppearance extends RegionStyle {readonly states?:MapRegionStates;}
export interface MapRegionLayerAppearance {
  readonly regions?:MapRegionAppearance;
  readonly regionStyles?:Readonly<Record<string,MapRegionAppearance>>;
  /** An empty list clears the default class assignment for this feature in this layer. */
  readonly regionClassNames?:Readonly<Record<string,string|readonly string[]>>;
}
export interface MapCreditOptions {readonly enabled?:boolean;readonly text?:string;readonly href?:string;readonly fontSize?:number;}
/** Optional outline around the hovered or keyboard-focused point glyph. */
export interface MapPointHoverOptions {readonly stroke?:string;readonly strokeWidth?:number;readonly padding?:number;}
export interface MapAppearanceOptions {
  readonly background?:string;readonly border?:Readonly<{color?:string;width?:number;radius?:number}>;
  /** Geographic fitting padding in logical view units; omitted retains Core's default. */
  readonly spacing?:number;readonly credits?:MapCreditOptions|false;
  readonly pointHover?:MapPointHoverOptions|false;
  /** Optional outline on hover or keyboard focus, aligned to the tile footprint. */
  readonly tileHover?:Omit<MapPointHoverOptions,'padding'>|false;
  readonly regions?:MapRegionAppearance;readonly regionStyles?:Readonly<Record<string,MapRegionAppearance>>;
  /** Named paint rules applied before per-feature overrides and materialized in exports. */
  readonly regionClasses?:Readonly<Record<string,MapRegionAppearance>>;
  readonly regionClassNames?:Readonly<Record<string,string|readonly string[]>>;
  /** Scoped overrides distinguish the base source from area layers sharing the same feature IDs. */
  readonly source?:MapRegionLayerAppearance;
  readonly areaLayers?:Readonly<Record<string,MapRegionLayerAppearance>>;
}
export interface MapAppearanceInput {readonly theme?:MapThemeName|MapTheme;readonly appearance?:MapAppearanceOptions;}
export interface ResolvedMapAppearance {
  readonly background:string;readonly surface:string;readonly borderColor:string;readonly textColor:string;readonly mutedTextColor:string;
  readonly accentColor:string;readonly selectionColor:string;readonly regionStroke:string;readonly tooltipBackground:string;readonly tooltipText:string;readonly contrastText:string;readonly fontFamily:string;
  readonly borderWidth:number;readonly borderRadius:number;readonly spacing:number|undefined;
  readonly credits:Readonly<{enabled:boolean;text:string|undefined;href:string|undefined;fontSize:number}>;
  readonly pointHover:Readonly<Required<MapPointHoverOptions>>|undefined;
  readonly tileHover:Readonly<Required<Omit<MapPointHoverOptions,'padding'>>>|undefined;
  readonly regions:MapRegionAppearance;readonly regionStyles:Readonly<Record<string,MapRegionAppearance>>;readonly hasHoverStates:boolean;readonly hasInactiveStates:boolean;
  readonly regionClasses:Readonly<Record<string,MapRegionAppearance>>;
  readonly regionClassNames:Readonly<Record<string,string|readonly string[]>>;
  readonly source:MapRegionLayerAppearance;readonly areaLayers:Readonly<Record<string,MapRegionLayerAppearance>>;
}
export interface ResolvedRegionStyle {readonly fill:string;readonly stroke:string;readonly strokeWidth:number;readonly opacity:number;readonly dash:readonly number[];readonly state:MapRegionState;readonly shadowFilter?:string;readonly className?:string;}
export type MapRegionGeometry='area'|'line'|'point';
type Palette=Required<Omit<MapTheme,'base'>>;
const palettes:Readonly<Record<MapThemeName,Palette>>=Object.freeze({
  light:Object.freeze({background:'#f5f8fc',surface:'#ffffff',border:'#dbe2ed',text:'#1b365e',mutedText:'#475569',accent:'#007aff',selection:'#0744a3',regionStroke:'#ffffff',tooltipBackground:'#0f172a',tooltipText:'#ffffff',contrastText:'#ffffff',fontFamily:'Inter,system-ui,sans-serif'}),
  dark:Object.freeze({background:'#0b1220',surface:'#111c2f',border:'#334155',text:'#e2e8f0',mutedText:'#94a3b8',accent:'#60a5fa',selection:'#93c5fd',regionStroke:'#1e293b',tooltipBackground:'#e2e8f0',tooltipText:'#0b1220',contrastText:'#ffffff',fontFamily:'Inter,system-ui,sans-serif'}),
  'high-contrast':Object.freeze({background:'#000000',surface:'#000000',border:'#ffffff',text:'#ffffff',mutedText:'#ffffff',accent:'#ffff00',selection:'#ffff00',regionStroke:'#ffffff',tooltipBackground:'#ffffff',tooltipText:'#000000',contrastText:'#ffffff',fontFamily:'Inter,system-ui,sans-serif'})
});
class AppearanceError extends Error {constructor(readonly code:string,message:string,readonly path:string){super(message);}}
const fail=(message:string,path:string):never=>{throw new AppearanceError('INVALID_MAP_APPEARANCE',message,path);};
function record(value:unknown,path:string):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return fail('Expected a plain appearance object.',path);const out:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const d=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in d))return fail('Accessors are not supported in appearance options.',path+'.'+key);out[key]=d.value;}return out;}
function color(value:unknown,path:string,none=false):string{if(none&&value==='none')return value;if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))return fail('Appearance colors must use six-digit HEX.',path);return value.toLowerCase();}
function number(value:unknown,min:number,max:number,path:string):number{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)return fail('Appearance dimension outside its supported range.',path);return value;}
function text(value:unknown,path:string,max=2048):string{if(typeof value!=='string'||value.length>max)return fail('Appearance text exceeds its supported length.',path);return value;}
function font(value:unknown):string{const family=text(value,'theme.fontFamily',256);if(!family.trim()||/[<>;&{}\\\u0000-\u001f\u007f]/.test(family)||/url\s*\(/i.test(family))return fail('Expected a plain font-family list.','theme.fontFamily');return family;}
function link(value:unknown,path:string):string{const raw=text(value,path),url=(()=>{try{return new URL(raw);}catch{return undefined;}})();if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password)return fail('Credit links require an HTTP(S) URL without credentials.',path);return url.href;}
const emptyDash:readonly number[]=Object.freeze([]),emptyStyle:MapRegionAppearance=Object.freeze({}),emptyStyles:Readonly<Record<string,MapRegionAppearance>>=Object.freeze(Object.create(null));
const emptyLayer:MapRegionLayerAppearance=Object.freeze({}),emptyLayers:Readonly<Record<string,MapRegionLayerAppearance>>=Object.freeze(Object.create(null));
const classToken=/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const emptyClassNames:NonNullable<MapRegionLayerAppearance['regionClassNames']>=Object.freeze(Object.create(null));
const shadowFilters=new WeakMap<MapRegionShadow,string>();
function regionShadow(raw:unknown,path:string):false|Readonly<Required<MapRegionShadow>> {
  if(raw===false)return false;
  const input=raw===true?{}:record(raw,path);
  const fallback={color:'#000000',offsetX:1,offsetY:2,opacity:.2,blur:3};
  for(const key of Object.keys(input))if(!Object.hasOwn(fallback,key))return fail('Unknown region shadow field.',path+'.'+key);
  const shadow=Object.freeze({
    color:input.color===undefined?fallback.color:color(input.color,path+'.color'),
    offsetX:input.offsetX===undefined?fallback.offsetX:number(input.offsetX,-24,24,path+'.offsetX'),
    offsetY:input.offsetY===undefined?fallback.offsetY:number(input.offsetY,-24,24,path+'.offsetY'),
    opacity:input.opacity===undefined?fallback.opacity:number(input.opacity,0,1,path+'.opacity'),
    blur:input.blur===undefined?fallback.blur:number(input.blur,0,16,path+'.blur'),
  });
  const alpha=Math.round(shadow.opacity*255).toString(16).padStart(2,'0');
  shadowFilters.set(shadow,`drop-shadow(${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blur}px ${shadow.color}${alpha})`);
  return shadow;
}
function style(value:unknown,path:string,allowStates=true):MapRegionAppearance{
  const input=record(value,path),out:{fill?:string;stroke?:string;strokeWidth?:number;opacity?:number;dash?:readonly number[];shadow?:RegionStyle['shadow'];states?:MapRegionStates}={};
  for(const key of ['fill','stroke'] as const)if(input[key]!==undefined)out[key]=color(input[key],path+'.'+key,true);
  if(input.strokeWidth!==undefined)out.strokeWidth=number(input.strokeWidth,0,32,path+'.strokeWidth');if(input.opacity!==undefined)out.opacity=number(input.opacity,0,1,path+'.opacity');
  if(input.shadow!==undefined)out.shadow=regionShadow(input.shadow,path+'.shadow');
  if(input.dash!==undefined){const dash=input.dash;if(!Array.isArray(dash)||dash.length>32)return fail('Expected up to 32 dash lengths.',path+'.dash');const values:number[]=[];for(let i=0;i<dash.length;i++){const item=Object.getOwnPropertyDescriptor(dash,String(i));if(!item||!('value' in item))return fail('Sparse dash arrays and accessors are not supported.',path+'.dash');values.push(number(item.value,0,128,path+'.dash['+i+']'));}if(values.length&&!values.some(value=>value>0))return fail('Dash lengths cannot all be zero.',path+'.dash');out.dash=Object.freeze(values);}
  if(input.states!==undefined){if(!allowStates)return fail('State styles cannot contain further states.',path+'.states');const states=record(input.states,path+'.states'),normalized:{selected?:RegionStyle;hover?:RegionStyle;inactive?:RegionStyle}={};for(const key of Object.keys(states))if(!['selected','hover','inactive'].includes(key))return fail('Unknown region state.',path+'.states.'+key);for(const key of ['selected','hover','inactive'] as const)if(states[key]!==undefined)normalized[key]=style(states[key],path+'.states.'+key,false);out.states=Object.freeze(normalized);}
  return Object.freeze(out);
}
const cachedInputs=new WeakMap<object,{readonly key:string;readonly value:ResolvedMapAppearance}>();
const frames=new WeakMap<MapFrame,ResolvedMapAppearance>(),namedAppearances=new Map<string,ResolvedMapAppearance>();
/** Own, validated snapshots. Themes do not alter measurement values, scalar domains or source geometry. */
export function resolveMapAppearance(options:MapAppearanceInput={}):MapResult<ResolvedMapAppearance>{try{
  const supplied=record(options,'options'),theme=supplied.theme,override=theme!==undefined&&typeof theme!=='string'?record(theme,'theme'):undefined,base=typeof theme==='string'?theme:override?.base??'light';if(typeof base!=='string'||!['light','dark','high-contrast'].includes(base))return fail('Unknown map theme.','theme');const palette={...palettes[base as MapThemeName]};
  if(override)for(const key of Object.keys(palette) as (keyof Palette)[])if(override[key]!==undefined)palette[key]=key==='fontFamily'?font(override[key]):color(override[key],'theme.'+key);
  const input=supplied.appearance===undefined?Object.create(null) as Record<string,unknown>:record(supplied.appearance,'appearance'),border=input.border===undefined?Object.create(null) as Record<string,unknown>:record(input.border,'appearance.border'),regions=input.regions===undefined?emptyStyle:style(input.regions,'appearance.regions');
  let styleCount=0,hasHoverStates=!!regions.states?.hover,hasInactiveStates=!!regions.states?.inactive;
  function checkedStyle(value:unknown,path:string):MapRegionAppearance{if(++styleCount>100000)return fail('Region style count exceeds the shared 100,000-style budget.',path);const result=style(value,path);hasHoverStates||=!!result.states?.hover;hasInactiveStates||=!!result.states?.inactive;return result;}
  function styles(value:unknown,path:string):Readonly<Record<string,MapRegionAppearance>>{if(value===undefined)return emptyStyles;const raw=record(value,path),ids=Object.keys(raw);if(ids.length>100000-styleCount)return fail('Region style count exceeds the shared 100,000-style budget.',path);const output:Record<string,MapRegionAppearance>=Object.create(null);for(const id of ids){if(!id.trim()||id.length>2048)return fail('Invalid region style identity.',path);output[id]=checkedStyle(raw[id],path+'['+id+']');}return Object.freeze(output);}
  function classNames(value:unknown,path:string):NonNullable<MapRegionLayerAppearance['regionClassNames']>{
    if(value===undefined)return emptyClassNames;
    const raw=record(value,path),output:Record<string,readonly string[]>=Object.create(null);
    for(const [id,input] of Object.entries(raw)){
      if(++styleCount>100000||!id.trim()||id.length>2048)return fail('Invalid or excessive region class assignments.',path);
      const names=typeof input==='string'?[input]:input;
      if(!Array.isArray(names)||names.length>8)return fail('Expected up to eight class names per region.',path);
      const accepted=new Set<string>();
      for(let i=0;i<names.length;i++){
        const descriptor=Object.getOwnPropertyDescriptor(names,String(i)),name=descriptor&&'value'in descriptor?descriptor.value:undefined;
        if(typeof name!=='string'||!classToken.test(name))return fail('Invalid region class name.',path);
        accepted.add(name);
      }
      output[id]=Object.freeze([...accepted]);
    }
    return Object.freeze(output);
  }
  function scoped(value:unknown,path:string):MapRegionLayerAppearance{
    if(value===undefined)return emptyLayer;
    const raw=record(value,path);
    for(const key of Object.keys(raw))if(key!=='regions'&&key!=='regionStyles'&&key!=='regionClassNames')return fail('Unknown region-layer appearance field.',path+'.'+key);
    return Object.freeze({regions:raw.regions===undefined?emptyStyle:checkedStyle(raw.regions,path+'.regions'),regionStyles:styles(raw.regionStyles,path+'.regionStyles'),regionClassNames:classNames(raw.regionClassNames,path+'.regionClassNames')});
  }
  const regionClasses=styles(input.regionClasses,'appearance.regionClasses');
  for(const key of Object.keys(regionClasses))if(!classToken.test(key))return fail('Invalid region class name.','appearance.regionClasses');
  const regionClassNames=classNames(input.regionClassNames,'appearance.regionClassNames'),regionStyles=styles(input.regionStyles,'appearance.regionStyles'),source=scoped(input.source,'appearance.source');let areaLayers=emptyLayers;
  if(input.areaLayers!==undefined){const raw=record(input.areaLayers,'appearance.areaLayers'),ids=Object.keys(raw);if(ids.length>1024)return fail('Area appearance count exceeds its 1,024-layer budget.','appearance.areaLayers');const output:Record<string,MapRegionLayerAppearance>=Object.create(null);for(const id of ids){if(!id.trim()||id.length>2048)return fail('Invalid area layer identity.','appearance.areaLayers');output[id]=scoped(raw[id],'appearance.areaLayers['+id+']');}areaLayers=Object.freeze(output);}
  const credit=input.credits===undefined||input.credits===false?undefined:record(input.credits,'appearance.credits');if(credit?.enabled!==undefined&&typeof credit.enabled!=='boolean')return fail('Expected a credit enabled flag.','appearance.credits.enabled');
  const hover=input.pointHover===undefined||input.pointHover===false?undefined:record(input.pointHover,'appearance.pointHover');
  if(hover)for(const field of Object.keys(hover))if(!['stroke','strokeWidth','padding'].includes(field))return fail('Unknown point hover field.','appearance.pointHover.'+field);
  const pointHover=hover&&Object.freeze({
    stroke:hover.stroke===undefined?palette.selection:color(hover.stroke,'appearance.pointHover.stroke'),
    strokeWidth:hover.strokeWidth===undefined?2:number(hover.strokeWidth,1,12,'appearance.pointHover.strokeWidth'),
    padding:hover.padding===undefined?2:number(hover.padding,0,16,'appearance.pointHover.padding'),
  });
  const tile=input.tileHover===undefined||input.tileHover===false?undefined:record(input.tileHover,'appearance.tileHover');
  if(tile)for(const field of Object.keys(tile))if(field!=='stroke'&&field!=='strokeWidth')return fail('Unknown tile hover field.','appearance.tileHover.'+field);
  const tileHover=tile&&Object.freeze({
    stroke:tile.stroke===undefined?palette.selection:color(tile.stroke,'appearance.tileHover.stroke'),
    strokeWidth:tile.strokeWidth===undefined?2:number(tile.strokeWidth,1,12,'appearance.tileHover.strokeWidth'),
  });
  const result:ResolvedMapAppearance=Object.freeze({background:input.background===undefined?palette.background:color(input.background,'appearance.background'),surface:palette.surface,borderColor:border.color===undefined?palette.border:color(border.color,'appearance.border.color'),textColor:palette.text,mutedTextColor:palette.mutedText,accentColor:palette.accent,selectionColor:palette.selection,regionStroke:palette.regionStroke,tooltipBackground:palette.tooltipBackground,tooltipText:palette.tooltipText,contrastText:palette.contrastText,fontFamily:palette.fontFamily,borderWidth:border.width===undefined?0:number(border.width,0,16,'appearance.border.width'),borderRadius:border.radius===undefined?12:number(border.radius,0,128,'appearance.border.radius'),spacing:input.spacing===undefined?undefined:number(input.spacing,0,512,'appearance.spacing'),credits:Object.freeze({enabled:credit!==undefined&&credit.enabled!==false,text:credit?.text===undefined?undefined:text(credit.text,'appearance.credits.text'),href:credit?.href===undefined?undefined:link(credit.href,'appearance.credits.href'),fontSize:credit?.fontSize===undefined?10:number(credit.fontSize,8,24,'appearance.credits.fontSize')}),regions,regionStyles,regionClasses,regionClassNames,source,areaLayers,hasHoverStates,hasInactiveStates,pointHover,tileHover});
  const key=JSON.stringify(result),owner=(supplied.appearance&&typeof supplied.appearance==='object'?supplied.appearance:theme&&typeof theme==='object'?theme:options) as object,named=supplied.appearance===undefined&&(theme===undefined||typeof theme==='string'),prior=named?namedAppearances.get(base):cachedInputs.get(owner)?.value;if(prior&&JSON.stringify(prior)===key)return {status:'ok',value:prior};if(named)namedAppearances.set(base,result);else cachedInputs.set(owner,{key,value:result});return {status:'ok',value:result};
}catch(error){return {status:'invalid',diagnostic:error instanceof AppearanceError?{code:error.code,message:error.message,path:error.path}:{code:'INVALID_MAP_APPEARANCE',message:'Unable to read map appearance.',path:'appearance'}};}}
export function bindMapAppearance(frame:MapFrame,appearance:ResolvedMapAppearance):void{frames.set(frame,appearance);for(const inset of frame.insets)frames.set(inset.frame,appearance);}
export function getFrameMapAppearance(frame:MapFrame,options:MapAppearanceInput={}):ResolvedMapAppearance{const existing=frames.get(frame);if(existing)return existing;const planned=resolveMapAppearance(options);if(planned.status==='invalid')throw Error(planned.diagnostic.code+': '+planned.diagnostic.message);return planned.value;}
export function planMapAppearance(frame:MapFrame,options:MapAppearanceInput={}):MapResult<ResolvedMapAppearance>{const result=resolveMapAppearance(options);if(result.status==='ok')bindMapAppearance(frame,result.value);return result;}
/** Geometry defaults distinguish filled areas, open lines, and source points. */
export function resolveRegionStyle(feature:Pick<MapRegion,'id'|'color'>,appearance:ResolvedMapAppearance,state:MapRegionState='normal',geometry:MapRegionGeometry='area',fallback?:Readonly<{stroke?:string;strokeWidth?:number;dash?:readonly number[]}>,layerId?:string):ResolvedRegionStyle{
  const common=appearance.regions,own=appearance.regionStyles[feature.id]??emptyStyle,scope=layerId===undefined?appearance.source:appearance.areaLayers[layerId];
  const layer=scope?.regions,specific=scope?.regionStyles?.[feature.id];
  const assignment=scope?.regionClassNames?.[feature.id]??appearance.regionClassNames[feature.id];
  const names=typeof assignment==='string'?[assignment]:assignment;
  const selected=state==='selected'?{stroke:appearance.selectionColor,strokeWidth:1.8}:undefined;
  const rules=names?.map(name=>appearance.regionClasses[name]);
  const classStyle:RegionStyle|undefined=rules?.length?Object.assign({},...rules):undefined;
  const className=names?.length?names.map(name=>'nm-style-'+name).join(' '):undefined;
  const style=state==='normal'&&!classStyle&&own===emptyStyle&&!layer&&!specific
    ? common
    : {...common,...classStyle,...own,...layer,...specific,...selected};
  if(state!=='normal'){
    const classStates=rules?.map(rule=>rule?.states?.[state])??[];
    Object.assign(style,common.states?.[state],...classStates,own.states?.[state],layer?.states?.[state],specific?.states?.[state]);
  }
  const shadowFilter=style.shadow&&typeof style.shadow==='object'?shadowFilters.get(style.shadow):undefined;
  return Object.freeze({fill:style.fill??feature.color,stroke:style.stroke??fallback?.stroke??(geometry==='line'?feature.color:geometry==='point'?'none':appearance.regionStroke),strokeWidth:style.strokeWidth??fallback?.strokeWidth??(geometry==='line'?1.5:geometry==='point'?0:.65),opacity:style.opacity??1,dash:style.dash??fallback?.dash??emptyDash,state,...(className?{className}:{}),...(shadowFilter?{shadowFilter}:{})});
}
export function applyRegionStyle(node:SVGElement,style:ResolvedRegionStyle,geometry:MapRegionGeometry,fill=style.fill,stroke=style.stroke):void{
  if(node.hasAttribute('data-region-fill'))stroke='none';if(node.hasAttribute('data-region-boundary'))fill='none';
  const filter=style.shadowFilter&&!node.hasAttribute('data-region-boundary')?style.shadowFilter:undefined;
  if(filter)node.style.setProperty('filter',filter);else if(node.getAttribute('style'))node.style.removeProperty('filter');
  const previousClass=node.getAttribute('data-region-style');
  if((previousClass??undefined)!==style.className){
    if(previousClass)node.classList.remove(...previousClass.split(' '));
    if(style.className){
      node.classList.add(...style.className.split(' '));
      node.setAttribute('data-region-style',style.className);
    }else node.removeAttribute('data-region-style');
  }
  node.classList.add('nm-region','nm-region-'+geometry);node.setAttribute('data-region-geometry',geometry);node.setAttribute('data-region-state',style.state);node.setAttribute('fill',geometry==='line'?'none':fill);node.setAttribute('stroke',stroke);node.setAttribute('stroke-width',String(style.strokeWidth));node.setAttribute('opacity',String(style.opacity));if(style.dash.length)node.setAttribute('stroke-dasharray',style.dash.join(' '));else node.removeAttribute('stroke-dasharray');if(style.state==='selected')node.setAttribute('data-selected','true');else node.removeAttribute('data-selected');
}
export function mapCreditItems(frame:MapFrame,appearance=getFrameMapAppearance(frame)):readonly Readonly<{text:string;href:string|undefined}>[]{
  const credits:Array<Readonly<{text:string;href:string|undefined}>>=frame.rasterLayers.map(layer=>Object.freeze({text:layer.source.attribution,href:/^https?:\/\//i.test(layer.source.url)?layer.source.url:undefined}));if(appearance.credits.enabled){const text=appearance.credits.text??frame.source.attribution,href=appearance.credits.href??(/^https?:\/\//i.test(frame.source.url)?frame.source.url:undefined);if(text&&!credits.some(item=>item.text===text))credits.push(Object.freeze({text,href}));}return Object.freeze(credits);
}
/** Scope Neural tokens to this map owner; no Neural UI runtime or global stylesheet is required. */
export function applyMapAppearance(root:HTMLElement,drawing:HTMLElement,tooltip:HTMLElement,controls:HTMLElement,appearance:ResolvedMapAppearance):void{
  for(const [key,value] of Object.entries({'--nm-map-background':appearance.background,'--nm-map-surface':appearance.surface,'--nm-map-border':appearance.borderColor,'--nm-map-text':appearance.textColor,'--nm-map-text-muted':appearance.mutedTextColor,'--nm-map-accent':appearance.accentColor,'--nm-map-font':appearance.fontFamily,'--neu-surface':appearance.surface,'--neu-border':appearance.borderColor,'--neu-text':appearance.textColor,'--neu-text-muted':appearance.mutedTextColor}))root.style.setProperty(key,value);
  root.style.fontFamily=appearance.fontFamily;drawing.style.background=appearance.background;drawing.style.borderRadius=appearance.borderRadius+'px';drawing.style.setProperty('--nm-map-radius',appearance.borderRadius+'px');drawing.style.border=appearance.borderWidth+'px solid '+appearance.borderColor;tooltip.style.background=appearance.tooltipBackground;tooltip.style.color=appearance.tooltipText;tooltip.style.fontFamily=appearance.fontFamily;
  for(const button of controls.querySelectorAll<HTMLButtonElement>('button')){button.style.background=appearance.surface;button.style.color=appearance.textColor;button.style.borderColor=appearance.borderColor;}
  const credits=root.querySelector<HTMLElement>('.nm-raster-credits');if(credits){credits.style.color=appearance.mutedTextColor;credits.style.fontFamily=appearance.fontFamily;credits.style.fontSize=appearance.credits.fontSize+'px';}
}

export function regionStyleAttributes(style:ResolvedRegionStyle,geometry:MapRegionGeometry,fill=style.fill,stroke=style.stroke,splitBoundary=false,opacityVariable=''):string{return 'class="nm-region nm-region-'+geometry+(style.className?' '+style.className:'')+'"'+(style.className?' data-region-style="'+style.className+'"':'')+' data-region-geometry="'+geometry+'" data-region-state="'+style.state+'" fill="'+(geometry==='line'?'none':fill)+'" stroke="'+stroke+'" stroke-width="'+style.strokeWidth+'" opacity="'+style.opacity+'"'+(style.dash.length?' stroke-dasharray="'+style.dash.join(' ')+'"':'')+(style.state==='selected'?' data-selected="true"':'')+(style.shadowFilter&&!splitBoundary||opacityVariable?' style="'+(style.shadowFilter&&!splitBoundary?'filter:'+style.shadowFilter+(opacityVariable?';':''):'')+opacityVariable+'"':'');}

/** Patch appearance resources without replacing geographic SVG nodes. */
export function paintMapFrameAppearance(svg:SVGSVGElement,frame:MapFrame,appearance=getFrameMapAppearance(frame),foregroundBorder=false):void{
  svg.setAttribute('font-family',appearance.fontFamily);const background=svg.querySelector<SVGRectElement>('[data-map-background]');if(background)background.setAttribute('fill',appearance.background);
  for(const globe of svg.querySelectorAll('[data-map-globe]')){
    const id=globe.closest('[data-map-inset]')?.getAttribute('data-map-inset');
    const inset=id?frame.insets.find(view=>view.id===id):undefined;
    const palette=inset?getFrameMapAppearance(inset.frame):appearance;
    globe.setAttribute('fill',palette.surface);
    globe.setAttribute('stroke',palette.mutedTextColor);
  }
  const rootClip=svg.querySelector<SVGRectElement>('[data-map-frame-clip]');rootClip?.setAttribute('rx',String(appearance.borderRadius));
  let border=svg.querySelector<SVGRectElement>('[data-map-border]');if(!appearance.borderWidth||foregroundBorder){border?.remove();return;}if(!border){border=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','rect');border.setAttribute('data-map-border','');(background?.parentElement??svg).append(border);}
  const width=appearance.borderWidth;for(const [name,value] of Object.entries({x:width/2,y:width/2,width:Math.max(0,frame.width-width),height:Math.max(0,frame.height-width),rx:Math.max(0,appearance.borderRadius-width/2),fill:'none',stroke:appearance.borderColor,'stroke-width':width,'pointer-events':'none'}))border.setAttribute(name,String(value));
}
