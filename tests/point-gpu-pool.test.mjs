import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { prepareMap, preparePointLayer, planWebMap } from '../dist/index.js';
import { pointGpuPool } from '../dist/point-gpu-pool.js';
import { mockGpu } from './support/webgl-mock.mjs';

function ok(result) {
  assert.equal(result.status, 'ok', result.diagnostic?.message);
  return result.value;
}

test('interleaved point batches release the direct GPU surface and recover after a copy fails', t => {
  const { document, window } = parseHTML('<body></body>');
  const original = Object.getOwnPropertyDescriptor(window.HTMLCanvasElement.prototype, 'getContext');
  const gl = mockGpu();
  const copies = [];
  let failCopy = false;
  const ctx = {
    setTransform() {},
    clearRect() {},
    drawImage(canvas) {
      if (failCopy) throw new Error('A compositor temporarily lost the destination');
      copies.push(canvas);
    },
  };
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(type) { return type === 'webgl2' ? gl : type === '2d' ? ctx : null; },
  });
  const pool = pointGpuPool(document, () => {});
  t.after(() => {
    pool.dispose();
    if (original) Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', original);
    else delete window.HTMLCanvasElement.prototype.getContext;
  });
  const source = { title: 'GPU fixture', url: 'local:', version: '1', license: 'Test', attribution: 'Synthetic coordinates' };
  const data = ok(prepareMap({ type: 'FeatureCollection', features: [] }, { source }));
  const layer = ok(preparePointLayer([{ id: 'one', coordinate: [0, 0] }], { id: 'points' }));
  const frame = ok(planWebMap(data, { width: 320, height: 240, pointLayers: [layer] }));
  const output = document.createElement('canvas');
  const paint = () => pool.paint(frame, 1, 'main', ['points'], output);

  assert.equal(pool.copying, false);
  assert.equal(pool.ready, false);
  assert.equal(paint(), false);
  assert.equal(pool.diagnostic.code, 'WEBGL_POOL_MODE');
  let released = 0;
  const unsubscribe = pool.registerDirectRelease(() => { released += 1; unsubscribe(); });
  pool.configure(2);
  assert.equal(released, 1);
  assert.equal(pool.copying, true);
  assert.equal(paint(), true);
  assert.equal(pool.ready, true);
  assert.equal(pool.diagnostic, undefined);
  assert.equal(copies.length, 1);
  assert.equal(pool.bitmapBytes, output.width * output.height * 4);

  failCopy = true;
  assert.equal(paint(), false);
  assert.equal(pool.diagnostic.code, 'WEBGL_SURFACE_COPY_FAILED');
  failCopy = false;
  assert.equal(paint(), true);
  assert.equal(copies[0], copies[1]);
  pool.dispose();
  assert.equal(pool.ready, false);
  assert.equal(pool.bitmapBytes, 0);
  assert.equal(released, 1);
  assert.equal(paint(), false);
  assert.equal(pool.diagnostic.code, 'WEBGL_POOL_DISPOSED');
});
