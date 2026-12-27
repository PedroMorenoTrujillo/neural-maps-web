import test from 'node:test';import assert from 'node:assert/strict';import {parseHTML} from 'linkedom';
import {prepareMap,prepareAreaLayer,prepareTileLayer,createMap,planWebMap,renderMapSvg,getColorLegends,renderColorLegendsSvg,colorLegendViewport} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Test'},data=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'a',properties:{name:'Region A'},geometry:{type:'Polygon',coordinates:[[[-10,-5],[0,-5],[0,5],[-10,5],[-10,-5]]]}},{type:'Feature',id:'b',properties:{name:'Region B'},geometry:{type:'Polygon',coordinates:[[[0,-5],[10,-5],[10,5],[0,5],[0,-5]]]}}]},{source})),measurements=[{featureId:'a',value:0},{featureId:'b',value:100}];
function setup(options={}){const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>'),host=document.getElementById('map'),map=unwrap(createMap(host,data,{data:measurements,showLegend:true,...options}));return {window,host,map};}
test('linear, logarithmic, reversed and constant palettes match the colors of actual map features',()=>{
 for(const [values,colorScale] of [[measurements,{colors:['#ff0000','#0000ff'],reversed:true}],[[{featureId:'a',value:1},{featureId:'b',value:100}],{type:'logarithmic',domain:[1,100],stops:[{offset:0,color:'#001122'},{offset:.5,color:'#225566'},{offset:1,color:'#ddeeff'}]}],[[{featureId:'a',value:42}],{}]]){
  const options={data:values,colorScale,showLegend:true},frame=unwrap(planWebMap(data,options)),scene=unwrap(getColorLegends(frame,options)),panel=scene.panels[0];assert(panel);assert.equal(panel.description.stops[0].color,frame.baseFeatures[0].color);if(values.length===2)assert.equal(panel.description.stops.at(-1).color,frame.baseFeatures[1].color);else{assert.equal(panel.description.stops[0].color,panel.description.stops[1].color);assert.equal(panel.description.ticks.length,1);}
 }
 const none=unwrap(getColorLegends(unwrap(planWebMap(data)),{showLegend:true}));assert.equal(none.panels.length,0);
});
test('independent region, area and tile scales retain layer identities and visibility',()=>{
 const areas=unwrap(prepareAreaLayer(data,{id:'areas',name:'Area <scale>',data:[{featureId:'a',value:10},{featureId:'b',value:20}],colorScale:{colors:['#00ff00','#007700']}})),tiles=unwrap(prepareTileLayer([{id:'tile',x:0,y:0,value:500}],{id:'tiles',source})),options={data:measurements,showLegend:true,areaLayers:[areas],tileLayers:[tiles],colorLegend:{layers:{areas:{title:'Temperature',tickValues:[10,15,20]}}}},frame=unwrap(planWebMap(data,options)),scene=unwrap(getColorLegends(frame,options));assert.equal(scene.panels.length,3);assert.deepEqual(scene.panels.map(panel=>panel.context.kind),['map','area','tile']);assert.equal(scene.panels[1].title,'Temperature');assert.deepEqual(scene.panels[1].description.domain,[10,20]);assert.deepEqual(scene.panels[2].description.domain,[500,500]);assert.equal(scene.panels[1].context.layerId,'areas');
 const hidden=unwrap(planWebMap(data,{...options,hiddenLayers:['areas']}));assert.equal(unwrap(getColorLegends(hidden,{...options,hiddenLayers:['areas']})).panels.length,2);const capped=unwrap(getColorLegends(frame,{...options,colorLegend:{maxLegends:1}}));assert.equal(capped.hiddenCount,2);assert(colorLegendViewport(frame,{...options,colorLegend:{maxLegends:1}},capped).height>capped.height);
});
test('native class pagination retains regions, measurements, coastline nodes and snapshot state',()=>{
 const events=[],classes=Array.from({length:8},(_,i)=>({from:i*20,to:i*20+20,name:'Class '+i,color:i%2?'#0055aa':'#ddeeff'})),{host,map,window}=setup({colorScale:{classes},colorLegend:{pageSize:2},onColorLegendPageChange:(context,page)=>events.push({context,page})}),coast=host.querySelector('[data-feature]'),beforeCsv=map.exportCsv(),first=host.querySelector('.nm-color-legends [data-color-legend]').getAttribute('data-color-legend');assert(host.querySelector('.nm-color-legends').textContent.includes('Class 0'));assert(!host.querySelector('.nm-color-legends').textContent.includes('Class 2'));
 host.querySelector('.nm-color-legends [data-color-page="1"]').dispatchEvent(new window.Event('click',{bubbles:true}));assert(host.querySelector('.nm-color-legends').textContent.includes('Class 2'));assert(host.querySelector('[data-feature]')===coast);assert.equal(map.exportCsv(),beforeCsv);assert.equal(events[0].context.kind,'map');assert.equal(events[0].page,1);assert(map.exportSvg().includes('Class 2'));assert(!map.exportSvg().includes('Class 0'));const snapshot=map.captureState();unwrap(map.setColorLegendPage(first,3));unwrap(map.restoreState(snapshot));assert(host.querySelector('.nm-color-legends').textContent.includes('Class 2'));const frame=map.getFrame();assert.equal(map.setColorLegendPage(first,9).status,'invalid');assert.equal(map.getFrame(),frame);assert.equal(map.setColorLegendPage('missing',0).status,'invalid');map.destroy();
});
test('safe SVG/HTML text, vertical orientation, explicit ticks and standalone exports share a model',()=>{
 const options={data:measurements,showLegend:true,colorLegend:{orientation:'vertical',title:'<script>axis</script>',tickValues:[0,50,100],formatValue:value=>'<value>'+value,missingLabel:'<missing>'}},frame=unwrap(planWebMap(data,options)),scene=unwrap(getColorLegends(frame,options));assert.equal(scene.panels[0].gradient.orientation,'vertical');const mapSvg=unwrap(renderMapSvg(data,options)),standalone=unwrap(renderColorLegendsSvg(frame,options));assert(mapSvg.includes('&lt;script&gt;axis'));assert(standalone.includes('&lt;value&gt;50'));const {document}=parseHTML(mapSvg),gradient=document.querySelector('[data-map-color-legends] linearGradient');assert.equal(gradient.getAttribute('y1'),'100%');assert.equal(gradient.getAttribute('x2'),'0%');assert.equal(document.querySelectorAll('script').length,0);const another=unwrap(renderColorLegendsSvg(frame,options));assert.notEqual(standalone.match(/linearGradient id="([^"]+)/)[1],another.match(/linearGradient id="([^"]+)/)[1]);
});
test('invalid legend updates and formatter failures leave the mounted map unchanged',()=>{
 const {host,map}=setup(),frame=map.getFrame(),coast=host.querySelector('[data-feature]');for(const colorLegend of [{tickValues:[0,0]},{tickValues:[-1]},{orientation:'bad'},{fontSize:0},{formatValue:()=>{throw Error('Formatter failed');}},{regions:{pageSize:0}},{layers:null}]){assert.equal(map.updateOptions({colorLegend}).status,'invalid');assert.equal(map.getFrame(),frame);assert(host.querySelector('[data-feature]')===coast);}unwrap(map.updateOptions({colorLegend:false}));assert(host.querySelector('.nm-color-legends').hidden);assert(!map.exportSvg().includes('data-map-color-legends'));map.destroy();
});

