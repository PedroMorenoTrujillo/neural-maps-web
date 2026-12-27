import {mapItemStyleMarkup} from './item-appearance-svg.js';

// Closed vocabulary for the engine's own serialized fragments. No parser sinks,
// Trusted Types policy or eval. Composition uses a stricter, inert SVG reader.
const svgTags = new Set('svg g path circle ellipse rect polygon polyline line defs clipPath pattern linearGradient radialGradient stop title desc text textPath tspan image use a marker mask'.split(' '));
const htmlTags = new Set('div section label input span button small'.split(' '));
const entities: Record<string,string> = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
function decode(value:string):string{
  if(!value.includes('&'))return value;
  if(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/.test(value))throw Error('Unsupported XML entity.');
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,(_,key:string)=>{
    if(key[0]!=='#')return entities[key]!;
    const code=key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    if(!code||code>=0xd800&&code<=0xdfff)throw Error('Invalid XML character.');
    return String.fromCodePoint(code);
  });
}
const ns = 'http://www.w3.org/2000/svg';

export interface FragmentWriter {
  open(name:string, attributes:Record<string,string>, svg:boolean):void;
  close():void;
  text(value:string):void;
  comment?(value:string):void;
  itemStyle?():void;
}

/** The serializer uses quoted attributes, five XML entities and explicit
 * close tags (including void controls). Reject malformed output atomically. */
export function visitFragment(markup:string, inSvg:boolean, writer:FragmentWriter):void {
  const stack:string[]=[];
  let svgDepth=inSvg?1:0;
  let itemStyle=writer.itemStyle;
  const tag = /<([a-zA-Z][\w-]*)/y;
  const attribute = /\s+([:\w-]+)(?:\s*=\s*(?:"([^"<]*)"|'([^'<]*)'))?/y;
  const end = /\s*(\/?)>/y;
  const invalid = ():never=>{throw Error('Invalid map render fragment.');};
  for(let i=0;i<markup.length;){
    if(markup[i]!=='<'){
      const next=markup.indexOf('<',i),stop=next<0?markup.length:next;
      writer.text(decode(markup.slice(i,stop)));i=stop;continue;
    }
    if(markup.startsWith('<!--',i)){
      const stop=markup.indexOf('-->',i+4);
      if(stop<0||markup.slice(i+4,stop).includes('--'))invalid();
      writer.comment?.(markup.slice(i+4,stop));i=stop+3;continue;
    }
    if(markup[i+1]==='/'){
      const name=stack.pop();
      if(!name||!markup.startsWith('</'+name+'>',i))return invalid();
      i+=name.length+3;
      if(name==='svg')svgDepth--;
      writer.close();continue;
    }
    // Only the framework fallback consumes the engine's exact, constant sheet.
    // Never accept general style elements or copy caller-supplied CSS.
    if(itemStyle&&stack.length===1&&stack[0]==='svg'&&markup.startsWith(mapItemStyleMarkup,i)){
      itemStyle();itemStyle=undefined;i+=mapItemStyleMarkup.length;continue;
    }
    tag.lastIndex=i;
    const name=tag.exec(markup)?.[1];
    if(!name)return invalid();
    if(name==='svg')svgDepth++;
    if(!(svgDepth?svgTags:htmlTags).has(name))invalid();
    const attrs:Record<string,string>=Object.create(null);
    i=tag.lastIndex;
    for(;;){
      attribute.lastIndex=i;
      const match=attribute.exec(markup);
      if(!match)break;
      const key=match[1]!;
      if(Object.hasOwn(attrs,key)||/^on|^(?:src|srcdoc|innerHTML|dangerouslySetInnerHTML|__proto__|ref|key)$/i.test(key) ||
        (match[2]===undefined&&match[3]===undefined&&key!=='disabled'&&key!=='checked'))invalid();
      const value=decode(match[2]??match[3]??'');
      if(/^(?:xlink:)?href$/i.test(key) && !(value.startsWith('#') ||
        (name==='image'&&!/^(?:[a-z][\w+.-]*:|\/\/)|[\s\\\u0000-\u001f]/i.test(value)) ||
        (name==='image'&&/^(?:https?:\/\/|blob:|data:image\/(?:png|webp|jpeg|gif);base64,)/i.test(value)) ||
        (name==='a'&&/^https?:\/\//i.test(value))))invalid();
      attrs[key]=value;i=attribute.lastIndex;
    }
    end.lastIndex=i;
    const finish=end.exec(markup);
    if(!finish)return invalid();
    i=end.lastIndex;
    writer.open(name,attrs,!!svgDepth);
    if(finish[1]){
      if(name==='svg')svgDepth--;
      writer.close();
    }else {if(stack.length>=256)invalid();stack.push(name);}
  }
  if(stack.length)invalid();
}

// Unlike live map fragments these SVG miniatures come from external owners.
// Reject resource nodes and nonlocal references before creating any element.
// The composition module additionally validates styles, dimensions and IDs.
export function readVectorRoot(document:Document,input:string,tags:ReadonlySet<string>):SVGSVGElement|undefined {
  const inert=document.implementation?.createDocument?.(ns,'svg',null)??document;
  const fragment=inert.createDocumentFragment();
  let parent:Node=fragment,count=0;
  try{
    visitFragment(input,true,{
      open(name,attrs){
        if(!tags.has(name)||++count>50000)throw Error('Unsupported vector element.');
        const node=inert.createElementNS(ns,name);
        for(const key in attrs){
          const value=attrs[key]!;
          if(/href$/i.test(key)&&!value.startsWith('#'))throw Error('Nonlocal vector reference.');
          node.setAttribute(key,value);
        }
        parent.appendChild(node);parent=node;
      },
      close(){parent=parent.parentNode!;},
      text(value){
        if(parent===fragment&&value.trim())throw Error('Unexpected text outside SVG.');
        if(parent!==fragment)parent.appendChild(inert.createTextNode(value));
      },
    });
    if(fragment.childElementCount===1&&fragment.firstElementChild?.localName==='svg')
      return fragment.firstElementChild as SVGSVGElement;
  }catch{return;}
  return;
}

export function replaceMapContent(target:Element, markup:string):void {
  const document=target.ownerDocument;
  const fragment=document.createDocumentFragment();
  let parent:Node=fragment;
  visitFragment(markup,target.namespaceURI===ns,{
    open(name,attrs,svg){
      const node=svg?document.createElementNS(ns,name):document.createElement(name);
      for(const key in attrs)node.setAttribute(key,attrs[key]!);
      parent.appendChild(node);parent=node;
    },
    close(){parent=parent.parentNode!;},
    text(value){parent.appendChild(document.createTextNode(value));},
    comment(value){parent.appendChild(document.createComment(value));},
  });
  target.replaceChildren(fragment);
}
