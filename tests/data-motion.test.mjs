import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createMap, prepareMap, preparePointLayer, prepareFlowLayer, patchPointLayer, updatePointLayer, createPointImageResources, prepareMapPatterns} from '../dist/index.js';
import {createMapDataMotion} from '../dist/entries/motion.js';
import {sameMotionViews} from '../dist/data-motion-scene.js';
import {snapshotOptions} from '../dist/snapshot.js';

function ok(result) {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
}

const source = {title:'Authored feature', url:'local:', license:'Test', version:'1', attribution:'Authored fixture'};
const feature = (id, center = 0) => ({type:'Feature', id, properties:{name:id}, geometry:{type:'Polygon', coordinates:[[[center - 10,-10],[center + 10,-10],[center + 10,10],[center - 10,10],[center - 10,-10]]]}});
const geography = (...features) => ok(prepareMap({type:'FeatureCollection', features}, {source}));
const data = geography(feature('land'));

function makeScheduler() {
  let time = 0, handle = 0;
  const callbacks = new Map();
  return {
    scheduler:{now:() => time, request(callback) {callbacks.set(++handle, callback); return handle;}, cancel(id) {callbacks.delete(id);}},
    step(at) {
      time = at;
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(at);
    },
    get pending() {return callbacks.size;},
  };
}

function setup(t, config = {}, motionOptions = {}, mapData = data) {
  const {document} = parseHTML('<html><body><div id="map"></div></body></html>');
  const host = document.getElementById('map');
  const endpoints = ok(preparePointLayer([{id:'a', coordinate:[-5,0], value:0, color:'#0033cc'}, {id:'b', coordinate:[5,0], value:10}], {
    id:'endpoints', type:'bubble', sizeDomain:[0,10], minRadius:4, maxRadius:24, color:'#0033cc',
  }));
  const rows = [{id:'arc', from:{layerId:'endpoints', id:'a'}, to:{layerId:'endpoints', id:'b'}, weight:2}];
  const flowOptions = {id:'flows', valueDomain:[0,10], minWidth:2, maxWidth:16, markerEnd:'arrow', curvature:.3,
    body:{shape:'ribbon', growTowards:true, tolerance:.15}, color:'#f05c28'};
  const flows = ok(prepareFlowLayer(rows, {...flowOptions, pointLayers:[endpoints]}));
  const map = ok(createMap(host, mapData, {width:640, height:480, projection:'equirectangular', pointRenderer:'svg', pointLayers:[endpoints], routeLayers:[flows], ...config}));
  const clock = makeScheduler(), motion = ok(createMapDataMotion(map, {scheduler:clock.scheduler, duration:200, easing:'linear', ...motionOptions}));
  t.after(() => {motion.destroy(); map.destroy();});
  return {map, motion, host, document, clock, endpoints, flows, rows, flowOptions};
}

const layer = (host, id) => host.querySelector(`[data-map-data-motion-layer="${id}"]`);
const image = (host, id) => host.querySelector(`[data-map-motion-item="${id}"]`);
const path = (root, selector) => root.querySelector(selector)?.getAttribute('d');

