import {stylePriority} from './style-priority.js';
import {queryMapItems} from '@neural-maps/core';
import type {MapFrame,MapQueryKind,MapQueryOptions,MapQueryResult,MapResult} from '@neural-maps/core';
import type {MapItemKind,MapOptions} from './types.js';
import {isOwnedSnapshot} from './snapshot.js';
export const mapInteractionCursors=Object.freeze(['auto','default','pointer','crosshair','grab','grabbing','move','help','not-allowed','wait','progress','zoom-in','zoom-out','cell','text','none'] as const);
export type MapInteractionCursor=typeof mapInteractionCursors[number];
export type MapInteractionCapability='tracking'|'tooltip'|'hover'|'selection';
export interface MapInteractionRule {readonly tracking?:boolean;readonly tooltip?:boolean;readonly hover?:boolean;readonly selection?:boolean;readonly cursor?:MapInteractionCursor;}
/** False flags are restrictive: a local true never overrides a global/group false. */
export interface MapInteractionOptions extends MapInteractionRule {
  readonly regions?:MapInteractionRule;readonly markers?:MapInteractionRule;readonly annotations?:MapInteractionRule;
  readonly layers?:Readonly<Record<string,MapInteractionRule>>;
}
export interface MapInteractionTarget {readonly kind:MapItemKind|'annotation';readonly layerId?:string;}
export interface ResolvedMapInteractionRule {readonly tracking:boolean;readonly tooltip:boolean;readonly hover:boolean;readonly selection:boolean;readonly cursor:MapInteractionCursor|undefined;}
const capabilities=Object.freeze(['tracking','tooltip','hover','selection'] as const),kinds:readonly MapQueryKind[]=Object.freeze(['region','area','tile','point','bubble','cluster','route','marker']);
const error=(message:string,path='options.interaction'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_MAP_INTERACTION',message,path}});
function record(value:unknown):Record<string,unknown>|undefined{if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return;const out:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in descriptor))return;out[key]=descriptor.value;}return out;}
function validRule(value:unknown):boolean{const input=record(value);return !!input&&Object.keys(input).every(key=>key==='cursor'?input.cursor===undefined||mapInteractionCursors.includes(input.cursor as MapInteractionCursor):capabilities.includes(key as MapInteractionCapability)&&(input[key]===undefined||typeof input[key]==='boolean'));}
export function validateMapInteraction(options:MapOptions):MapResult<true>{
  const value=options.interaction;if(value===undefined)return {status:'ok',value:true};const input=record(value);if(!input)return error('Expected plain interaction options without accessors.');
  for(const key of Object.keys(input)){if(capabilities.includes(key as MapInteractionCapability)){if(input[key]!==undefined&&typeof input[key]!=='boolean')return error('Interaction switches must be boolean.','options.interaction.'+key);}
    else if(key==='cursor'){if(input.cursor!==undefined&&!mapInteractionCursors.includes(input.cursor as MapInteractionCursor))return error('Expected a supported CSS cursor keyword.','options.interaction.cursor');}
    else if(['regions','markers','annotations'].includes(key)){if(input[key]!==undefined&&!validRule(input[key]))return error('Invalid interaction group rule.','options.interaction.'+key);}
    else if(key==='layers'){if(input.layers===undefined)continue;const layers=record(input.layers);if(!layers||Object.keys(layers).length>1000)return error('Expected at most 1000 original layer interaction rules.','options.interaction.layers');for(const [id,rule] of Object.entries(layers))if(!id.trim()||id.length>2048||!validRule(rule))return error('Layer rules require bounded original IDs and interaction switches.','options.interaction.layers.'+id);}
    else return error('Unknown interaction option.','options.interaction.'+key);
  }
  const shared=options.tooltip?.shared;
  if(shared&&typeof shared==='object'&&Array.isArray(shared.excludeLayers)&&(shared.kinds??kinds).some(kind=>kind!=='region'&&kind!=='marker'&&mapInteractionRule(value,{kind}).tooltip)){
    const combined=new Set([...shared.excludeLayers,...Object.keys(value.layers??{}).filter(layerId=>!mapInteractionRule(value,{kind:'point',layerId}).tooltip)]);
    if(combined.size>1000)return error('Combined shared-tooltip and policy exclusions exceed the 1000-layer query budget.','options.tooltip.shared.excludeLayers');
  }
  return {status:'ok',value:true};
}
/** Internal hot path: options have already passed planWebMap validation. */
export function mapInteractionRule(input:MapInteractionOptions|undefined,target?:MapInteractionTarget):ResolvedMapInteractionRule{
  const group=target?.kind==='region'?input?.regions:target?.kind==='marker'?input?.markers:target?.kind==='annotation'?input?.annotations:undefined;
  const layer=target?.layerId===undefined||!input?.layers||!Object.hasOwn(input.layers,target.layerId)?undefined:input.layers[target.layerId],tracking=input?.tracking!==false&&group?.tracking!==false&&layer?.tracking!==false;
  return Object.freeze({tracking,tooltip:tracking&&input?.tooltip!==false&&group?.tooltip!==false&&layer?.tooltip!==false,hover:tracking&&input?.hover!==false&&group?.hover!==false&&layer?.hover!==false,selection:tracking&&input?.selection!==false&&group?.selection!==false&&layer?.selection!==false,cursor:layer?.cursor??group?.cursor??input?.cursor});
}
export function resolveMapInteraction(input:MapInteractionOptions|undefined,target?:MapInteractionTarget):MapResult<ResolvedMapInteractionRule>{const validated=validateMapInteraction({interaction:input});return validated.status==='invalid'?validated:{status:'ok',value:mapInteractionRule(input,target)};}
const exclusionCaches=new WeakMap<object,Partial<Record<MapInteractionCapability,readonly string[]>>>();
function exclusions(input:MapInteractionOptions,capability:MapInteractionCapability):readonly string[]{let cache=isOwnedSnapshot(input)?exclusionCaches.get(input):undefined;const existing=cache?.[capability];if(existing)return existing;const result=Object.freeze(Object.keys(input.layers??{}).filter(layerId=>!mapInteractionRule(input,{kind:'point',layerId})[capability]));if(isOwnedSnapshot(input)){cache??={};cache[capability]=result;exclusionCaches.set(input,cache);}return result;}
/** Filter before Core applies maxItems; Core queries themselves remain policy independent. */
export function queryInteractionItems(frame:MapFrame,x:number,y:number,query:MapQueryOptions,input:MapInteractionOptions|undefined,capability:MapInteractionCapability):MapResult<MapQueryResult>{
  if(input===undefined)return queryMapItems(frame,x,y,query);
  if(query.kinds!==undefined&&!Array.isArray(query.kinds)||query.excludeLayers!==undefined&&!Array.isArray(query.excludeLayers))return queryMapItems(frame,x,y,query);
  if(query.excludeLayers!==undefined&&(query.excludeLayers.length>1000||new Set(query.excludeLayers).size!==query.excludeLayers.length||query.excludeLayers.some(id=>typeof id!=='string'||!id.trim()||id.length>2048)))return queryMapItems(frame,x,y,query);
  const allowed=(query.kinds??kinds).filter(kind=>!kinds.includes(kind)||mapInteractionRule(input,{kind})[capability]);
  const excluded=allowed.some(kind=>kind!=='region'&&kind!=='marker')?Object.freeze([...new Set([...(query.excludeLayers??[]),...exclusions(input,capability)])]):query.excludeLayers;
  return queryMapItems(frame,x,y,{...query,kinds:allowed,...(excluded===undefined?{}:{excludeLayers:excluded})});
}
interface CursorStyle {readonly value:string;readonly priority:string;}
/** A single property lease. Only matching values and priorities are restored. */
export function interactionCursor(element:HTMLElement){
  let base:CursorStyle|undefined,last:CursorStyle|undefined;
  const current=():CursorStyle=>({value:element.style.getPropertyValue('cursor')??'',priority:stylePriority(element.style, 'cursor')??''});
  const same=(a:CursorStyle,b:CursorStyle)=>a.value===b.value&&a.priority===b.priority;
  return {set(value:MapInteractionCursor){const before=current();if(!base||!last||!same(before,last))base=before;const next={value,priority:base.priority};if(!same(before,next))element.style.setProperty('cursor',value,next.priority);last=next;},release(){if(base&&last&&same(current(),last)){if(base.value)element.style.setProperty('cursor',base.value,base.priority);else element.style.removeProperty('cursor');}base=undefined;last=undefined;}};
}