test('dense ticks avoid numeric-label collisions and extreme domains keep compact finite labels',()=>{
 const options={data:measurements,showLegend:true,colorLegend:{tickCount:20,width:120}},frame=unwrap(planWebMap(data,options)),scene=unwrap(getColorLegends(frame,options)),labels=scene.panels[0].texts.filter(text=>!text.bold&&/^[0-9]/.test(text.text));assert(labels.length<20);assert(labels.some(label=>label.text==='0'));assert(labels.some(label=>label.text==='100'));
 const extreme={data:[{featureId:'a',value:-1e308},{featureId:'b',value:1e308}],showLegend:true},other=unwrap(planWebMap(data,extreme)),legend=unwrap(getColorLegends(other,extreme));assert(legend.panels[0].texts.some(text=>text.text.includes('E308')));assert(legend.panels[0].texts.every(text=>Number.isFinite(text.x)&&Number.isFinite(text.y)));
});

test('replanning a mutable JavaScript legend configuration snapshots its current known fields',()=>{
 const options={data:measurements,showLegend:true,colorLegend:{title:'Before'}},frame=unwrap(planWebMap(data,options)),before=unwrap(getColorLegends(frame,options));options.colorLegend.title='After';const after=unwrap(getColorLegends(frame,options));assert.equal(before.panels[0].title,'Before');assert.equal(after.panels[0].title,'After');options.colorLegend.fontSize=0;assert.equal(getColorLegends(frame,options).status,'invalid');
});