test('one committed endpoint patch morphs ribbon, marker, bubble size, translation and fill within the current view', t => {
  const {map, motion, host, clock, endpoints, flows} = setup(t);
  const originalPath = path(host, '[data-route="arc"] [data-flow-fill]');
  const originalMarker = path(host, '[data-route="arc"] [data-route-marker]');
  const originalPoint = host.querySelector('[data-point="a"]');
  const originalPosition = originalPoint.getAttribute('transform');
  const originalRadius = Number(originalPoint.querySelector('circle').getAttribute('r'));

  const replacement = ok(patchPointLayer(endpoints, [{id:'a', coordinate:[-7,4], value:8, color:'#ee3300'}]));
  ok(updatePointLayer(map, replacement));
  const accepted = host.querySelector('[data-point="a"]'), ribbon = image(host, 'arc'), point = image(host, 'a');
  const newPath = path(host, '[data-route="arc"] [data-flow-fill]');
  const newMarker = path(host, '[data-route="arc"] [data-route-marker]');
  assert.equal(motion.getState().active, true, JSON.stringify(motion.getState()));
  assert.equal(layer(host, 'flows').querySelectorAll('[data-map-motion-item]').length, 1);
  assert.equal(ribbon.getAttribute('opacity'), '1');
  assert.equal(path(ribbon, '[data-flow-fill]'), originalPath);
  assert.equal(path(ribbon, '[data-route-marker]'), originalMarker);
  assert.equal(point.querySelector('[transform]').getAttribute('transform'), originalPosition);
  assert.equal(map.getFrame().pointLayers[0].points[0].value, 8);
  assert.deepEqual(map.captureState().options.routeLayers[0].routes[0].coordinates[0], [-7,4]);
  assert.equal(map.captureState().options.routeLayers[0].flowData, flows.flowData);
  assert.deepEqual(flows.routes[0].coordinates[0], [-5,0]);
  assert(!map.exportSvg().includes('data-map-data-motion'));
  assert(map.exportSvg().includes(newPath));
  assert(map.exportRoutesCsv().includes('[[-7,4],[5,0]]'));
  assert.equal(host.querySelectorAll('[data-map-data-motion] [data-route], [data-map-data-motion] [tabindex]').length, 0);

  clock.step(100);
  assert.equal(motion.getState().progress, .5);
  assert.notEqual(path(ribbon, '[data-flow-fill]'), originalPath);
  assert.notEqual(path(ribbon, '[data-flow-fill]'), newPath);
  assert.notEqual(path(ribbon, '[data-route-marker]'), originalMarker);
  assert.notEqual(path(ribbon, '[data-route-marker]'), newMarker);
  const halfway = Number(point.querySelector('circle').getAttribute('r'));
  assert(halfway > originalRadius);
  assert(halfway < Number(accepted.querySelector('circle').getAttribute('r')));
  assert.equal(point.querySelector('circle').getAttribute('fill'), 'rgba(119,51,102,1)');
  const midwayPosition = point.querySelector('[transform]').getAttribute('transform');
  assert.notEqual(midwayPosition, originalPosition);
  assert.notEqual(midwayPosition, accepted.getAttribute('transform'));

  clock.step(200);
  assert.equal(motion.getState().reason, 'complete');
  assert.equal(host.querySelector('[data-map-data-motion]'), null);
  assert.equal(host.querySelector('[data-map-slot-layer="flows"]').style.getPropertyValue('opacity') || '', '');
  assert.equal(clock.pending, 0);
});

test('reversals start from the exact painted path and hide/show keeps original identity and legend state', t => {
  const {map, motion, host, clock, endpoints} = setup(t, {showLegend:true});
  const replacement = ok(patchPointLayer(endpoints, [{id:'a', coordinate:[-7,4]}]));
  ok(updatePointLayer(map, replacement));
  clock.step(75);
  const displayed = path(image(host, 'arc'), '[data-flow-fill]');
  ok(updatePointLayer(map, endpoints));
  assert.equal(path(image(host, 'arc'), '[data-flow-fill]'), displayed);
  assert.equal(clock.pending, 1);
  clock.step(275);
  ok(map.setLayerVisibility('flows', false));
  assert.equal(host.querySelector('[data-route="arc"]'), null);
  assert.equal(host.querySelector('[data-layer-toggle="flows"]').hasAttribute('checked'), false);
  assert.equal(layer(host, 'flows').parentElement.getAttribute('data-map-routes'), '');
  assert.equal(image(host, 'arc').getAttribute('opacity'), '1');
  clock.step(355);
  const alpha = image(host, 'arc').getAttribute('opacity');
  assert.equal(alpha, '0.6');
  ok(map.setLayerVisibility('flows', true));
  assert.equal(image(host, 'arc').getAttribute('opacity'), alpha);
  assert(map.getFrame().layers.find(layer => layer.id === 'flows').visible);
  assert(map.exportSvg().includes('data-route="arc"'));
  clock.step(555);
  assert.equal(motion.getState().active, false);
  assert.equal(layer(host, 'flows'), null);
});

