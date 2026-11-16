import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap,prepareMap} from '../dist/index.js';
const data=prepareMap({type:'FeatureCollection',features:[]},{source:{title:'Fixture',url:'local:',version:'1',license:'MIT',attribution:'Fixture'}}).value;
function map(){const {document}=parseHTML('<html><body><div id="map"></div></body></html>');return createMap(document.getElementById('map'),data).value;}
test('export extensions capture the same frame and isolate IDs; unregister is idempotent',()=>{
 const controller=map(),seen=[];const remove=controller.registerExportLayer('first',(frame,namespace)=>{seen.push([frame,namespace]);return {status:'ok',value:`<g id="${namespace}"><text>First</text></g>`};});controller.registerExportLayer('second',(frame,namespace)=>{seen.push([frame,namespace]);return {status:'ok',value:`<g id="${namespace}"><text>Second</text></g>`};});const svg=controller.exportSvg();assert(svg.includes('First'));assert(svg.includes('Second'));assert(seen[0][0]===seen[1][0]);assert.notEqual(seen[0][1],seen[1][1]);remove();remove();assert(!controller.exportSvg().includes('First'));assert(controller.exportSvg().includes('Second'));controller.destroy();
});
test('a failed integration prevents a partial export and invalid registrations fail explicitly',()=>{
 const controller=map();controller.registerExportLayer('chart',()=>({status:'invalid',diagnostic:{code:'COMPOSITION_EXPORT_UNAVAILABLE',message:'A visible chart cannot export.',path:'composition'}}));assert.throws(()=>controller.exportSvg(),/COMPOSITION_EXPORT_UNAVAILABLE/);assert.throws(()=>controller.registerExportLayer('chart',()=>({status:'ok',value:''})),TypeError);assert.throws(()=>controller.registerExportLayer('',()=>({status:'ok',value:''})),TypeError);controller.destroy();assert.throws(()=>controller.registerExportLayer('later',()=>({status:'ok',value:''})),/destroyed/);
});
