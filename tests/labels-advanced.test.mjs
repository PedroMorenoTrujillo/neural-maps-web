import test from 'node:test';import assert from 'node:assert/strict';import{parseHTML}from'linkedom';
import{prepareMap,planWebMap,createMap,renderMapSvg,getMapLabels,preparePointLayer}from'../dist/index.js';
import{mapViewPixel,hitTestMap,sourceCoordinateToPixel}from'@neural-maps/core';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Source labels',url:'local:',license:'Test',version:'1',attribution:'Unmodified sources'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Land'},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'island',properties:{name:'Island'},geometry:{type:'Polygon',coordinates:[ring(40)]}}]},{source})),inset={id:'islands',featureIds:['island'],geoBounds:{west:35,east:60,south:-10,north:10},viewport:{x:550,y:300,width:200,height:16,units:'pixels'}},near=(a,b)=>assert(Math.abs(a-b)<1e-8);
function setup(t,options={}){const{document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),map=unwrap(createMap(document.getElementById('map'),data,{width:800,height:480,projection:'equirectangular',...options}));t.after(()=>map.destroy());return{map,host:map.getElement(),window};}

test('typed entity rules produce escaped structured runs and source-anchored connectors without HTML or source mutation',()=>{
 const contexts=[],rich={lines:[{runs:[{text:'Zero <&>',fontWeight:'bold',fontSize:16,color:'#cc2211'},{text:'"</tspan><script>bad</script>',fontStyle:'italic'}]}]},options={projection:'equirectangular',data:[{featureId:'land',value:0}],labels:{allowOverlap:true,resolve:c=>{contexts.push(c);assert(Object.isFrozen(c));assert(Object.isFrozen(c.rootAnchor));return c.id==='land'?{text:rich,rotation:25,align:'left',verticalAlign:'top',offset:{x:30,y:15},connector:{stroke:'#123456',strokeWidth:2,dash:[3,1]},fontFamily:'"Font",system-ui'}:false;}}},frame=unwrap(planWebMap(data,options)),scene=unwrap(getMapLabels(frame)),label=scene.labels[0];assert.equal(scene.labels.length,1);assert.equal(label.context.id,'land');assert.equal(label.context.value,0);assert.equal(label.sourceViewId,'main');assert.equal(label.text,'Zero <&>"</tspan><script>bad</script>');assert(label.connectorLine);assert.equal(label.rotation,25);assert(!Object.isFrozen(rich));rich.lines[0].runs[0].text='Caller changed';assert.equal(label.renderedLines[0].runs[0].text,'Zero <&>');
 const output=unwrap(renderMapSvg(data,{...options,labels:{...options.labels,resolve:()=>({text:{lines:[{runs:[{text:'<img onerror="bad"> &'}]}]},rotation:30,offset:{x:30,y:10},connector:{}})}})),root=parseHTML(output).document;assert.equal(root.querySelector('script,img'),null);assert(root.querySelector('tspan').textContent.includes('<img'));assert(root.querySelector('[data-map-label]').getAttribute('transform').startsWith('rotate(30 '));assert.equal(root.querySelector('[data-map-label-connector]').getAttribute('pointer-events'),'none');assert.deepEqual(data.features.map(f=>f.id),['land','island']);assert.equal(contexts.length,2);
});

test('accepted scene is shared by painting and repeated exports without reinvoking callbacks',t=>{
 let calls=0;const s=setup(t,{labels:{allowOverlap:true,formatter:c=>{calls++;return c.name;}}});assert.equal(calls,2);s.map.exportSvg();s.map.exportSvg();s.map.select('land');assert.equal(calls,2);unwrap(s.map.setCamera({zoom:1.1,panX:0,panY:0}));assert.equal(calls,4);s.map.exportSvg();assert.equal(calls,4);
});

