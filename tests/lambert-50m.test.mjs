import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {prepareMap, planMap, getMapFeature, lonLatToPixel, hitTestMap} from '@neural-maps/core';

test('Lambert 30/60 at 50m preserves both cuts, sea gap and mainland selection', () => {
  const bytes = readFileSync(new URL(import.meta.resolve('world-atlas/countries-50m.json')));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '04342cdc1e3016bcd7db1630de95684d67b79fe3c8c460321e87aef469502394');
  const source = {title:'Natural Earth', url:'https://github.com/topojson/world-atlas',
    license:'ISC', version:'2.0.2', attribution:'Made with Natural Earth. world-atlas © Michael Bostock.'};
  const prepared = prepareMap(JSON.parse(bytes), {source, objectName:'countries', idProperty:'name', nameProperty:'name'});
  assert.equal(prepared.status, 'ok');
  const result = planMap(prepared.value, {width:856, height:505, padding:18,
    projection:{name:'lambertConformalConic', parallels:[30,60], latitudeLimit:85}});
  assert.equal(result.status, 'ok');
  const frame = result.value;
  const region = getMapFeature(frame, 'Antarctica');
  const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);
  assert.equal(region.polygons.length, 109);
  for (const {outer} of region.polygons) {
    assert.ok(outer.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert.ok(distance(outer[0],outer.at(-1)) < 1e-6);
  }
  for (const x of [203.323,652.719]) {
    assert.ok(region.polygons.some(p => p.outer.some(v => distance(v,{x,y:18}) < 0.1)));
  }
  const sea = lonLatToPixel(frame, [-153,-85]);
  assert.equal(hitTestMap(frame, sea.x, sea.y)?.id, undefined);
  assert.ok(region.boundaryLines.flat().every(p => distance(p,sea) > 12), 'false coast along cutoff');
  for (const coordinate of [[-153,-84],[0,-80]]) {
    const land = lonLatToPixel(frame, coordinate);
    assert.equal(hitTestMap(frame, land.x, land.y)?.id, 'Antarctica');
  }
});