test('an accepted weight update changes ribbon shape and opacity while preserving the source weight contract', t => {
  const {map, motion, host, clock, endpoints, flows, rows, flowOptions} = setup(t);
  const previous = path(host, '[data-route="arc"] [data-flow-fill]');
  const opacity = root => Number(root.querySelector('[data-flow-fill]').getAttribute('opacity'));
  const originalOpacity = opacity(host.querySelector('[data-route="arc"]'));
  const replacement = ok(prepareFlowLayer([{...rows[0], weight:9, opacity:.5}], {...flowOptions, pointLayers:[endpoints]}));
  ok(map.updateOptions({routeLayers:[replacement]}));
  const accepted = path(host, '[data-route="arc"] [data-flow-fill]');
  assert.notEqual(accepted, previous);
  assert.equal(motion.getState().glyphs, 1);
  clock.step(100);
  const fill = image(host, 'arc').querySelector('[data-flow-fill]');
  assert.notEqual(fill.getAttribute('d'), previous);
  assert.notEqual(fill.getAttribute('d'), accepted);
  assert.equal(Number(fill.getAttribute('opacity')), (originalOpacity + opacity(host.querySelector('[data-route="arc"]'))) / 2);
  assert.equal(map.captureState().options.routeLayers[0].flowData[0].weight, 9);
  assert.equal(flows.flowData[0].weight, 2);
});

test('reconstructed equivalent presentation options allow route animation without extra renders or an idle animation', t => {
  const resolve = () => undefined;
  const presentation = () => ({
    theme:{base:'light', accent:'#007aff'},
    appearance:{background:'#ffffff', source:{regions:{stroke:'#999999', strokeWidth:1, dash:[2,1]}}},
    patterns:{definitions:[{id:'spots', kind:'dots', foreground:'#006699'}], assignments:[{kind:'region', id:'land', patternId:'spots'}], resolve},
    layerOrder:[{target:{kind:'source'}, zIndex:1}, {target:{kind:'route', layerId:'flows'}, zIndex:3}],
  });
  const {map, motion, host, clock, endpoints, rows, flowOptions} = setup(t, presentation(), {layers:['flows']});
  let renders = 0;
  t.after(map.subscribe(() => renders++, {types:['render']}));
  const before = map.captureState(), nativePath = path(host, '[data-route="arc"] [data-flow-fill]');
  const replacement = ok(prepareFlowLayer([{...rows[0], weight:9}], {...flowOptions, pointLayers:[endpoints]}));
  const equivalent = presentation();
  equivalent.theme = {accent:'#007aff', base:'light'}; // property insertion order is not paint order
  ok(map.updateOptions({...equivalent, routeLayers:[replacement]}));
  assert.notEqual(map.captureState().options.appearance, before.options.appearance);
  assert.notEqual(map.captureState().options.patterns, before.options.patterns);
  assert.notEqual(map.captureState().options.layerOrder, before.options.layerOrder);
  assert.equal(motion.getState().reason, 'running');
  assert.equal(clock.pending, 1);
  assert.equal(path(image(host, 'arc'), '[data-flow-fill]'), nativePath);
  const accepted = path(host, '[data-route="arc"] [data-flow-fill]'), committedRenders = renders;
  assert.notEqual(accepted, nativePath);
  clock.step(100);
  assert.notEqual(path(image(host, 'arc'), '[data-flow-fill]'), nativePath);
  assert.notEqual(path(image(host, 'arc'), '[data-flow-fill]'), accepted);
  clock.step(200);
  assert.equal(motion.getState().reason, 'complete');
  assert.equal(clock.pending, 0);
  assert.equal(layer(host, 'flows'), null);
  assert.equal(host.querySelector('[data-map-slot-layer="flows"]').style.getPropertyValue('opacity') || '', '');
  assert.equal(renders, committedRenders);
  ok(map.updateOptions(presentation()));
  assert.equal(motion.getState().active, false);
  assert.equal(clock.pending, 0);
  assert.equal(layer(host, 'flows'), null);
  assert.equal(path(host, '[data-route="arc"] [data-flow-fill]'), accepted);
});