test('keyboard pagination retains the next-button direction across successive pages',()=>{
 const {host,map,window}=setup({colorScale:{classes:Array.from({length:8},(_,i)=>({from:i,to:i+1,color:'#1155aa',name:'Class '+i}))},colorLegend:{pageSize:2}}),document=host.ownerDocument,prototype=window.HTMLElement.prototype,original=prototype.focus;let active;Object.defineProperty(document,'activeElement',{configurable:true,get:()=>active});prototype.focus=function(){active=this;};
 try{let next=host.querySelector('[data-color-direction="next"]');next.focus();next.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(active.getAttribute('data-color-direction'),'next');assert.equal(active.getAttribute('data-color-page'),'2');active.dispatchEvent(new window.Event('click',{bubbles:true}));assert.equal(active.getAttribute('data-color-direction'),'next');assert.equal(active.getAttribute('data-color-page'),'3');assert(host.querySelector('.nm-color-legends').textContent.includes('5–6 / 8'));}finally{prototype.focus=original;map.destroy();}
});

test('normal class legends show every class without automatic pagination',()=>{
 const classes=Array.from({length:8},(_,i)=>({from:i,to:i+1,name:'Class '+i,color:'#1155aa'})),{host,map}=setup({colorScale:{classes},colorLegend:{classToggle:'automatic'}}),panel=unwrap(getColorLegends(map.getFrame(),map.captureState().options)).panels[0];
 assert.equal(panel.pageCount,1);assert.deepEqual(panel.classRows.map(row=>row.index),[0,1,2,3,4,5,6,7]);assert.equal(host.querySelectorAll('button[data-color-class]').length,8);assert(!host.querySelector('[data-color-page]'));for(const entry of classes)assert(map.exportColorLegendSvg().includes(entry.name));map.destroy();
});

test('compact horizontal classes wrap without overlapping their labels or click targets',()=>{
 const classes=[{to:25,color:'#dbeafe'},{from:25,to:50,color:'#60a5fa'},{from:50,to:75,color:'#2563eb'},{from:75,color:'#1e40af'}],options={colorScale:{classes},colorLegend:{width:180,fontSize:10,classToggle:'automatic',orientation:'horizontal',title:'Index'}},frame=unwrap(planWebMap(data,{...options,data:measurements})),panel=unwrap(getColorLegends(frame,options)).panels[0],vertical=unwrap(getColorLegends(frame,{...options,colorLegend:{...options.colorLegend,orientation:'vertical'}})).panels[0];
 assert(panel.height<vertical.height);assert(panel.height<=120);assert.equal(panel.classRows.length,4);
 for(const row of panel.classRows){assert(row.height>=24);assert(row.x>=10&&row.x+row.width<=panel.width-10);for(const other of panel.classRows)if(other.index!==row.index)assert(row.x+row.width<=other.x||other.x+other.width<=row.x||row.y+row.height<=other.y||other.y+other.height<=row.y);}
 const long={...options,colorScale:{classes:classes.map((entry,index)=>({...entry,name:index?'A long class label that must wrap safely':'Zero'}))}};const longPanel=unwrap(getColorLegends(frame,long)).panels[0];for(const row of longPanel.classRows){assert(row.x+row.width<=longPanel.width-10);assert(row.y+row.height<longPanel.height);}
});

test('exceptionally large class legends require an explicit budget instead of adding automatic pages',()=>{
 const {map}=setup(),frame=map.getFrame(),classes=Array.from({length:101},(_,i)=>({from:i,to:i+1,color:'#1155aa'}));assert.equal(map.updateOptions({colorScale:{classes}}).status,'invalid');assert.equal(map.getFrame(),frame);unwrap(map.updateOptions({colorScale:{classes},colorLegend:{pageSize:20}}));assert.equal(unwrap(getColorLegends(map.getFrame(),map.captureState().options)).panels[0].pageCount,6);map.destroy();
});

test('class legend keeps words and numbers whole at narrow widths in both orientations',()=>{
  const names=['Atlántico y Cantábrico','Mediterráneo','250.000 – 500.000','1.000.000 habitantes','Archipiélagos','Ciudades autónomas'];
  const classes=names.map((name,i)=>({name,from:i,to:i+1,color:'#123456'}));
  for(const orientation of ['horizontal','vertical']){
    for(const width of [155,180,360]){
      const options={data:measurements,colorScale:{classes},colorLegend:{width,fontSize:13,orientation,classToggle:'automatic'}};
      const frame=unwrap(planWebMap(data,options));
      const panel=unwrap(getColorLegends(frame,options)).panels[0];
      assert.equal(panel.classRows.length,names.length);
      for(const row of panel.classRows){
        const lines=panel.texts.filter(t=>t.classIndex===row.index);
        assert.equal(lines.map(t=>t.text).join(' '),names[row.index]);
        for(const t of lines)assert(t.y>=row.y&&t.y<=row.y+row.height);
      }
    }
  }
});
