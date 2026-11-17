import type {MapResult} from '@neural-maps/core';
import type {TooltipContent,TooltipRichText,TooltipText,TooltipTextRun} from './types.js';

const MAX_CHARACTERS=65536,MAX_RUNS=2048,MAX_LINE_CHARACTERS=4000,MAX_LINE_RUNS=64;
class ContentError extends Error {
  constructor(readonly code:string,message:string){super(message);}
}
const invalid=(message:string):never=>{throw new ContentError('INVALID_TOOLTIP_CONTENT',message);};
const budget=(message:string):never=>{throw new ContentError('TOOLTIP_CONTENT_BUDGET',message);};
function fields(value:unknown,allowed:readonly string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return invalid('Expected plain structured tooltip text.');
  const keys=Reflect.ownKeys(value);if(keys.length>allowed.length||keys.some(key=>typeof key!=='string'||!allowed.includes(key)))return invalid('Unknown structured tooltip text fields.');
  const output:Record<string,unknown>=Object.create(null);
  for(const key of keys as string[]){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!('value'in descriptor))return invalid('Tooltip text accessors are not supported.');output[key]=descriptor.value;}
  return output;
}
function list(value:unknown,max:number):unknown[]{
  if(!Array.isArray(value))return invalid('Expected a tooltip text list.');const length=Object.getOwnPropertyDescriptor(value,'length')?.value;
  if(!Number.isInteger(length)||length<0)return invalid('Invalid tooltip text list.');if(length>max)return budget('The tooltip text list exceeds its item budget.');
  const output:unknown[]=[];for(let index=0;index<length;index++){const descriptor=Object.getOwnPropertyDescriptor(value,String(index));if(!descriptor||!('value'in descriptor))return invalid('Expected dense tooltip text lists without accessors.');output.push(descriptor.value);}return output;
}
/** Own a bounded snapshot before touching the active tooltip or any ARIA owner. */
export function readTooltipContent(input:unknown,shared=false):MapResult<string|TooltipContent>{
  try{
    if(typeof input==='string'){if(input.length>(shared?MAX_CHARACTERS:16000))return budget('The tooltip text exceeds its character budget.');return {status:'ok',value:input};}
    // Keep the legacy single-tooltip 128-lines-plus-title ceiling. Shared
    // content has always had a tighter aggregate limit across up to 257 lines.
    const characterLimit=shared?MAX_CHARACTERS:MAX_LINE_CHARACTERS*129;let characters=0,runs=0;
    function text(value:unknown):TooltipText{
      if(typeof value==='string'){if(value.length>MAX_LINE_CHARACTERS)return budget('A tooltip line exceeds its character budget.');characters+=value.length;if(characters>characterLimit)return budget('The structured tooltip exceeds its character budget.');return value;}
      const rich=fields(value,['runs']);let lineCharacters=0;
      const own=list(rich.runs,MAX_LINE_RUNS).map(value=>{
        if(++runs>MAX_RUNS)return budget('The structured tooltip exceeds its text run budget.');
        const run=fields(value,['text','color','fontSize','fontWeight','fontStyle']);
        if(typeof run.text!=='string')return invalid('Tooltip runs must contain text.');lineCharacters+=run.text.length;characters+=run.text.length;
        if(lineCharacters>MAX_LINE_CHARACTERS||characters>characterLimit)return budget('The structured tooltip exceeds its character budget.');
        if(run.color!==undefined&&(typeof run.color!=='string'||!/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(run.color)))return invalid('Tooltip run colors must be hexadecimal.');
        if(run.fontSize!==undefined&&(typeof run.fontSize!=='number'||!Number.isFinite(run.fontSize)||run.fontSize<6||run.fontSize>48))return invalid('Tooltip run font sizes must be between 6 and 48 pixels.');
        if(run.fontWeight!==undefined&&!['normal','bold'].includes(run.fontWeight as string)||run.fontStyle!==undefined&&!['normal','italic'].includes(run.fontStyle as string))return invalid('Invalid tooltip run emphasis.');
        return Object.freeze(run) as unknown as TooltipTextRun;
      });return Object.freeze({runs:Object.freeze(own)}) satisfies TooltipRichText;
    }
    const content=fields(input,['title','lines']),lines=list(content.lines,shared?257:128).map(text),title=content.title===undefined?undefined:text(content.title);
    return {status:'ok',value:Object.freeze({...(title===undefined?{}:{title}),lines:Object.freeze(lines)})};
  }catch(error){return {status:'invalid',diagnostic:{code:error instanceof ContentError?error.code:'INVALID_TOOLTIP_CONTENT',message:error instanceof ContentError?error.message:'Unable to read tooltip content.',path:'options.tooltip'}};}
}
function appendText(element:HTMLElement,text:TooltipText){
  if(typeof text==='string'){element.textContent=text;return;}
  for(const run of text.runs){
    const span=element.ownerDocument.createElement('span');span.textContent=run.text;
    if(run.color!==undefined)span.style.color=run.color;if(run.fontSize!==undefined)span.style.fontSize=run.fontSize+'px';
    if(run.fontWeight!==undefined)span.style.fontWeight=run.fontWeight;if(run.fontStyle!==undefined)span.style.fontStyle=run.fontStyle;
    element.append(span);
  }
}
/** Detached output contains only SDK-created elements and literal text nodes. */
export function tooltipContentFragment(document:Document,content:string|TooltipContent):DocumentFragment{
  const fragment=document.createDocumentFragment();if(typeof content==='string'){fragment.append(document.createTextNode(content));return fragment;}
  if(content.title!==undefined){const title=document.createElement('strong');title.style.display='block';appendText(title,content.title);fragment.append(title);}
  for(const line of content.lines){const row=document.createElement('div');appendText(row,line);fragment.append(row);}return fragment;
}
