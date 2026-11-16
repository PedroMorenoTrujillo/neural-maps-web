import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {createMapCatalog} from '@neural-maps/core';
import {createMapCatalogLoader} from '../dist/catalog.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},hash=bytes=>createHash('sha256').update(bytes).digest('hex'),digest=async bytes=>hash(bytes);
const geometry=(id='original',coordinate=[0,0])=>({type:'FeatureCollection',features:[{type:'Feature',id,properties:{name:'Source name'},geometry:{type:'Point',coordinates:coordinate}}]});
function asset(id='a',input=geometry(),patch={}){const bytes=input instanceof Uint8Array?input:new TextEncoder().encode(JSON.stringify(input));return {bytes,entry:{id,title:id,format:'geojson',source:{title:'Source',url:'https://example.org/source',version:'pinned-1',license:'Test',attribution:'Credit'},urls:[id+'.json'],sha256:hash(bytes),bytes:bytes.length,count:{features:1,positions:1},resolution:'Original',coordinateSpace:'geographic',bounds:[-1,-1,1,1],...patch}};}
const catalogue=(...assets)=>ok(createMapCatalog(assets.map(a=>a.entry)));
const response=bytes=>new Response(bytes,{status:200});
const loader=(assets,options={})=>ok(createMapCatalogLoader(catalogue(...assets),{digest,...options}));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {resolve,reject,promise};};