test('changed presentation, callback, prepared patterns or point-image ownership still snap and clean up', t => {
  const resolve = () => undefined;
  const config = {
    appearance:{background:'#ffffff', source:{regions:{stroke:'#999999', dash:[2,1]}}},
    theme:{base:'light'},
    patterns:{definitions:[{id:'spots', kind:'dots', foreground:'#006699'}], resolve},
    layerOrder:[{target:{kind:'source'}, zIndex:1}, {target:{kind:'route', layerId:'flows'}, zIndex:3}],
  };
  const {map, motion, host, clock, endpoints, rows, flowOptions, flows} = setup(t, config, {layers:['flows']});
  const replacement = ok(prepareFlowLayer([{...rows[0], weight:9}], {...flowOptions, pointLayers:[endpoints]}));
  const firstResources = ok(createPointImageResources()), secondResources = ok(createPointImageResources());
  t.after(() => {firstResources.destroy(); secondResources.destroy();});
  const preparedPatterns = ok(prepareMapPatterns(config.patterns)), anotherPrepared = ok(prepareMapPatterns({...config.patterns}));
  assert.notEqual(preparedPatterns, anotherPrepared);
  const cases = [
    {appearance:{...config.appearance, background:'#f0f0f0'}},
    {appearance:{...config.appearance, source:{regions:{stroke:'#999999', dash:[1,2]}}}},
    {theme:{base:'dark'}},
    {patterns:{...config.patterns, resolve:() => undefined}},
    {layerOrder:[{target:{kind:'source'}, zIndex:5}, {target:{kind:'route', layerId:'flows'}, zIndex:3}]},
    {pointImages:secondResources},
    {patterns:anotherPrepared},
  ];
  for (const patch of cases) {
    const baseline = {...config, pointImages:patch.pointImages ? firstResources : undefined, patterns:patch.patterns===anotherPrepared ? preparedPatterns : config.patterns};
    ok(map.updateOptions({...baseline, routeLayers:[flows]}));
    motion.cancel();
    ok(map.updateOptions({routeLayers:[replacement]}));
    assert.equal(motion.getState().reason, 'running');
    ok(map.updateOptions(patch));
    assert.equal(motion.getState().reason, 'incompatible-view');
    assert.equal(layer(host, 'flows'), null);
    assert.equal(clock.pending, 0);
    assert.equal(host.querySelector('[data-map-slot-layer="flows"]').style.getPropertyValue('opacity') || '', '');
  }
});

test('camera movement, projection and dimensions still cancel or snap active route animation', t => {
  const {map, motion, host, clock, flows, endpoints, rows, flowOptions} = setup(t, {appearance:{background:'#ffffff'}});
  const replacement = ok(prepareFlowLayer([{...rows[0], weight:9}], {...flowOptions, pointLayers:[endpoints]}));
  function start() {
    ok(map.updateOptions({routeLayers:[flows]}));
    motion.cancel();
    ok(map.updateOptions({routeLayers:[replacement], appearance:{background:'#ffffff'}}));
    assert.equal(motion.getState().reason, 'running');
  }
  start();
  const camera = map.getFrame().camera;
  ok(map.setView([2,1], 2));
  assert.notDeepEqual(map.getFrame().camera, camera);
  assert.equal(motion.getState().reason, 'cancelled');
  assert.equal(clock.pending, 0);
  start();
  ok(map.updateOptions({projection:'mercator'}));
  assert.equal(motion.getState().reason, 'incompatible-view');
  assert.equal(clock.pending, 0);
  start();
  ok(map.updateOptions({height:500}));
  assert.equal(motion.getState().reason, 'incompatible-view');
  assert.equal(clock.pending, 0);
  start();
  motion.cancel();
  assert.equal(motion.getState().reason, 'cancelled');
  assert.equal(clock.pending, 0);
  assert.equal(layer(host, 'flows'), null);
});

