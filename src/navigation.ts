import type {MapResult} from '@neural-maps/core';
export type MapNavigationButton='zoomIn'|'zoomOut'|'reset';
export interface MapNavigationOptions {
  readonly position?:'top-left'|'top-right'|'bottom-left'|'bottom-right';
  readonly buttons?:readonly MapNavigationButton[];readonly buttonSize?:number;readonly spacing?:number;
  readonly zoomFactor?:number;readonly wheelSensitivity?:number;
  readonly doubleClick?:'feature'|'zoom'|false;readonly keyboardPan?:'shift'|'always'|'never';readonly panStep?:number;
  readonly labels?:Readonly<Partial<Record<MapNavigationButton,string>>>;
}
export interface ResolvedMapNavigation {
  readonly position:NonNullable<MapNavigationOptions['position']>;readonly buttons:readonly MapNavigationButton[];
  readonly buttonSize:number;readonly spacing:number;readonly zoomFactor:number;readonly wheelSensitivity:number;
  readonly doubleClick:'feature'|'zoom'|false;readonly keyboardPan:'shift'|'always'|'never';readonly panStep:number;
  readonly labels:Readonly<Record<MapNavigationButton,string>>;
}
export function resolveMapNavigation(options:MapNavigationOptions={}):MapResult<ResolvedMapNavigation>{
  const invalid=(message:string):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_NAVIGATION',message,path:'options.navigation'}});
  if(!options||typeof options!=='object'||Array.isArray(options))return invalid('Expected navigation options.');
  const position=options.position??'bottom-right',doubleClick=options.doubleClick??'feature',keyboardPan=options.keyboardPan??'shift';
  if(!['top-left','top-right','bottom-left','bottom-right'].includes(position)||![false,'feature','zoom'].includes(doubleClick)||!['shift','always','never'].includes(keyboardPan))return invalid('Unknown navigation position or interaction mode.');
  const buttons=options.buttons??['zoomIn','zoomOut','reset'];
  if(!Array.isArray(buttons)||buttons.length>3||new Set(buttons).size!==buttons.length||buttons.some(button=>!['zoomIn','zoomOut','reset'].includes(button)))return invalid('Navigation buttons must be unique supported actions.');
  const values={buttonSize:options.buttonSize??44,spacing:options.spacing??14,zoomFactor:options.zoomFactor??1.5,wheelSensitivity:options.wheelSensitivity??.002,panStep:options.panStep??40};
  for(const [key,min,max] of [['buttonSize',32,80],['spacing',0,200],['zoomFactor',1.01,8],['wheelSensitivity',.00001,.1],['panStep',1,1000]] as const)if(!Number.isFinite(values[key])||values[key]<min||values[key]>max)return invalid('Navigation dimensions, sensitivity or zoom factor exceed their supported range.');
  const defaults={zoomIn:'Acercar',zoomOut:'Alejar',reset:'Restablecer vista'};
  if(options.labels!==undefined&&(!options.labels||typeof options.labels!=='object'||Array.isArray(options.labels)||Object.entries(options.labels).some(([key,value])=>!(key in defaults)||typeof value!=='string'||!value||value.length>200)))return invalid('Navigation labels must be nonempty text of at most 200 characters.');
  return {status:'ok',value:Object.freeze({...values,position,doubleClick,keyboardPan,buttons:Object.freeze([...buttons]),labels:Object.freeze({...defaults,...options.labels})})};
}
