import type {MapResult} from '@neural-maps/core';
export type MapNavigationButton='zoomIn'|'zoomOut'|'reset';
export interface MapNavigationStyle {
  readonly background?:string;
  readonly color?:string;
  readonly borderColor?:string;
  readonly borderRadius?:number;
}
export interface MapNavigationOptions {
  readonly position?:'top-left'|'top-right'|'bottom-left'|'bottom-right';
  readonly buttons?:readonly MapNavigationButton[];readonly buttonSize?:number;readonly spacing?:number;
  readonly zoomFactor?:number;readonly wheelSensitivity?:number;
  /** Keep uncontrolled maps and insets at the same zoom, with independent panning. */
  readonly syncInsetZoom?:boolean;
  /** Optional maximum zoom multiplier per activation of a point cluster. */
  readonly maxClusterZoomFactor?:number;
  /** Duration in milliseconds for linear user navigation. Zero applies it immediately. */
  readonly transitionDuration?:number;
  readonly doubleClick?:'feature'|'zoom'|false;readonly keyboardPan?:'shift'|'always'|'never';readonly panStep?:number;
  /** Clamp interactive panning to flat geometry by default. Use none for free navigation. */
  readonly panBounds?:'map'|'none';
  /** Turn an orthographic globe with a single pointer. Other projections keep panning. */
  readonly drag?:'pan'|'rotate-globe';
  readonly labels?:Readonly<Partial<Record<MapNavigationButton,string>>>;
  /** Offsets in CSS pixels, measured inward from the selected corner. */
  readonly offsetX?:number;readonly offsetY?:number;
  readonly layout?:'horizontal'|'vertical';
  readonly style?:MapNavigationStyle;
}
export interface ResolvedMapNavigation {
  readonly position:NonNullable<MapNavigationOptions['position']>;readonly buttons:readonly MapNavigationButton[];
  readonly buttonSize:number;readonly spacing:number;readonly zoomFactor:number;readonly wheelSensitivity:number;
  readonly maxClusterZoomFactor?:number;
  readonly transitionDuration:number;
  readonly doubleClick:'feature'|'zoom'|false;readonly keyboardPan:'shift'|'always'|'never';readonly panStep:number;
  readonly panBounds:'map'|'none';
  readonly drag:'pan'|'rotate-globe';
  readonly labels:Readonly<Record<MapNavigationButton,string>>;
  readonly offsetX:number;readonly offsetY:number;
  readonly layout:'horizontal'|'vertical';
  readonly style:Readonly<MapNavigationStyle>;
}
export function resolveMapNavigation(options:MapNavigationOptions={}):MapResult<ResolvedMapNavigation>{
  const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_NAVIGATION',message,path:'options.navigation'}});
  if(!options||typeof options!=='object'||Array.isArray(options))return invalid('Expected navigation options.');
  if(![Object.prototype,null].includes(Object.getPrototypeOf(options))||Object.getOwnPropertyNames(options).some(key=>!('value' in Object.getOwnPropertyDescriptor(options,key)!)))return invalid('Navigation options must be plain data properties.');
  const panBounds=options.panBounds===undefined?'map':options.panBounds;
  if(panBounds!=='map'&&panBounds!=='none')return invalid('Unknown pan bounds mode.');
  const position=options.position??'bottom-right',doubleClick=options.doubleClick??'feature',keyboardPan=options.keyboardPan??'shift',drag=options.drag??'pan';
  if(!['top-left','top-right','bottom-left','bottom-right'].includes(position)||![false,'feature','zoom'].includes(doubleClick)||!['shift','always','never'].includes(keyboardPan)||!['pan','rotate-globe'].includes(drag))return invalid('Unknown navigation position or interaction mode.');
  const buttons=options.buttons??['zoomIn','zoomOut','reset'];
  if(!Array.isArray(buttons)||buttons.length>3||new Set(buttons).size!==buttons.length||buttons.some(button=>!['zoomIn','zoomOut','reset'].includes(button)))return invalid('Navigation buttons must be unique supported actions.');
  const values={buttonSize:options.buttonSize??44,spacing:options.spacing??14,zoomFactor:options.zoomFactor??1.5,wheelSensitivity:options.wheelSensitivity??.002,panStep:options.panStep??40};
  for(const [key,min,max] of [['buttonSize',32,80],['spacing',0,200],['zoomFactor',1.01,8],['wheelSensitivity',.00001,.1],['panStep',1,1000]] as const)if(!Number.isFinite(values[key])||values[key]<min||values[key]>max)return invalid('Navigation dimensions, sensitivity or zoom factor exceed their supported range.');
  const transitionDuration=options.transitionDuration??240;
  if(!Number.isFinite(transitionDuration)||transitionDuration<0||transitionDuration>1000)return invalid('Navigation transition duration must be between 0 and 1000 ms.');
  const maxClusterZoomFactor=options.maxClusterZoomFactor;
  if(options.syncInsetZoom!==undefined&&typeof options.syncInsetZoom!=='boolean')return invalid('Inset zoom synchronization must be a boolean.');
  if(maxClusterZoomFactor!==undefined&&(!Number.isFinite(maxClusterZoomFactor)||maxClusterZoomFactor<1.01))return invalid('Maximum cluster zoom factor must be finite and at least 1.01.');
  const defaults={zoomIn:'Acercar',zoomOut:'Alejar',reset:'Restablecer vista'};
  const labels={...defaults};
  if(options.labels!==undefined){
    if(!options.labels||typeof options.labels!=='object'||Array.isArray(options.labels))return invalid('Expected an object of navigation labels.');
    for(const key of Object.getOwnPropertyNames(options.labels)){
      const descriptor=Object.getOwnPropertyDescriptor(options.labels,key);
      if(!Object.hasOwn(defaults,key)||!descriptor||!('value' in descriptor)||typeof descriptor.value!=='string'||!descriptor.value||descriptor.value.length>200)return invalid('Navigation labels must be nonempty text of at most 200 characters.');
      labels[key as MapNavigationButton]=descriptor.value;
    }
  }
  const offsetX=options.offsetX??values.spacing,offsetY=options.offsetY??values.spacing,layout=options.layout??'horizontal';
  if(![offsetX,offsetY].every(offset=>Number.isFinite(offset)&&offset>=0&&offset<=200)||!['horizontal','vertical'].includes(layout))return invalid('Invalid navigation offset or layout.');
  const input=options.style;
  const style:{background?:string;color?:string;borderColor?:string;borderRadius?:number}={};
  if(input!==undefined){
    if(!input||typeof input!=='object'||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))return invalid('Expected a plain navigation style.');
    for(const field of Object.keys(input)){
      const descriptor=Object.getOwnPropertyDescriptor(input,field);
      if(!descriptor||!('value' in descriptor))return invalid('Navigation styles must use data properties.');
      const value=descriptor.value;
      if(value===undefined)continue;
      if(field==='borderRadius'&&Number.isFinite(value)&&value>=0&&value<=40){style.borderRadius=value;continue;}
      if((field==='background'||field==='color'||field==='borderColor')&&typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)){style[field]=value;continue;}
      return invalid('Unsupported navigation button style.');
    }
  }
  return {status:'ok',value:Object.freeze({...values,panBounds,maxClusterZoomFactor,transitionDuration,position,doubleClick,keyboardPan,drag,buttons:Object.freeze([...buttons]),labels:Object.freeze(labels),offsetX,offsetY,layout,style:Object.freeze(style)})};
}