test('presentation compatibility stays bounded and does not recursively compare opaque values', () => {
  const frame = {width:640, height:480, projectionModel:{key:'fixture'}, insets:[]};
  const scene = options => ({frame, snapshot:{options:snapshotOptions(options)}, images:undefined});
  const styles = Object.fromEntries(Array.from({length:16_385}, (_, i) => ['region-'+i, {fill:'#112233'}]));
  const large = scene({appearance:{regionStyles:styles}});
  assert.equal(sameMotionViews(large, large), true); // same snapshot, even outside the comparison budget
  assert.equal(sameMotionViews(large, scene({appearance:{regionStyles:styles}})), false);
  const cyclic = {};cyclic.self = cyclic;
  assert.equal(sameMotionViews(scene({appearance:cyclic}), scene({appearance:cyclic})), false);
  class Opaque {constructor(){this.fill='#112233';}}
  assert.equal(sameMotionViews(scene({appearance:new Opaque()}), scene({appearance:new Opaque()})), false);
});

test('an invalid linked update keeps the accepted frame, DOM, active presentation and pending animation intact', t => {
  const {map, motion, host, clock, endpoints} = setup(t);
  ok(updatePointLayer(map, ok(patchPointLayer(endpoints, [{id:'a', coordinate:[-7,4]}]))));
  clock.step(50);
  const frame = map.getFrame(), active = image(host, 'arc');
  const invalid = ok(preparePointLayer([{id:'a', coordinate:[0,0]}], {id:'endpoints'}));
  assert.equal(updatePointLayer(map, invalid).status, 'invalid');
  assert.equal(map.getFrame(), frame);
  assert.equal(image(host, 'arc'), active);
  assert.equal(motion.getState().progress, .25);
  assert.equal(clock.pending, 1);
  clock.step(200);
  assert.equal(motion.getState().reason, 'complete');
});

test('measurement colors interpolate while exact geographic paths stay fixed', t => {
  const {map, motion, host, clock} = setup(t, {data:[{featureId:'land', value:0}], colorScale:{domain:[0,10], colors:['#0000ff','#ff0000']}});
  const originalPath = path(host, '[data-feature="land"]');
  ok(map.updateOptions({data:[{featureId:'land', value:10}]}));
  assert(motion.getState().active);
  clock.step(100);
  const fill = image(host, 'land').querySelector('path');
  assert.equal(fill.getAttribute('fill'), 'rgba(127.5,0,127.5,1)');
  assert.equal(fill.getAttribute('d'), originalPath);
  assert.equal(path(host, '[data-feature="land"]'), originalPath);
  assert.equal(map.getFrame().baseFeatures[0].value, 10);
});

test('animation respects live reduced-motion, budget, and failed easing without hiding the accepted content', t => {
  let preferred = false, listener;
  const media = {get matches() {return preferred;}, addEventListener(_, callback) {listener = callback;}, removeEventListener() {listener = undefined;}};
  const first = setup(t, {}, {getMedia:() => media});
  ok(first.map.setLayerVisibility('flows', false));
  assert(first.motion.getState().active);
  preferred = true;
  listener({matches:true});
  assert.equal(first.motion.getState().reason, 'reduced-motion');
  assert.equal(first.clock.pending, 0);
  assert.equal(layer(first.host, 'flows'), null);
  first.motion.destroy();
  assert.equal(listener, undefined);

  const budget = setup(t, {}, {maxPrimitives:1});
  ok(budget.map.setLayerVisibility('flows', false));
  assert.equal(budget.motion.getState().diagnostic?.code, 'DATA_MOTION_BUDGET');
  assert.equal(layer(budget.host, 'flows'), null);
  assert.equal(budget.clock.pending, 0);

  const easing = setup(t, {}, {easing:() => NaN});
  ok(easing.map.setLayerVisibility('flows', false));
  easing.clock.step(50);
  assert.equal(easing.motion.getState().reason, 'render-failed');
  assert.equal(layer(easing.host, 'flows'), null);
  assert.equal(easing.clock.pending, 0);
});