test('multiple labels share source context and place independently with stable identities',t=>{
 const calls=[],rich={lines:[{runs:[{text:'Value <0>',fontWeight:'bold'}]}]};
 const {map}=setup(t,{data:[{featureId:'land',value:0}],labels:{allowOutside:true,resolve:context=>{
   calls.push(context.id);
   if(context.id!=='land')return undefined;
   return [
     {id:'name',positions:['above'],format:'{name}',fontSize:15,priority:1000},
     {id:'value',positions:['below'],text:rich,fontSize:10,priority:999},
   ];
 }}});
 const scene=()=>unwrap(getMapLabels(map.getFrame()));
 const first=scene(),labels=first.labels.filter(label=>label.context.id==='land');
 assert.equal(labels.length,2);
 const name=labels.find(label=>label.labelId==='name'),value=labels.find(label=>label.labelId==='value');
 assert.equal(name.text,'Land');assert.equal(value.text,'Value <0>');
 assert.equal(name.context,value.context);assert.equal(value.context.sourceValue,0);
 assert(name.y<value.y);assert.equal(name.fontSize,15);assert.equal(value.fontSize,10);
 const legacy=first.labels.find(label=>label.context.id==='island');
 assert.equal(legacy.id,JSON.stringify(['region',undefined,'island']));assert.equal(legacy.labelId,undefined);
 rich.lines[0].runs[0].text='Changed by caller';
 const svg=parseHTML(map.exportSvg()).document;
 assert.equal(svg.querySelectorAll('[data-map-label]').length,3);
 const spans=svg.querySelectorAll('[data-map-label] tspan');
 assert.ok(spans.length>=3);
 for(const span of spans)assert.equal(span.getAttribute('dominant-baseline'),'middle');
 assert([...svg.querySelectorAll('tspan')].some(node=>node.textContent==='Value <0>'));
 assert.equal(calls.filter(id=>id==='land').length,1);
 unwrap(map.setCamera({zoom:1.1,panX:0,panY:0}));
 assert.deepEqual(scene().labels.filter(label=>label.context.id==='land').map(label=>label.id),labels.map(label=>label.id));
});

test('multiple label candidates are bounded and invalid variants retain the accepted map',t=>{
 const variants=Array.from({length:3},(_,index)=>({id:'variant-'+index,text:'Text '+index,positions:['above']}));
 const {map}=setup(t,{labels:{allowOutside:true,allowOverlap:true,maxCandidates:2,resolve:context=>context.id==='land'?variants:[]}});
 const before=map.getFrame(),candidate=unwrap(getMapLabels(before));
 assert.equal(candidate.candidateCount,2);assert.equal(candidate.candidateLimitReached,true);
 assert.deepEqual(candidate.labels.map(label=>label.labelId),['variant-0','variant-1']);
 let read=0;const accessor={get id(){read++;return 'bad';}};
 for(const invalid of [[{id:'duplicate'},{id:'duplicate'}],[accessor],Array.from({length:17},(_,i)=>({id:'too-many-'+i}))]){
   const result=map.updateOptions({labels:{resolve:()=>invalid}});
   assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'INVALID_LABEL_OPTIONS');
   assert.equal(map.getFrame(),before);
 }
 assert.equal(read,0);
});

test('root units preserve physical font size and root source anchors in a tiny inset while default view units stay compatible',()=>{
 const options={width:800,height:480,projection:'equirectangular',insets:[inset],labels:{units:'root',allowOverlap:true,allowOutside:true,fontSize:12,offset:{x:5,y:2},rotation:15,connector:{strokeWidth:2},formatter:c=>({lines:[{runs:[{text:c.name,fontSize:18}]}]})}},frame=unwrap(planWebMap(data,options)),child=frame.insets[0],scale=(child.bounds.right-child.bounds.left)/child.frame.width,label=unwrap(getMapLabels(child.frame,undefined,'islands')).labels[0];near(scale,.25);near(label.fontSize*scale,12);near(label.renderedLines[0].runs[0].fontSize*scale,18);near(label.connectorStyle.strokeWidth*scale,2);const sourceAnchor=child.frame.baseFeatures[0].anchor,t=child.frame.viewTransform,root=mapViewPixel(frame,'islands',{x:sourceAnchor.x*t.scale+t.offsetX,y:sourceAnchor.y*t.scale+t.offsetY});near(label.rootAnchor.x,root.x);near(label.rootAnchor.y,root.y);assert.equal(label.context.viewId,'islands');assert.equal(label.sourceViewId,'islands');
 const legacy=unwrap(planWebMap(data,{...options,labels:{fontSize:12,allowOutside:true}})),legacyLabel=unwrap(getMapLabels(legacy.insets[0].frame,undefined,'islands')).labels[0];near(legacyLabel.fontSize,12);
});

