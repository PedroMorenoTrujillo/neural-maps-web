import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { prepareDataMotionTween } from '../dist/data-motion-tween.js';

const element = markup => parseHTML('<body><svg>' + markup + '</svg></body>')
  .document.querySelector('svg').firstElementChild;

test('data motion interpolates owned paint and numeric defaults without changing SVG clip identity', () => {
  const previous = element(`
    <g aria-label="Original">
      <defs><clipPath id="old-clip"><rect width="40" height="30"/></clipPath></defs>
      <path clip-path="url(#old-clip)" data-map-motion-item="" opacity="0.3"
        d="M0 0L10 10" fill="transparent" stroke="rgba(200,0,0,0.5)"
        transform="translate(0,10)" style="--nm-item-fill:#f008;--nm-item-radius:4;shape-rendering:auto"><title>Original</title></path>
    </g>
  `);
  const next = element(`
    <g aria-label="New">
      <defs><clipPath id="new-clip"><rect width="60" height="30"/></clipPath></defs>
      <path clip-path="url(#new-clip)" data-map-motion-item="" opacity="0.8" fill-opacity="0.4" stroke-dashoffset="10"
        d="M10 10L30 30" fill="#5a0" stroke="rgb(0,0,200)"
        transform="translate(20 30)" style="--nm-item-fill:#0000ff88;--nm-item-radius:8;shape-rendering:auto"><title>New</title></path>
    </g>
  `);
  const tween = prepareDataMotionTween(previous, next, 'commands');
  assert.ok(tween);
  tween(.5);
  const path = previous.querySelector('path');
  assert.equal(path.getAttribute('clip-path'), 'url(#old-clip)');
  assert.equal(previous.querySelector('clipPath').id, 'old-clip');
  assert.equal(previous.querySelector('rect').getAttribute('width'), '50');
  assert.equal(path.getAttribute('transform'), 'translate(10 20)');
  assert.equal(path.getAttribute('d'), 'M5 5L20 20');
  assert.equal(path.getAttribute('fill-opacity'), '0.7');
  assert.equal(path.getAttribute('stroke-dashoffset'), '5');
  assert.equal(path.getAttribute('fill'), 'rgba(85,170,0,0.5)');
  assert.equal(path.getAttribute('stroke'), 'rgba(66.666667,0,133.333333,0.75)');
  assert.equal(path.getAttribute('style'), '--nm-item-fill:rgba(127.5,0,127.5,0.533333);--nm-item-radius:6;shape-rendering:auto');
  assert.equal(path.getAttribute('opacity'), '0.3');
  assert.equal(path.querySelector('title').textContent, 'Original');
  assert.equal(previous.getAttribute('aria-label'), 'Original');
});

test('data motion preserves distinct corners when resampling and rejects unsafe morphs before changing the old element', () => {
  const previous = element('<path d="M0 0L10 0L10 10"/>');
  const next = element('<path d="M0 0L0 10L10 10L10 20"/>');
  assert.equal(prepareDataMotionTween(previous, next, 'exact'), undefined);
  assert.equal(prepareDataMotionTween(previous, next, 'commands'), undefined);
  const tween = prepareDataMotionTween(previous, next, 'resample');
  assert.ok(tween);
  tween(.5);
  assert.equal(previous.getAttribute('d'), 'M0 0L3.333333 5L7.5 5L10 6.666667L10 15');

  for (const [from, to] of [
    ['<path d="M0 0A5 5 0 0 0 8 8"/>', '<path d="M0 0A5 5 0 1 0 8 8"/>'],
    ['<path d="M0 0L10 0L10 10Z"/>', '<path d="M0 0L10 0"/>'],
    ['<path fill="rgb(500,0,0)"/>', '<path fill="#00ff00"/>'],
    ['<path style="mix-blend-mode:multiply"/>', '<path style="mix-blend-mode:screen"/>'],
    ['<path style="--nm-item-color:red"/>', '<path style="--nm-item-color:blue;visibility:hidden"/>'],
    ['<text>A</text>', '<text>B</text>'],
    ['<g><path/></g>', '<g><circle/></g>'],
  ]) {
    const original = element(from);
    const snapshot = original.outerHTML;
    assert.equal(prepareDataMotionTween(original, element(to), 'resample'), undefined, from);
    assert.equal(original.outerHTML, snapshot);
  }
});
