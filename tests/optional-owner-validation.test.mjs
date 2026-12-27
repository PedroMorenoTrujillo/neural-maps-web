import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import {
  createAnnotationEditor, createMap, createMapClusterMotion, createMapComposition,
  createMapDataMotion, createMapMotion, createMapResponsive, createPointImageResources, prepareMap,
} from '../dist/index.js';

const source = { title: 'Owner fixture', url: 'local:', version: '1', license: 'Test', attribution: 'Synthetic fixture' };
const data = prepareMap({ type: 'FeatureCollection', features: [] }, { source }).value;
const unexpectedRead = () => assert.fail('Unsupported configuration ran an accessor');
const getter = name => Object.defineProperty({}, name, { get: unexpectedRead, enumerable: true });

function ownerContract(name, create, base, cases, diagnosticCode) {
  test(name + ' validates its options without taking ownership or changing the displayed map', t => {
    const { document } = parseHTML('<main id="host"></main>');
    const map = createMap(document.getElementById('host'), data, { width: 500, height: 280 }).value;
    t.after(() => map.destroy());
    const dom = map.getElement();
    const frame = map.getFrame();
    for (const [label, options, code = diagnosticCode, location] of cases) {
      const result = create(map, options);
      assert.equal(result?.diagnostic?.code, code, label);
      assert.equal(result.status, 'invalid', label);
      if (location) assert.equal(result.diagnostic.path, location, label);
      assert.equal(map.getFrame(), frame, label);
      assert.equal(map.getElement(), dom, label);
    }
    const accepted = create(map, base);
    assert.equal(accepted.status, 'ok', JSON.stringify(accepted.diagnostic));
    accepted.value.destroy();
  });
}

ownerContract('Data motion', createMapDataMotion, { duration: 0 }, [
  ['non-record', [], 'INVALID_DATA_MOTION', 'dataMotion'],
  ['prototype', Object.create({ duration: 0 })],
  ['accessor', getter('duration')],
  ['unknown key', { autoplay: true }],
  ['duplicate layer ids', { layers: ['same', 'same'] }],
  ['sparse ids', { layers: Array(1) }],
  ['incomplete scheduler', { scheduler: { now: () => 0 } }],
  ['frame limit', { maxFrames: 10_001 }],
  ['primitive limit', { maxPrimitives: 0 }],
  ['character limit', { maxCharacters: 1023 }],
  ['duration bound', { duration: 10_001 }],
  ['unknown easing', { easing: 'spring' }],
  ['motion preference', { reducedMotion: 'ignore' }],
  ['nonfunction getMedia', { getMedia: true }],
  ['invalid preference read', { getMedia: () => ({ matches: 'true' }) }],
  ['nonfunction observer', { onState: 1 }],
], 'INVALID_DATA_MOTION');

ownerContract('Cluster motion', createMapClusterMotion, { duration: 0 }, [
  ['accessor', getter('duration')],
  ['foreign scheduler prototype', { scheduler: new Date(0) }],
  ['empty cluster id', { layers: [''] }],
  ['sparse cluster ids', { layers: Array(2) }],
  ['bad membership budget', { maxMembershipVisits: 2_000_001 }],
  ['bad glyph count', { maxGlyphs: 8193 }],
  ['bad SVG budget', { maxSvgCharacters: 1023 }],
  ['unrecognized motion preference', { reducedMotion: 'ignore' }],
  ['nonboolean accessibility preference', { respectReducedMotion: 1 }],
  ['nonfunction observer', { onState: 1 }],
], 'INVALID_CLUSTER_MOTION');

ownerContract('Camera motion', createMapMotion, { duration: 0 }, [
  ['accessor', getter('duration')],
  ['foreign prototype', Object.create({ duration: 0 })],
  ['unknown option', { axis: 'x' }],
  ['duration above the maximum', { duration: 31, maxDuration: 30 }],
  ['nonfinite frame budget', { maxFrames: Infinity }],
  ['unsupported easing', { easing: 'spring' }],
  ['nonfunction observer', { onState: 'none' }],
  ['invalid scheduler', { scheduler: {} }, 'INVALID_MOTION_SCHEDULER'],
], 'INVALID_MOTION_OPTIONS');

const annotation = { onCommit() {} };
ownerContract('Annotation editor', createAnnotationEditor, annotation, [
  ['touch type', { ...annotation, touch: 'yes' }],
  ['layers type', { ...annotation, layers: 'roads' }],
  ['empty layer ID', { ...annotation, layers: [''] }],
  ['preview callback', { ...annotation, onPreview: true }],
  ['cancel callback', { ...annotation, onCancel: true }],
  ['zero step', { ...annotation, keyboardStep: 0 }],
  ['large step', { ...annotation, keyboardStep: 101 }],
], 'INVALID_ANNOTATION_EDIT');