test('standalone mutable rules are revalidated and label planning never reads unrelated measurement arrays',()=>{
 const options={labels:{rotation:10,allowOutside:true,formatter:c=>c.name}},frame=unwrap(planWebMap(data,options)),one=unwrap(getMapLabels(frame,options));options.labels.rotation=70;const two=unwrap(getMapLabels(frame,options));assert.equal(one.labels[0].rotation,10);assert.equal(two.labels[0].rotation,70);options.labels.rotation=Infinity;assert.equal(getMapLabels(frame,options).status,'invalid');const poison=new Proxy([],{get(){throw Error('Unrelated data array was read');}});assert.equal(getMapLabels(frame,{data:poison,labels:{rotation:20,allowOutside:true}}).status,'ok');assert.equal(unwrap(getMapLabels(frame)).labels[0].rotation,10);
});

test('failed entity rules and structured output roll back updates and both camera paths before rendering',t=>{
 let fail=false;const s=setup(t,{insets:[inset],labels:{allowOutside:true,formatter:c=>{if(fail)throw Error('label rejected');return c.name;}}}),before=s.map.getFrame(),markup=s.map.exportSvg(),node=s.host.querySelector('[data-map-label]');fail=true;assert.equal(s.map.setCamera({zoom:1.2,panX:2,panY:1}).status,'invalid');assert.equal(s.map.getFrame(),before);assert.equal(s.map.setInsetCamera('islands',{zoom:1.2,panX:1,panY:2}).status,'invalid');assert.equal(s.map.getFrame(),before);assert(s.host.querySelector('[data-map-label]')===node);assert.equal(s.map.exportSvg().replace(/nm-map-\d+/g,'owner'),markup.replace(/nm-map-\d+/g,'owner'));assert.equal(s.map.updateOptions({labels:{resolve:()=>({rotation:Infinity})}}).status,'invalid');assert.equal(s.map.getFrame(),before);assert.equal(s.map.updateOptions({labels:{formatter:()=>({lines:[{runs:[{text:'unsafe',color:'url(javascript:bad)'}]}]})}}).status,'invalid');assert.equal(s.map.getFrame(),before);
});

test('reentrant authoritative updates and cameras survive while obsolete outer planning is rejected',t=>{
 for(const action of['update','camera','inset','select']){const s=setup(t,{insets:[inset],labels:{allowOutside:true}});let once=true;const result=s.map.updateOptions({title:'outer',labels:{allowOutside:true,formatter:c=>{if(once){once=false;if(action==='update')unwrap(s.map.updateOptions({title:'inner',labels:{allowOutside:true,formatter:()=> 'inner'}}));if(action==='camera')unwrap(s.map.setCamera({zoom:1.4,panX:3,panY:2}));if(action==='inset')unwrap(s.map.setInsetCamera('islands',{zoom:1.3,panX:2,panY:1}));if(action==='select')s.map.select('land');}return c.name;}}});assert.equal(result.status,'invalid',action);assert.match(result.diagnostic.message,/changed during label planning/);assert.notEqual(s.map.captureState().options.title,'outer');if(action==='update')assert.equal(s.map.captureState().options.title,'inner');if(action==='camera')near(s.map.getFrame().camera.zoom,1.4);if(action==='inset')near(s.map.getFrame().insets[0].frame.camera.zoom,1.3);if(action==='select')assert.equal(s.map.captureState().selectedId,'land');}
});

test('destroy during a label callback cannot resurrect a frame or append stale DOM',t=>{
 const s=setup(t,{showLabels:true});let once=true;const result=s.map.updateOptions({labels:{formatter:c=>{if(once){once=false;s.map.destroy();}return c.name;}}});assert.equal(result.status,'invalid');assert(s.map.isDestroyed());assert.equal(s.host.parentElement,null);
});

