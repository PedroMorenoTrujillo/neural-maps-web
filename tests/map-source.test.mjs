import assert from 'node:assert/strict';
import test from 'node:test';
import {loadMapSource,loadMapSourceDocument} from '../dist/entries/data.js';
import {loadMapSource as loadFromRoot} from '../dist/index.js';

const source={title:'Service areas',url:'https://example.org/maps',license:'Test',version:'1',attribution:'Examples'};
const geojson={type:'FeatureCollection',features:[{
  type:'Feature',properties:{code:'original',city:'A Coruña'},geometry:{type:'Point',coordinates:[-8.4,43.4]},
}]};
const topojson={type:'Topology',arcs:[],objects:{first:{type:'Point',coordinates:[0,0],id:'first'},
  second:{type:'Point',coordinates:[1,1],id:'second',properties:{name:'Second'}}}};
const bytes=new TextEncoder().encode(JSON.stringify(geojson));
const config={source,idProperty:'code',nameProperty:'city'};
const request={kind:'url',url:'/assets/service-areas.geojson'};
const baseURL='https://example.org/maps';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const code=result=>{assert.equal(result.status,'invalid');return result.diagnostic.code;};

test('the application supplies GeoJSON and an explicit topology object from memory or a file',async()=>{
  assert.equal(loadFromRoot,loadMapSource);
  const parsed=ok(await loadMapSource({kind:'data',data:geojson},config));
  assert.equal(parsed.features[0].id,'original');
  assert.equal(parsed.features[0].name,'A Coruña');
  assert.deepEqual(parsed.source,source);
  const file=new File([JSON.stringify(topojson)],'regions.topojson');
  const progress=[];
  const map=ok(await loadMapSource({kind:'file',file},{source,objectName:'second',format:'topojson',onProgress:state=>progress.push(state)}));
  assert.equal(map.format,'topojson');
  assert.deepEqual(map.features.map(feature=>feature.id),['second']);
  assert.deepEqual(progress[0],{loadedBytes:0,totalBytes:file.size});
  assert.deepEqual(progress.at(-1),{loadedBytes:file.size,totalBytes:file.size});
  assert.equal(code(await loadMapSource({kind:'file',file},{source,objectName:'second',format:'geojson'})),'MAP_SOURCE_FORMAT_MISMATCH');
  assert.equal(code(await loadMapSource({kind:'file',file},{source,maxBytes:file.size-1})),'MAP_SOURCE_SIZE_LIMIT');
});

test('URL loading respects the configured base and reports monotonic streamed byte progress',async()=>{
  const progress=[];
  const result=await loadMapSource(request,{...config,baseURL,maxBytes:bytes.byteLength,
    fetch:async(url,init)=>{
      assert.equal(url,'https://example.org/assets/service-areas.geojson');
      assert.equal(init.mode,'cors');
      assert.equal(init.credentials,'omit');
      assert.equal(init.referrerPolicy,'no-referrer');
      const body=new ReadableStream({start(writer){
        const boundary=bytes.indexOf(0xc3)+1;
        writer.enqueue(bytes.subarray(0,boundary));
        writer.enqueue(bytes.subarray(boundary));
        writer.close();
      }});
      return new Response(body,{headers:{'content-length':String(bytes.byteLength)}});
    },
    onProgress:state=>{progress.push(state);throw Error('An observer does not own the load');},
  });
  assert.equal(ok(result).features[0].name,'A Coruña');
  assert.deepEqual(progress.map(state=>state.totalBytes),[bytes.byteLength,bytes.byteLength,bytes.byteLength]);
  assert.deepEqual(progress.map(state=>state.loadedBytes),[0,bytes.indexOf(0xc3)+1,bytes.byteLength]);
});

test('document loading preserves original UTF-8 bytes without coupling them to prepared geography',async()=>{
  const raw=new TextEncoder().encode('\uFEFF'+JSON.stringify(geojson,null,1)+'\n');
  const {map,bytes:originalBytes,originalText}=ok(await loadMapSourceDocument(
    {kind:'url',url:new URL('https://example.org/a.geojson')},{...config,fetch:async()=>new Response(raw)},
  ));
  assert.deepEqual(originalBytes,raw);
  assert.equal(originalText,JSON.stringify(geojson,null,1)+'\n');
  originalBytes.fill(0);
  assert.equal(map.features[0].id,'original');
  assert.equal(map.features[0].name,'A Coruña');
});

test('decoded stream limits cancel the response; malformed documents and URL config are diagnosed',async()=>{
  let cancelled=false;
  const stream=new ReadableStream({start(writer){writer.enqueue(bytes);},cancel(){cancelled=true;}});
  const large=await loadMapSource(request,{...config,baseURL,maxBytes:bytes.byteLength-1,fetch:async()=>new Response(stream)});
  assert.equal(code(large),'MAP_SOURCE_SIZE_LIMIT');
  assert.equal(cancelled,true);
  const encoded=await loadMapSource(request,{...config,baseURL,maxBytes:bytes.byteLength,
    fetch:async()=>new Response(bytes,{headers:{'content-encoding':'gzip','content-length':'9999'}}),
  });
  assert.equal(ok(encoded).features[0].id,'original');
  const invalidJSON=await loadMapSource(request,{...config,baseURL,fetch:async()=>new Response(new Uint8Array([0xff]))});
  assert.equal(code(invalidJSON),'MAP_SOURCE_JSON_ERROR');
  const http=await loadMapSource(request,{...config,baseURL,fetch:async()=>new Response(null,{status:404})});
  assert.equal(code(http),'MAP_SOURCE_HTTP_ERROR');
  for(const url of ['file:///assets/map.json','https://user:password@example.org/a.json','']){
    const result=await loadMapSource({kind:'url',url},{...config,baseURL,fetch:()=>assert.fail('Invalid URL triggered fetch')});
    assert.equal(code(result),'INVALID_MAP_SOURCE_URL');
  }
});

test('external cancellation ends an uncooperative fetch and releases its late response',async()=>{
  const abort=new AbortController();
  const response=Promise.withResolvers();
  const cancelled=Promise.withResolvers();
  const waiting=loadMapSource(request,{...config,baseURL,signal:abort.signal,fetch:()=>response.promise});
  abort.abort();
  assert.equal(code(await waiting),'MAP_SOURCE_CANCELLED');
  response.resolve(new Response(new ReadableStream({cancel(){cancelled.resolve();}})));
  await cancelled.promise;

  const never=await loadMapSource(request,{...config,baseURL,signal:abort.signal,fetch:()=>assert.fail('Cancelled fetch started')});
  assert.equal(code(never),'MAP_SOURCE_CANCELLED');
});

test('cancellation stops a pending stream read and sends no later progress',async()=>{
  const abort=new AbortController();
  const streamed=Promise.withResolvers();
  const progress=[];
  let stopped=false;
  const stream=new ReadableStream({start(writer){writer.enqueue(bytes.slice(0,10));},cancel(){stopped=true;}});
  const waiting=loadMapSource(request,{...config,baseURL,signal:abort.signal,fetch:async()=>new Response(stream),
    onProgress:state=>{progress.push(state.loadedBytes);if(state.loadedBytes===10)streamed.resolve();},
  });
  await streamed.promise;
  abort.abort();
  assert.equal(code(await waiting),'MAP_SOURCE_CANCELLED');
  assert.equal(stopped,true);
  assert.deepEqual(progress,[0,10]);
});
