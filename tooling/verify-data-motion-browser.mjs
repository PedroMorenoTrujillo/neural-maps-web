// Chromium acceptance for native timing, physical picking and computed SVG presentation.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {browserCoverage} from './browser-coverage.mjs';

const {chromium} = await import(process.env.NEURAL_MAPS_PLAYWRIGHT_MODULE ?? 'playwright-core');
const root = fileURLToPath(new URL('../', import.meta.url));
const coverage = browserCoverage(process.env.NEURAL_MAPS_V8_COVERAGE_DIRECTORY);
const sdk = (await build({absWorkingDir:root, stdin:{resolveDir:root, contents:`
  export {createMap, updatePointLayer} from '@neural-maps/web';
  export {createMapDataMotion} from '@neural-maps/web/motion';
  export {prepareMap, preparePointLayer, patchPointLayer, prepareFlowLayer} from '@neural-maps/core';
`}, bundle:true, format:'esm', target:'es2022', write:false, ...(coverage ? {external:coverage.external} : {})})).outputFiles[0].contents;
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0}#fixture{width:640px}</style><div id="fixture"></div>
<script type="module">
  import * as sdk from './sdk.js';
  const ok = result => {if (result.status === 'invalid') throw Error(JSON.stringify(result.diagnostic)); return result.value;};
  const data = ok(sdk.prepareMap({type:'Feature', id:'land', properties:{name:'Coast'}, geometry:{type:'Polygon', coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}}, {
    source:{title:'Motion test geography', url:location.origin, license:'Fixture', version:'1', attribution:'Authored fixture'},
  }));
  const points = ok(sdk.preparePointLayer([{id:'port', coordinate:[-5,0], value:0, color:'#0000ff'}, {id:'airport', coordinate:[5,0], value:10}], {
    id:'endpoints', type:'bubble', minRadius:4, maxRadius:22, sizeDomain:[0,10],
  }));
  const routes = ok(sdk.prepareFlowLayer([{id:'connection', from:{layerId:'endpoints', id:'port'}, to:{layerId:'endpoints', id:'airport'}, weight:3}], {
    id:'flows', pointLayers:[points], minWidth:2, maxWidth:16, curvature:.3, markerEnd:'arrow', body:{shape:'ribbon', growTowards:true, tolerance:.15},
  }));
  window.selected = [];
  window.setup = (renderer = 'svg', native = false) => {
    window.map?.destroy();
    selected.length = 0;
    window.map = ok(sdk.createMap(document.querySelector('#fixture'), data, {width:640, height:430, pointRenderer:renderer,
      projection:'equirectangular', pointLayers:[points], routeLayers:[routes], showLegend:true, onPointSelect:point => selected.push(point.id),
    }));
    let time = 0, id = 0;
    const pending = new Map();
    const scheduler = {now:() => time, request:fn => {pending.set(++id, fn); return id;}, cancel:handle => pending.delete(handle)};
    window.advance = at => {time = at; const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(fn => fn(at));};
    window.motion = ok(sdk.createMapDataMotion(map, {duration:380, easing:'linear', ...(native ? {} : {scheduler})}));
  };
  window.move = () => ok(sdk.updatePointLayer(map, ok(sdk.patchPointLayer(points, [{id:'port', coordinate:[-7,5], value:8, color:'#ff0000'}]))));
  window.point = (id, transient) => document.querySelector(transient ? '[data-map-motion-item="'+id+'"] circle' : '[data-point="'+id+'"] circle');
  window.flow = transient => document.querySelector((transient ? '[data-map-motion-item="connection"]' : '[data-route="connection"]') + ' [data-flow-fill]');
  window.ready = true;
