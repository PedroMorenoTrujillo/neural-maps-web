import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {bindMapCallbacks,equivalentMapOptions,mapFallback} from '../dist/entries/adapter.js';
import {replaceMapContent,readVectorRoot,visitFragment} from '../dist/render-fragment.js';
import {createMap,prepareMap} from '../dist/index.js';

const source={title:'Demo',license:'MIT',url:'local:',version:'1',attribution:'Demo'};
const data=prepareMap({type:'FeatureCollection',features:['W','E'].map((id,i)=>({
  type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[i,0],[i+1,0],[i+1,1],[i,1],[i,0]]]}
}))},{source}).value;
test('adapter options ignore callback churn but preserve removed keys, callbacks, handles and real changes',()=>{
 const first={height:320,appearance:{background:'#fff'},onSelect:()=>{}};
 assert(equivalentMapOptions(first,{appearance:{background:'#fff'},height:320}));
 assert(!equivalentMapOptions(first,{height:320}));
 assert(!equivalentMapOptions(first,{...first,height:321}));
 assert(!equivalentMapOptions({tooltip:{formatter:()=>0}},{tooltip:{formatter:()=>0}}));
 assert(!equivalentMapOptions({data:[{value:1}]},{data:[{value:2}]}));
 const cyc={};cyc.next=cyc;assert(!equivalentMapOptions(cyc,{next:{}}));
 let reads=0;
 assert(!equivalentMapOptions({get height(){reads++;return 1}},{height:1}));
 assert.equal(reads,0);
});
test('isolate both error channels, preserve false on clusters and refresh callback-only changes',()=>{
 const log=[];
 const opts={onSelect:()=>log.push('first'),onEventError:e=>log.push(e.code),onClusterSelect:()=>{log.push('cluster');return true}};
 const props={onFeatureSelect:()=>{throw Error('test')},onEventError:()=>{throw Error('observer')},onClusterSelect:()=>false};
 const {bound,refresh}=bindMapCallbacks(opts,()=>props,false);
 assert.equal(bound.onAnnotationSelect,undefined);
 bound.onSelect();refresh({...opts,onSelect:()=>log.push('second')});bound.onSelect();
 assert.equal(bound.onClusterSelect({}),false);
 assert.deepEqual(log,['EVENT_LISTENER_FAILED','first','EVENT_LISTENER_FAILED','second','cluster']);
});
test('fragment assembly avoids HTML sinks, decodes text once and rejects unexpected nodes atomically',()=>{
 const {document}=parseHTML('<html><body><main></main></body></html>');
 const host=document.querySelector('main');
 Object.defineProperty(host,'innerHTML',{set(){throw Error('HTML sink')}});
 replaceMapContent(host,'<svg><title>&lt;literal&gt; &amp;amp;</title><path d="M0 0"/></svg>');
 assert.equal(host.querySelector('title').textContent,'<literal> &amp;');
 const original=host.firstChild;
 for(const x of ['<svg><script/></svg>','<svg onload="invalid"/>','<svg><path></svg>','<svg><image href="invalid:asset"/></svg>']){
   assert.throws(()=>replaceMapContent(host,x));assert.equal(host.firstChild,original);
 }
 const tags=new Set(['svg','g','path','use']);
 assert.equal(readVectorRoot(document,'<svg><image href="https://invalid.example"/></svg>',tags),undefined);
 assert.equal(readVectorRoot(document,'<svg><g id="a" id="b"/></svg>',tags),undefined);
});
test('responsive static SVG keeps a stable height and leaves user content untouched',()=>{
 const title='Text <district> & url(#nm-map-1-text)';
 const make=id=>mapFallback(data,{title,height:320},id,(tag,attrs,children)=>({tag,attrs,children}));
 const one=make('one');
 assert.match(one.attrs.style,/height:320px/);
 assert.equal(one.attrs['aria-label'],title);
 assert.deepEqual(one,make('one'));assert.notDeepEqual(one,make('two'));
});
test('keyboard selects once, retains state on control release, and follows language and custom labels',()=>{
 const {document,window}=parseHTML('<html lang="en"><body><main></main></body></html>');
 const host=document.querySelector('main'),calls=[];
 const map=createMap(host,data,{onSelect:d=>calls.push(d?.id)}).value;
 const surface=host.querySelector('.nm-map-surface');
 assert.match(surface.getAttribute('aria-label'),/Interactive map/);
 assert.equal(host.querySelector('button').title,'Zoom in');
 for(const key of ['ArrowLeft','Enter'])surface.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key}));
 assert.deepEqual(calls,['E']);
 host.setAttribute('lang','es');
 map.update(data,{selectedId:'W',navigation:{labels:{reset:'Inicio'}}});
 assert.match(surface.getAttribute('aria-label'),/Mapa interactivo/);
 assert.equal(host.querySelector('[data-navigation-action="reset"]').title,'Inicio');
 map.update(data,{});assert.equal(map.captureState().selectedId,'W');
 map.update(data,{selectedId:null});assert.equal(map.captureState().selectedId,null);
 map.destroy();
});
test('SSR preserves only the built-in item appearance stylesheet and the dimming variable',async()=>{
 const {mapItemPaintCss,mapItemStyleMarkup}=await import('../dist/item-appearance-svg.js');
 const make=options=>mapFallback(data,options,'appearance',(tag,attrs,children)=>({tag,attrs,children}));
 let styles=0;
 const writer={open(){},close(){},text(){},itemStyle(){styles++;}};
 for(const markup of [mapItemStyleMarkup,'<svg><g>'+mapItemStyleMarkup+'</g></svg>',
   '<svg>'+mapItemStyleMarkup.replace('</style>','a{color:red}</style>')+'</svg>']){
   assert.throws(()=>visitFragment(markup,true,writer));
 }
 assert.equal(styles,0);
 assert.throws(()=>visitFragment('<svg>'+mapItemStyleMarkup.repeat(2)+'</svg>',true,writer));
 assert.equal(styles,1);
 const title='<style data-map-item-style="">body{color:red}</style>';
 const rendered=make({title,selectedId:'W',itemAppearance:{inactiveWhen:'selection',inactiveOpacity:.42}});
 assert.equal(rendered.attrs['aria-label'],title);
 assert.match(rendered.attrs.style,/--nm-item-dim-opacity:0\.42/);
 assert.equal(rendered.attrs['data-map-item-dim'],'');
 assert.deepEqual(rendered.children.filter(c=>c.tag==='style').map(c=>[c.attrs['data-map-item-style'],c.children]),[['',[mapItemPaintCss]]]);
 assert.equal(make({}).children.some(c=>c.tag==='style'),false);
 const {document}=parseHTML('<html><body><main></main></body></html>');
 const host=document.querySelector('main');
 for(const css of [mapItemPaintCss,'body{color:red}',mapItemPaintCss+'a{color:red}']){
   const markup='<svg><style data-map-item-style="">'+css+'</style></svg>';
   assert.throws(()=>replaceMapContent(host,markup));
   assert.equal(readVectorRoot(document,markup,new Set(['svg','style'])),undefined);
 }
});
test('framework SVG accepts only the fixed item CSS for every appearance scope, state and paint kind',async()=>{
 const {mapItemPaintCss}=await import('../dist/item-appearance-svg.js');
 const make=itemAppearance=>mapFallback(data,{itemAppearance},'appearance',(tag,attrs,children)=>({tag,attrs,children}));
 const paint={fill:'#123456',states:{hover:{stroke:'#113355'},selected:{strokeWidth:2},inactive:{opacity:.35}}};
 const cases=[
   ...['point','bubble','cluster','route','marker','tile'].map(kind=>({kinds:{[kind]:paint}})),
   ...['hover','selection','both'].map(inactiveWhen=>({inactiveWhen,inactiveOpacity:0})),
   {classes:{active:paint},markerClasses:{station:'active'}},
   {layers:{stops:{style:paint,classes:{active:paint},classNames:{station:'active'},items:{station:paint}}}}
 ];
 for(const appearance of cases){
   const svg=make(appearance);
   assert.equal(svg?.tag,'svg',JSON.stringify(appearance));
   assert.deepEqual(svg.children.filter(node=>node.tag==='style').map(node=>node.children),[[mapItemPaintCss]]);
 }
 for(const fill of ['red;}body{color:red','</style><script>bad()</script>','url(https://invalid.example/a)','@import "x"']){
   assert.equal(make({kinds:{point:{fill}}}),undefined);
   assert.equal(make({layers:{points:{items:{station:{states:{selected:{fill}}}}}}}),undefined);
 }
});
test('the trusted SVG style token cannot be extended, duplicated, nested or used by other consumers',async()=>{
 const {mapItemStyleMarkup:sheet}=await import('../dist/item-appearance-svg.js');
 const writer={open(){},close(){},text(){},itemStyle(){}};
 for(const content of [sheet.replace('style ','style nonce="x" '),sheet.replace('style ','style media="print" '),
    sheet.replace('data-map-item-style=""',''),sheet.replace('</style>','@import "x";</style>'),
    sheet.replace('</style>','</style><style>body{color:red}</style>'),sheet+sheet,'<svg>'+sheet+'</svg>']){
   assert.throws(()=>visitFragment('<svg>'+content+'</svg>',true,writer),/Invalid map render fragment/);
 }
});
