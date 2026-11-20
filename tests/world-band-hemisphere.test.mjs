import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {prepareMap, createMap} from '../dist/index.js';
import {getMapCacheStats, getMapTopologyReport, lonLatToPixel, hitTestMap, registerProjection} from '@neural-maps/core';

function ok(result) {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
}

const source = {title:'Literal original bands', url:'local:', license:'Test', version:'1', attribution:'Authored fixture'};
const outer = [[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]];
const hole = [[-5,-5],[-5,5],[5,5],[5,-5],[-5,-5]];
const raw = (id, rings) => ({type:'Feature', id, properties:{name:'Original '+id, value:123}, geometry:{type:'Polygon', coordinates:rings}});
const band = () => ok(prepareMap(raw('world', [outer,hole]), {source}));
const region = (document, id) => document.querySelector(`[data-feature="${id}"]`);

function setup(t, data) {
  const {document} = parseHTML('<html><body><div id="map"></div></body></html>');
  const calls = {labels:0, patterns:0, values:0, events:0};
  const map = ok(createMap(document.getElementById('map'), data, {
    width:800, height:460, projection:'equirectangular', data:[{featureId:data.features[0].id, value:0}],
    labels:{enabled:true, formatter(context) {calls.labels++; return context.name;}},
    patterns:{definitions:[], resolve() {calls.patterns++; return undefined;}},
    formatValue(value) {calls.values++; return String(value);}, onEvent() {calls.events++;},
  }));
  t.after(() => map.destroy());
  return {document, map, calls, reset() {for (const key of Object.keys(calls)) calls[key] = 0;}};
}

function picked(frame, coordinate) {
  const pixel = lonLatToPixel(frame, coordinate);
  assert(pixel);
  return hitTestMap(frame, pixel.x, pixel.y)?.id;
}

test('a literal band and its original hole work on a live rotated Orthographic map and in its export', t => {
  const data = band(), geometry = data.features[0].geometry, report = getMapTopologyReport(data), {document,map} = setup(t, data);
  assert.equal(report.ambiguous, false);
  map.select('world');
  const flatPath = region(document, 'world').getAttribute('d');
  ok(map.updateOptions({projection:{name:'orthographic', rotation:[0,0,25]}}));
  const frame = map.getFrame(), path = region(document, 'world').getAttribute('d');
  assert.notEqual(path, flatPath);
  assert.match(path, /A/);
  assert.equal(map.captureState().selectedId, 'world');
  assert.equal(map.getData(), data);
  assert.equal(frame.features[0].value, 0);
  assert.equal(picked(frame, [30,20]), 'world');
  assert.equal(picked(frame, [0,0]), undefined);
  assert.equal(picked(frame, [0,87]), undefined);
  const exported = parseHTML(map.exportSvg()).document;
  assert.equal(region(exported, 'world').getAttribute('d'), path);
  assert.equal(data.features[0].geometry, geometry);
  assert.deepEqual(geometry.coordinates, [outer,hole]);
  assert.equal(data.features[0].properties.value, 123);
  assert.equal(getMapTopologyReport(data), report);
});

test('an unsupported custom hemisphere preserves the live frame, options, selection and warm caches', t => {
  const data = band(), report = getMapTopologyReport(data), fixture = setup(t, data), {map,document,calls} = fixture;
  let projectionCalls = 0;
  t.after(registerProjection('web-test-band-hemisphere', () => ({
    clip:'hemisphere', bounds:{left:-1, top:-1, right:1, bottom:1},
    forward(point) {projectionCalls++; return point;}, inverse(point) {projectionCalls++; return point;},
    view3D() {projectionCalls++; return [0,0,1];},
  })));
  map.select('world');
  const before = map.captureState(), frame = map.getFrame(), original = region(document, 'world');
  const path = original.getAttribute('d'), caches = ok(getMapCacheStats(data));
  fixture.reset();
  const result = map.updateOptions({projection:'web-test-band-hemisphere'});
  assert.equal(result.status, 'invalid');
  assert.equal(result.diagnostic.code, 'UNSUPPORTED_SPHERICAL_POLYGON');
  assert.equal(projectionCalls, 0);
  assert.deepEqual(calls, {labels:0, patterns:0, values:0, events:0});
  assert.equal(map.getFrame(), frame);
  assert.equal(map.getData(), data);
  assert.equal(map.captureState().options, before.options);
  assert.equal(map.captureState().selectedId, before.selectedId);
  assert.equal(region(document, 'world'), original);
  assert.equal(original.getAttribute('d'), path);
  assert.deepEqual(ok(getMapCacheStats(data)), caches);
  assert.equal(getMapTopologyReport(data), report);
  assert.equal(picked(frame, [30,20]), 'world');
  ok(map.updateOptions({projection:'equalEarth'}));
  assert.equal(picked(map.getFrame(), [0,0]), undefined);
});

test('ambiguous spherical source replacement keeps the accepted scene and leaves candidate caches cold', t => {
  const outline = [[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]];
  const polarRing = [[-180,-89.999],[-90,-89.999],[0,-89.999],[90,-89.999],[180,-89.999],[-180,-89.999]];
  const base = ok(prepareMap(raw('safe', [outline]), {source}));
  const candidate = ok(prepareMap(raw('ambiguous', [polarRing,outline]), {source}));
  const geometry = candidate.features[0].geometry, report = getMapTopologyReport(candidate);
  assert.equal(report.ambiguous, true);
  assert.equal(report.unsupportedSphericalPolygons, 1);
  const fixture = setup(t, base), {map,document,calls} = fixture, before = map.captureState();
  const frame = map.getFrame(), original = region(document, 'safe');
  fixture.reset();
  const result = map.update(candidate, {...before.options, projection:'orthographic'});
  assert.equal(result.status, 'invalid');
  assert.equal(result.diagnostic.code, 'UNSUPPORTED_SPHERICAL_POLYGON');
  assert.deepEqual(calls, {labels:0, patterns:0, values:0, events:0});
  assert.equal(map.getFrame(), frame);
  assert.equal(map.getData(), base);
  assert.equal(map.captureState().options, before.options);
  assert.equal(region(document, 'safe'), original);
  assert.deepEqual(ok(getMapCacheStats(candidate)).own, {projections:0, layouts:0, geographic:0, partitionIndexes:0});
  assert.equal(candidate.features[0].geometry, geometry);
  const replacement = band();
  ok(map.update(replacement, {...before.options, projection:'orthographic', data:[{featureId:'world',value:2}]}));
  assert.equal(map.getData(), replacement);
  assert.equal(map.getFrame().features[0].value, 2);
  assert.equal(picked(map.getFrame(), [30,20]), 'world');
});