test('callback results and candidate options are owned without freezing callers or accepting accessors',t=>{
 const s=setup(t),options={labels:{fontSize:12,allowOutside:true,formatter:c=>{options.labels.fontSize=100;return c.name;}}};unwrap(s.map.updateOptions(options));assert.equal(s.map.captureState().options.labels.fontSize,12);assert.equal(options.labels.fontSize,100);assert(!Object.isFrozen(options.labels));let invoked=0;const run={text:'Safe',get color(){invoked++;return'#123456';}};assert.equal(s.map.updateOptions({labels:{formatter:()=>({lines:[{runs:[run]}]})}}).status,'invalid');assert.equal(invoked,0);const input={get rotation(){invoked++;return 10;}};assert.equal(s.map.updateOptions({labels:input}).status,'invalid');assert.equal(invoked,0);
});

test('dense source labels retain original point counts and explicit candidate/label budgets',()=>{
 const points=unwrap(preparePointLayer(Array.from({length:20000},(_,i)=>({id:String(i),coordinate:[i%2,0],value:0})),{id:'dense'})),frame=unwrap(planWebMap(data,{pointLayers:[points],labels:{kinds:{region:false,point:true},maxCandidates:40,maxLabels:3,allowOverlap:true,rotation:25,resolve:c=>({text:c.value===0?'zero':'missing'})}})),scene=unwrap(getMapLabels(frame));assert.equal(scene.candidateCount,40);assert.equal(scene.labels.length,3);assert(scene.candidateLimitReached);assert.equal(points.points.length,20000);assert(scene.labels.every(label=>label.context.value===0));
});
test('owning ellipse crop keeps trying positions and never transfers a label into another view',()=>{
 const options={width:800,height:480,projection:'equirectangular',insets:[{...inset,shape:'ellipse'}],labels:{resolve:c=>c.id==='island'?{text:'clip',rotation:15,offset:{x:10-c.anchor.x,y:10-c.anchor.y},positions:['center','right'],distance:300,connector:{}}:false}},frame=unwrap(planWebMap(data,options)),child=frame.insets[0].frame,label=unwrap(getMapLabels(child,undefined,'islands')).labels[0];assert(label);assert.equal(label.position,'right');assert.equal(label.sourceViewId,'islands');assert.equal(label.context.id,'island');for(const p of label.corners)assert(((p.x-child.width/2)/(child.width/2))**2+((p.y-child.height/2)/(child.height/2))**2<=1+1e-10);assert.deepEqual(label.connectorLine[0],label.sourceAnchor);const root=parseHTML(unwrap(renderMapSvg(data,options))).document,exported=root.querySelector('[data-map-label]');assert(exported.closest('[data-map-inset="islands"]'));assert(exported.closest('[data-inset-clip]'));
});
test('label configuration snapshots ignore unknown metadata accessors and preserve the caller object',t=>{
 const s=setup(t);let invoked=0;const labels={allowOutside:true,rotation:15,get extra(){invoked++;throw Error('Unknown metadata getter');}};unwrap(s.map.updateOptions({labels}));assert.equal(invoked,0);assert(!Object.isFrozen(labels));assert.equal(s.map.captureState().options.labels.rotation,15);assert.equal(Object.hasOwn(s.map.captureState().options.labels,'extra'),false);
});