const condition = { minWidth: 120, maxWidth: 560 };
const rule = (options, overrides) => ({ id: 'small', condition, options, ...overrides });
ownerContract('Responsive rules', createMapResponsive, { rules: [rule({ showLabels: false })] }, [
  ['non-record', [], 'INVALID_MAP_RESPONSIVE', 'options'],
  ['rules not an array', { rules: {} }, 'INVALID_MAP_RESPONSIVE', 'rules'],
  ['sparse rules', { rules: Array(1) }, 'INVALID_MAP_RESPONSIVE', 'rules[0]'],
  ['empty rule identifier', { rules: [rule({}, { id: '' })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].id'],
  ['duplicate rule identifier', { rules: [rule({}), rule({})] }, 'INVALID_MAP_RESPONSIVE', 'rules[1].id'],
  ['unknown width operator', { rules: [rule({}, { condition: { width: 320 } })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].condition.width'],
  ['reversed height', { rules: [rule({}, { condition: { minHeight: 500, maxHeight: 200 } })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].condition'],
  ['callback type', { rules: [rule({}, { condition: { matches: true } })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].condition.matches'],
  ['incompatible patch', { rules: [rule({ camera: {} })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].options.camera'],
  ['nonfinite patch', { rules: [rule({ height: NaN })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].options.height'],
  ['oversized text', { rules: [rule({ title: 'x'.repeat(65_537) })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].options.title'],
  ['function inside patch', { rules: [rule({ labels: { format: unexpectedRead } })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].options.labels.format'],
  ['prototype inside patch', { rules: [rule({ appearance: new Date(0) })] }, 'INVALID_MAP_RESPONSIVE', 'rules[0].options.appearance'],
], 'INVALID_MAP_RESPONSIVE');

const mount = () => ({ update() {}, destroy() {} });
const item = { id: 'reading', data: null, anchor: { type: 'pixel', x: 40, y: 60 } };
ownerContract('Map composition', (map, input) => createMapComposition(map, input.items, input.config), { items: [item], config: { mount } }, [
  ['missing options', { items: [item] }, 'INVALID_COMPOSITION_OPTIONS'],
  ['nonfunction onError', { items: [item], config: { mount, onError: true } }, 'INVALID_COMPOSITION_OPTIONS'],
  ['hover policy', { items: [item], config: { mount, trackSourceHover: 2 } }, 'INVALID_COMPOSITION_OPTIONS'],
  ['too many items', { items: [item, { ...item, id: 'other' }], config: { mount, maxItems: 1 } }, 'COMPOSITION_BUDGET'],
  ['invalid budget', { items: [item], config: { mount, maxItems: 0 } }, 'INVALID_COMPOSITION_BUDGET'],
  ['empty item', { items: [null], config: { mount } }, 'INVALID_COMPOSITION_ID'],
  ['oversized identifier', { items: [{ ...item, id: 'z'.repeat(257) }], config: { mount } }, 'INVALID_COMPOSITION_ID'],
  ['nonboolean interaction', { items: [{ ...item, interactive: 1 }], config: { mount } }, 'INVALID_COMPOSITION_ITEM'],
  ['oversized label', { items: [{ ...item, label: 'z'.repeat(2001) }], config: { mount } }, 'INVALID_COMPOSITION_ITEM'],
], 'INVALID_COMPOSITION');

test('image resource options stop invalid host functions and budgets before measuring or fetching', () => {
  for (const invalid of [
    { unknown: true }, { timeoutMs: 0 }, { concurrency: 0 }, { maxDimension: Infinity },
    { maxEncodedBytes: 30, maxTotalEncodedBytes: 20 }, { maxPixels: 30, maxTotalPixels: 20 },
    { onState: true }, { decode: 'native' }, { document: {} },
    { baseURL: true }, { baseURL: 'invalid URL' }, { baseURL: 'file:///test' },
  ]) {
    const result = createPointImageResources(invalid);
    assert.equal(result.status, 'invalid', JSON.stringify(invalid));
    assert.equal(result.diagnostic.code, 'INVALID_POINT_IMAGE_OPTIONS', JSON.stringify(result.diagnostic));
  }
  const store = createPointImageResources({ fetch: unexpectedRead, decode: unexpectedRead });
  assert.equal(store.status, 'ok');
  store.value.destroy();
});