</script>`;
const server = createServer((request, response) => {
  if (request.url === '/sdk.js') response.writeHead(200, {'content-type':'text/javascript'}).end(sdk);
  else if (request.url === '/') response.writeHead(200, {'content-type':'text/html'}).end(coverage?.document(html) ?? html);
  else response.writeHead(404).end();
});

let browser;
try {
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  const origin = 'http://127.0.0.1:'+server.address().port;
  const executablePath = process.env.NEURAL_MAPS_CHROMIUM_PATH ?? process.env.NEURAL_MAPS_CHROMIUM;
  browser = await chromium.launch({...(executablePath ? {executablePath} : {}), headless:true, args:['--no-sandbox', '--disable-dev-shm-usage']});
  const page = await browser.newPage({viewport:{width:760,height:560}, reducedMotion:'no-preference'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await coverage?.start(page, origin);
  await page.goto(origin);
  await page.waitForFunction(() => window.ready);

  const motion = await page.evaluate(() => {
    setup();
    const old = flow(false).getAttribute('d');
    move();
    const current = flow(false).getAttribute('d');
    const start = flow(true).getAttribute('d');
    advance(190);
    const frame = document.querySelector('[data-map-slot-layer="flows"]');
    const pose = flow(true), displayed = point('port', true), bounds = pose.getBBox(), dot = point('port', false).getBoundingClientRect();
    return {old, current, start, mid:pose.getAttribute('d'), bounds:[bounds.width,bounds.height], fill:getComputedStyle(displayed).fill,
      opacity:getComputedStyle(frame).opacity, pointer:getComputedStyle(displayed).pointerEvents, committed:map.exportSvg().includes(current),
      click:{x:dot.x+dot.width/2,y:dot.y+dot.height/2}, state:motionState()};
    function motionState() {return window.motion.getState();}
  });
  assert.equal(motion.state.progress, .5);
  assert.equal(motion.start, motion.old);
  assert.notEqual(motion.mid, motion.old);
  assert.notEqual(motion.mid, motion.current);
  assert(motion.bounds.every(value => value > 0));
  assert.equal(motion.fill, 'rgb(128, 0, 128)');
  assert.equal(motion.opacity, '0');
  assert.equal(motion.pointer, 'none');
  assert(motion.committed);
  await page.mouse.click(motion.click.x, motion.click.y);
  assert.deepEqual(await page.evaluate(() => window.selected), ['port']);
  assert.equal(await page.locator('[data-map-data-motion]').count(), 0);

  const legend = page.locator('input[data-layer-toggle="flows"]');
  await legend.uncheck();
  assert.equal(await page.locator('[data-route="connection"]').count(), 0);
  const exiting = page.locator('[data-map-motion-item="connection"]');
  assert.equal(await exiting.getAttribute('opacity'), '1');
  await page.evaluate(() => advance(285));
  assert.equal(await exiting.getAttribute('opacity'), '0.75');
  await legend.check();
  assert.equal(await exiting.getAttribute('opacity'), '0.75');
  await page.evaluate(() => advance(665));
  assert.equal(await exiting.count(), 0);
  assert.equal(await page.locator('[data-route="connection"]').count(), 1);

  await page.evaluate(() => setup('canvas'));
  // Let the host's initial ResizeObserver render settle before testing the data-only transaction.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const bitmap = await page.evaluate(() => {
    move(); advance(190);
    return {state:motion.getState(), renderer:document.querySelector('.nm-map-surface').getAttribute('data-point-renderer'),
      visibility:getComputedStyle(document.querySelector('canvas')).visibility};
  });
  const canvas = page.locator('canvas');
  assert.equal(bitmap.visibility, 'hidden', JSON.stringify(bitmap));
  assert.equal(await page.locator('[data-map-motion-item="airport"]').count(), 1);
  await page.evaluate(() => advance(380));
  assert.equal(await canvas.evaluate(canvas => getComputedStyle(canvas).visibility), 'visible');

  await page.evaluate(() => setup('svg', true));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => move());
  await page.waitForFunction(() => motion.getState().progress > 0 && motion.getState().active);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(() => motion.getState().reason === 'reduced-motion');
  assert.equal(await page.locator('[data-map-data-motion]').count(), 0);
  await page.evaluate(() => {setup(); move();});
  assert.equal(await page.evaluate(() => motion.getState().reason), 'reduced-motion');
  assert.deepEqual(errors, []);
  await coverage?.stop(page);
  await coverage?.write();
  console.log(JSON.stringify({chromium:browser.version(), compatibleRibbonAndBubble:true, computedColor:true, physicalCommittedPicking:true, instantLegendState:true, rapidVisibilityReversal:true, canvasSurfaceRestored:true, nativeRafAndReducedMotion:true}));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