test('source name and original zero use an interior label anchor outside the source hole',()=>{
 const region=unwrap(prepareMap({type:'FeatureCollection',features:[{
   type:'Feature',id:'donut',properties:{name:'Original <island>',district:'North & West'},
   geometry:{type:'Polygon',coordinates:[
     [[-12,-12],[12,-12],[12,12],[-12,12],[-12,-12]],
     [[-6,-6],[-6,6],[6,6],[6,-6],[-6,-6]],
   ]},
 }]},{source}));
 const options={projection:'equirectangular',data:[{featureId:'donut',value:0}],labels:{
   format:'{name}: {value} · {properties.district}',resolve:()=>undefined,formatter:()=>{throw Error('Format must have precedence');},
 }};
 const frame=unwrap(planWebMap(region,options,800));
 const label=unwrap(getMapLabels(frame)).labels[0];
 assert(label);
 assert.equal(label.text,'Original <island>: 0 · North & West');
 assert.equal(hitTestMap(frame,label.rootAnchor.x,label.rootAnchor.y)?.id,'donut');
 const hole=sourceCoordinateToPixel(frame,[0,0]);
 assert(hole);
 assert.equal(hitTestMap(frame,hole.x,hole.y),undefined);
 const svg=parseHTML(unwrap(renderMapSvg(region,options))).document;
 assert.equal(svg.querySelector('[data-map-label]').textContent,label.text);
 assert(!svg.querySelector('island'));
 assert.equal(region.features[0].properties.district,'North & West');
});

test('auto contrast follows the painted solid fill and retains explicit color, halo and source availability',t=>{
 const base={projection:'equirectangular',data:[{featureId:'land',value:null}],labels:{format:'{id}/{availability}/{value}',contrast:'auto'},appearance:{regionStyles:{land:{fill:'#101010'},island:{fill:'#fffafa'}}}};
 const {map,host}=setup(t,base);
 const read=()=>unwrap(getMapLabels(map.getFrame())).labels;
 const initial=read();
 assert.deepEqual(initial.map(label=>[label.context.id,label.text,label.color,label.haloColor]).sort(),[
   ['island','island/absent/','#000000','#ffffff'],
   ['land','land/null/null','#ffffff','#000000'],
 ]);
 assert(host.querySelector('[data-map-label]'));
 const prior=map.getFrame();
 assert.equal(map.updateOptions({labels:{format:42}}).status,'invalid');
 assert.equal(map.getFrame(),prior);
 unwrap(map.updateOptions({labels:{...base.labels,color:'#123456',haloColor:'#fedcba',resolve:c=>c.id==='land'?{format:false,text:'Own text'}:undefined}}));
 assert.equal(read().find(label=>label.context.id==='land').text,'Own text');
 for(const label of read())assert.deepEqual([label.color,label.haloColor],['#123456','#fedcba']);
});

test('text-only and individually styled point markers keep original IDs and omit labels for filtered bubbles',t=>{
 const points=unwrap(preparePointLayer([
   {id:'words',name:'Point without glyph',coordinate:[-2,0],radius:0,value:0},
   {id:'symbol',name:'Point with glyph',coordinate:[2,1],radius:7,value:4},
 ],{id:'cities'}));
 const bubbles=unwrap(preparePointLayer([
   {id:'filtered',coordinate:[1,2],value:2},
 ],{id:'sizes',type:'bubble',sizeThreshold:5,negativePolicy:'hide'}));
 const {map,host}=setup(t,{pointLayers:[points,bubbles],labels:{
   kinds:{region:false,point:{format:'{name}',showWithoutGlyph:true},bubble:{showWithoutGlyph:true}},
   allowOverlap:true,
   resolve:context=>context.id==='words'?{color:'#123456',fontSize:14,rotation:15,align:'left'}:undefined,
 }});
 const scene=unwrap(getMapLabels(map.getFrame()));
 assert.deepEqual(scene.labels.map(label=>label.context.id).sort(),['symbol','words']);
 const words=scene.labels.find(label=>label.context.id==='words');
 assert.equal(words.context.sourceValue,0);
 assert.deepEqual([words.color,words.fontSize,words.rotation,words.align],['#123456',14,15,'left']);
 assert(!host.querySelector('[data-point="words"]'));
 assert(host.querySelector('[data-point="symbol"]'));
 assert(!host.querySelector('[data-point="filtered"]'));
 const output=parseHTML(map.exportSvg()).document;
 assert([...output.querySelectorAll('text[data-map-label]')].some(node=>node.textContent==='Point without glyph'));
 assert(!output.querySelector('[data-point="words"],[data-point="filtered"]'));
 assert.deepEqual(points.points.map(point=>point.id),['words','symbol']);
});