test('source and view changes snap, and destroy releases owned layers and scheduled frames', t => {
  const {map, motion, host, clock} = setup(t);
  ok(map.setLayerVisibility('flows', false));
  assert(motion.getState().active);
  ok(map.updateOptions({width:650}));
  assert.equal(motion.getState().reason, 'incompatible-view');
  assert.equal(layer(host, 'flows'), null);
  ok(map.update(geography(feature('different'))));
  assert.equal(motion.getState().reason, 'source-changed');
  assert.equal(host.querySelector('[data-feature="land"]'), null);
  ok(map.setLayerVisibility('flows', true));
  assert(motion.getState().active);
  map.destroy();
  assert(motion.getState().destroyed);
  assert.equal(clock.pending, 0);
  assert.equal(host.querySelector('.nm-map'), null);
});

test('compatible inset updates stay clipped in their owning view and custom order stays intact', t => {
  const {map, motion, host, clock, endpoints} = setup(t, {
    insets:[{id:'island', featureIds:['island'], viewport:{x:66, y:54, width:28, height:40}, shape:'ellipse'}],
    layerOrder:[{target:{kind:'point', layerId:'endpoints'}, zIndex:-4}, {target:{kind:'source'}, zIndex:1}],
  }, {}, geography(feature('land'), feature('island', 55)));
  const replacement = ok(patchPointLayer(endpoints, [{id:'a', coordinate:[55,0]}]));
  ok(updatePointLayer(map, replacement));
  assert(motion.getState().active, JSON.stringify(motion.getState()));
  const inset = host.querySelector('[data-map-inset="island"]');
  assert.equal(inset.style.clipPath, 'ellipse(50% 50% at 50% 50%)');
  const departing = image(host, 'a'), entering = image(inset, 'a');
  assert.equal(inset.contains(departing), false);
  assert.equal(departing.getAttribute('opacity'), '1');
  assert.equal(entering.getAttribute('opacity'), '0');
  for (const group of host.querySelectorAll('[data-map-data-motion-layer="endpoints"]')) {
    const native = group.nextElementSibling;
    assert.equal(native.querySelector('[data-map-slot-layer="endpoints"]')?.getAttribute('data-map-slot-layer') ?? native.getAttribute('data-map-slot-layer'), 'endpoints');
  }
  clock.step(100);
  assert.equal(departing.getAttribute('opacity'), '0.5');
  assert.equal(entering.getAttribute('opacity'), '0.5');
  clock.step(200);
  assert.equal(inset.querySelector('[data-point="a"]').getAttribute('data-layer'), 'endpoints');
});

test('a Canvas update preserves unrelated glyphs in the same output cohort and restores its native surface', t => {
  const {document, window} = parseHTML('<html><body><div id="map"></div></body></html>');
  const prototype = window.HTMLCanvasElement.prototype, original = prototype.getContext;
  prototype.getContext = function(kind) {
    if (kind !== '2d') return null;
    return {setTransform(){}, clearRect(){}, beginPath(){}, arc(){}, fill(){}, stroke(){}, fillText(){}};
  };
  t.after(() => {prototype.getContext = original;});
  const host = document.getElementById('map');
  const points = ok(preparePointLayer([{id:'moving', coordinate:[0,0]}], {id:'animated'}));
  const passive = ok(preparePointLayer([{id:'stable', coordinate:[5,0]}], {id:'passive'}));
  const map = ok(createMap(host, data, {pointLayers:[points,passive], pointRenderer:'canvas'}));
  const clock = makeScheduler(), motion = ok(createMapDataMotion(map, {layers:['animated'], scheduler:clock.scheduler, duration:150}));
  t.after(() => {motion.destroy(); map.destroy();});
  ok(updatePointLayer(map, ok(patchPointLayer(points, [{id:'moving', coordinate:[-5,0]}]))));
  assert.equal(motion.getState().active, true, JSON.stringify(motion.getState()));
  const canvas = host.querySelector('canvas');
  assert.equal(canvas.style.visibility, 'hidden');
  assert.equal(image(host, 'stable').getAttribute('opacity'), '1');
  ok(map.setLayerVisibility('animated', false));
  assert.notEqual(host.querySelector('canvas').style.visibility, 'hidden');
  assert.equal(layer(host, 'passive'), null);
  clock.step(150);
  assert.equal(image(host, 'moving'), null);
});