test('loader is lazy, explicitly resolves URLs, verifies bytes and preserves metadata without freezing callback options',async()=>{
 const a=asset();let calls=0,observed,signal;const options={fetch:async(url,init)=>{calls++;observed=url;signal=init.signal;return response(a.bytes);},baseURL:'https://example.org/maps/'};const l=loader([a],options);assert.equal(calls,0);assert.equal(l.getState().loading,false);assert(!Object.isFrozen(options));const map=ok(await l.load('a'));assert.equal(calls,1);assert.equal(observed,'https://example.org/maps/a.json');assert.equal(map.source.version,'pinned-1');assert.equal(map.features[0].id,'original');assert.equal(map.features[0].name,'Source name');assert.deepEqual(map.features[0].geometry.coordinates,[0,0]);assert(Object.isFrozen(map));assert(signal.aborted);assert.equal(l.getState().cachedMaps,1);assert.equal(l.getState().cachedBytes,a.bytes.length);assert.equal(l.getState().loading,false);assert.equal(ok(await l.load('a')),map);assert.equal(calls,1);assert.equal((await l.load('missing')).diagnostic.code,'CATALOG_MAP_NOT_FOUND');assert.equal(calls,1);l.clear();assert.equal(l.getState().cachedMaps,0);assert.equal(l.getState().cachedBytes,0);await l.load('a');assert.equal(calls,2);
});
test('default WebCrypto and injected digest operate on the exact UTF-8 payload',async()=>{
 const a=asset('accented',geometry('ñ'));const l=ok(createMapCatalogLoader(catalogue(a),{fetch:async()=>response(a.bytes)}));assert.equal(ok(await l.load('accented')).features[0].id,'ñ');let observed;const injected=loader([a],{fetch:async()=>response(a.bytes),digest:async bytes=>{observed=bytes;return hash(bytes).toUpperCase();}});await injected.load('accented');assert.deepEqual(observed,a.bytes);
});
test('hash, length, malformed JSON/UTF8, format and counts fail transactionally before caching',async()=>{
 const a=asset();const changed=a.bytes.slice();changed[changed.indexOf(48)]=49;
 assert.equal((await loader([a],{fetch:async()=>response(changed)}).load('a')).diagnostic.code,'CATALOG_HASH_MISMATCH');
 for(const bytes of [a.bytes.slice(1),new Uint8Array([...a.bytes,32])]){let digests=0;const l=loader([a],{fetch:async()=>response(bytes),digest:async b=>{digests++;return hash(b);}});assert.equal((await l.load('a')).diagnostic.code,'CATALOG_BYTE_MISMATCH');assert.equal(digests,0);assert.equal(l.getState().cachedMaps,0);}
 for(const bytes of [new TextEncoder().encode('{malformed json'),new Uint8Array([0xff,0xfe])]){const bad=asset('bad',bytes);assert.equal((await loader([bad],{fetch:async()=>response(bad.bytes)}).load('bad')).diagnostic.code,'CATALOG_JSON_ERROR');}
 const wrong=asset('wrong',{type:'Topology',objects:{},arcs:[]});assert.equal((await loader([wrong],{fetch:async()=>response(wrong.bytes)}).load('wrong')).diagnostic.code,'CATALOG_FORMAT_MISMATCH');
 const count=asset('count',geometry(),{count:{features:2,positions:1}}),l=loader([count],{fetch:async()=>response(count.bytes)});assert.equal((await l.load('count')).diagnostic.code,'CATALOG_COUNT_MISMATCH');assert.equal(l.getState().cachedMaps,0);
});
test('byte/feature/vertex budgets reject pinned assets before fetch, and stream overruns stop reading',async()=>{
 const a=asset();for(const budget of [{maxBytes:1},{maxVertices:1},{maxFeatures:1}]){const large=asset('large',geometry(),{count:{features:2,positions:2}});let calls=0;const l=loader([large],{...budget,fetch:async()=>{calls++;return response(large.bytes);}});assert.equal((await l.load('large')).diagnostic.code,'CATALOG_LOAD_BUDGET');assert.equal(calls,0);}
 let cancelled=false;const stream=new ReadableStream({start(c){c.enqueue(a.bytes);c.enqueue(new Uint8Array([32]));},cancel(){cancelled=true;}});const l=loader([a],{fetch:async()=>new Response(stream)});assert.equal((await l.load('a')).diagnostic.code,'CATALOG_BYTE_MISMATCH');assert(cancelled);assert.equal(l.getState().cachedMaps,0);
 const h=loader([a],{fetch:async()=>new Response(a.bytes,{headers:{'content-length':'999999999'}})});assert.equal((await h.load('a')).diagnostic.code,'CATALOG_LOAD_BUDGET');
});
test('latest wins even when an injected fetch ignores AbortSignal; stale results never enter the cache',async()=>{
 const a=asset('a'),b=asset('b',geometry('b',[1,1])),pending=deferred();let signal;const l=loader([a,b],{fetch:async(url,init)=>{if(url==='a.json'){signal=init.signal;return pending.promise;}return response(b.bytes);}});const old=l.load('a');assert.equal(l.getState().id,'a');const newer=ok(await l.load('b'));assert.equal(newer.features[0].id,'b');assert(signal.aborted);assert.equal((await old).diagnostic.code,'CATALOG_LOAD_CANCELLED');pending.resolve(response(a.bytes));assert.equal(l.getState().cachedMaps,1);assert.equal(l.getState().cachedBytes,b.bytes.length);assert.equal(l.getState().loading,false);
});
test('external abort, cancel, digest races and destroy cannot publish stale geometry',async()=>{
 const a=asset();const prior=new AbortController();prior.abort();let calls=0;const l=loader([a],{fetch:async()=>{calls++;return response(a.bytes);}});assert.equal((await l.load('a',{signal:prior.signal})).diagnostic.code,'CATALOG_LOAD_CANCELLED');assert.equal(calls,0);
 const hashPending=deferred(),hashStarted=deferred();const r=loader([a],{fetch:async()=>response(a.bytes),digest:async()=>{hashStarted.resolve();return hashPending.promise;}});const loading=r.load('a');await hashStarted.promise;r.cancel();assert.equal((await loading).diagnostic.code,'CATALOG_LOAD_CANCELLED');hashPending.resolve(a.entry.sha256);assert.equal(r.getState().cachedMaps,0);
 const fetchPending=deferred(),external=new AbortController(),s=loader([a],{fetch:async()=>fetchPending.promise});const waiting=s.load('a',{signal:external.signal});external.abort();assert.equal((await waiting).diagnostic.code,'CATALOG_LOAD_CANCELLED');fetchPending.resolve(response(a.bytes));
 const d=loader([a],{fetch:async()=>response(a.bytes)});ok(await d.load('a'));d.destroy();d.destroy();assert.equal(d.getState().destroyed,true);assert.equal(d.getState().cachedMaps,0);assert.equal((await d.load('a')).diagnostic.code,'CATALOG_LOADER_DESTROYED');
});
test('bounded LRU caches use pinned raw-byte accounting and versions remain catalog-local',async()=>{
 const a=asset('a'),b=asset('b'),c=asset('c');let calls=0;const assets=new Map([a,b,c].map(v=>[v.entry.id+'.json',v]));const l=loader([a,b,c],{maxCachedMaps:2,fetch:async url=>{calls++;return response(assets.get(url).bytes);}});await l.load('a');await l.load('b');await l.load('a');await l.load('c');assert.equal(calls,3);await l.load('b');assert.equal(calls,4);assert.equal(l.getState().cachedMaps,2);
 for(const options of [{maxCachedMaps:0},{maxCacheBytes:a.bytes.length-1}]){const no=loader([a],{...options,fetch:async()=>response(a.bytes)});await no.load('a');assert.equal(no.getState().cachedMaps,0);}
 const versioned=asset('a',geometry('updated'),{source:{...a.entry.source,version:'pinned-2'}}),v=loader([versioned],{fetch:async()=>response(versioned.bytes)});assert.equal(ok(await v.load('a')).source.version,'pinned-2');
});
test('mirror selection is explicit; HTTP/network errors redact transport details and never try another URL',async()=>{
 const a=asset('a',geometry(),{urls:['a.json','verified-mirror.json']});let calls=[];const l=loader([a],{fetch:async url=>{calls.push(url);return new Response(null,{status:404});}});assert.equal((await l.load('a')).diagnostic.code,'CATALOG_HTTP_ERROR');assert.deepEqual(calls,['a.json']);assert.equal((await l.load('a',{urlIndex:1})).status,'invalid');assert.deepEqual(calls,['a.json','verified-mirror.json']);assert.equal((await l.load('a',{urlIndex:2})).diagnostic.code,'INVALID_CATALOG_LOAD');
 const error=await loader([a],{fetch:async()=>{throw Error('secret token transport');}}).load('a');assert.equal(error.diagnostic.code,'CATALOG_LOAD_ERROR');assert(!JSON.stringify(error).includes('secret'));
});
test('planar sources stay planar and inset IDs must reference original source features',async()=>{
 const p=asset('planar',geometry('unit',[1000,2000]),{coordinateSpace:'planar',bounds:[500,1500,1500,2500]});const map=ok(await loader([p],{fetch:async()=>response(p.bytes)}).load('planar'));assert.equal(map.coordinateSpace,'planar');assert.deepEqual(map.features[0].geometry.coordinates,[1000,2000]);
 const bad=asset('bad',geometry(),{insets:[{id:'fake',featureIds:['absent'],viewport:{x:0,y:0,width:10,height:10}}]});assert.equal((await loader([bad],{fetch:async()=>response(bad.bytes)}).load('bad')).diagnostic.code,'CATALOG_INSET_ID_MISMATCH');
});
test('configuration rejects malformed budgets, callbacks, base URLs, settings and nonprepared catalogs',async()=>{
 const a=asset(),c=catalogue(a);for(const options of [null,[],{maxBytes:0},{maxCachedMaps:-1},{maxCacheBytes:Infinity},{fetch:3},{digest:'hash'},{baseURL:'javascript:bad'},{baseURL:'https://user:pass@example.org/'}])assert.equal(createMapCatalogLoader(c,options).status,'invalid');assert.equal(createMapCatalogLoader({...c}).diagnostic.code,'UNPREPARED_CATALOG');const l=loader([a]);for(const settings of [null,[],{signal:{}},{urlIndex:-1},{urlIndex:.5}])assert.equal((await l.load('a',settings)).diagnostic.code,'INVALID_CATALOG_LOAD');
});