/** Paint the existing controls without replacing focused buttons. */
export function paintMapNavigation(controls:HTMLElement,options:MapNavigationOptions|undefined,show:boolean,width:number,height:number):void {
  const resolved=resolveMapNavigation(options);
  if(resolved.status==='invalid')return;
  const settings=resolved.value;
  const groupSize=settings.buttonSize*settings.buttons.length+4*Math.max(0,settings.buttons.length-1);
  const horizontal=settings.layout==='horizontal'&&width>=groupSize||height<groupSize&&width>=height;
  const buttons=[...controls.querySelectorAll<HTMLButtonElement>('button')];
  const actions=['zoomIn','zoomOut','reset'] as const;
  for(const [i,button] of buttons.entries())if(!button.dataset.navigationAction)button.dataset.navigationAction=actions[i];
  const arranged=[...settings.buttons,...actions.filter(action=>!settings.buttons.includes(action))];
  const limit=(size:number,count:number)=>Math.max(0,size-settings.buttonSize*count-4*(count-1));
  const x=Math.min(settings.offsetX,limit(width,horizontal?settings.buttons.length:1));
  const y=Math.min(settings.offsetY,limit(height,horizontal?1:settings.buttons.length));
  controls.style.flexDirection=horizontal?'row':'column';
  controls.style.left=settings.position.endsWith('left')?x+'px':'auto';
  controls.style.right=settings.position.endsWith('right')?x+'px':'auto';
  controls.style.top=settings.position.startsWith('top')?y+'px':'auto';
  controls.style.bottom=settings.position.startsWith('bottom')?y+'px':'auto';
  const focused=controls.ownerDocument.activeElement as HTMLButtonElement|undefined;
  for(const [index,action] of arranged.entries()){
    const button=buttons.find(node=>node.dataset.navigationAction===action);
    if(!button)continue;
    if(controls.children[index]!==button)controls.insertBefore(button,controls.children[index]??null);
    button.hidden=!settings.buttons.includes(action);
    button.style.width=settings.buttonSize+'px';
    button.style.height=settings.buttonSize+'px';
    button.style.borderRadius=(settings.style.borderRadius??7)+'px';
    if(settings.style.background!==undefined)button.style.background=settings.style.background;
    if(settings.style.color!==undefined)button.style.color=settings.style.color;
    if(settings.style.borderColor!==undefined)button.style.borderColor=settings.style.borderColor;
    const english=/^en(?:-|$)/i.test(controls.closest?.('[lang]')?.getAttribute('lang')||controls.ownerDocument.documentElement.lang||'');
    const label=english&&!options?.labels?.[action]?{zoomIn:'Zoom in',zoomOut:'Zoom out',reset:'Reset view'}[action]:settings.labels[action];
    button.setAttribute('aria-label',label);
    button.title=label;
  }
  controls.hidden=!show||!settings.buttons.length;
  controls.style.display=controls.hidden?'none':'flex';
  if(focused&&buttons.includes(focused)&&!controls.hidden&&!focused.hidden&&controls.ownerDocument.activeElement!==focused)focused.focus({preventScroll:true});
}
