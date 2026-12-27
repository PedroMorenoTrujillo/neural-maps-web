import assert from 'node:assert/strict';

export async function verifyContourOverlay(page) {
  const result = await page.evaluate(async () => {
    const source = { title: 'Contour fixture', url: 'local:', license: 'Test', version: '1', attribution: 'Synthetic samples' };
    const data = ok(sdk.prepareMap({
      type: 'Feature', id: 'surface', properties: {},
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 1], [0, 1], [0, 0]]] },
    }, { source, coordinateSpace: 'planar' }));
    const contours = ok(sdk.prepareContourLayers({
      x: [0, 1, 2], y: [0, 1], values: [0, 0, null, 0, 8, 20],
    }, { id: 'field', source, levels: [4], prepareField: true }));
    const host = document.createElement('div');
    document.body.append(host);
    const map = ok(sdk.createMap(host, data, { width: 320, height: 220 }));
    const first = sdk.createContourFieldOverlay(map, contours).diagnostic.code;
    const states = [];
    try {
      ok(map.updateOptions({ areaLayers: [contours.bands], routeLayers: [contours.lines] }));
      const badResolution = sdk.createContourFieldOverlay(map, contours, { resolution: .05 }).diagnostic.code;
      const overlay = ok(sdk.createContourFieldOverlay(map, contours, {
        resolution: .5, onState: state => states.push(state.status), chunkRows: 1,
        yieldControl: async () => new Promise(resolve => setTimeout(resolve, 0)),
      }));
      const duplicate = sdk.createContourFieldOverlay(map, contours).diagnostic.code;
      let pendingExport;
      try { map.exportSvg(); } catch (error) { pendingExport = String(error.message); }
      const stale = overlay.whenReady();
      ok(map.setCamera({ zoom: 1.25, panX: 3, panY: -2 }));
      const superseded = (await stale).diagnostic.code;
      await overlay.whenReady().then(ok);
      const image = host.querySelector('[data-contour-field="main"]');
      const area = host.querySelector('[data-area-layer="' + contours.bands.id + '"]');
      const replacesPaint = image?.getAttribute('href').startsWith('data:image/png;base64,') && area.style.opacity === '0';
      const keepsPicking = image.getAttribute('pointer-events') === 'none';
      const exportsField = map.exportSvg().includes('data-contour-field="main"');
      ok(map.setLayerVisibility(contours.bands.id, false));
      const hidden = !host.querySelector('[data-contour-field="main"]') && overlay.getState().status === 'hidden';
      ok(map.setLayerVisibility(contours.bands.id, true));
      await overlay.whenReady().then(ok);
      overlay.destroy();
      const restored = !host.querySelector('[data-contour-field="main"]')
        && host.querySelector('[data-area-layer="' + contours.bands.id + '"]').style.opacity !== '0';
      const limit = ok(sdk.createContourFieldOverlay(map, contours, { maxPixels: 4 }));
      const budget = (await limit.whenReady()).diagnostic.code;
      map.destroy();
      return {
        first, badResolution, duplicate, pendingExport, superseded, replacesPaint, keepsPicking, exportsField, hidden,
        restored, budget, states, destroyed: limit.getState().status === 'destroyed',
      };
    } finally {
      map.destroy();
      host.remove();
    }
  });
  assert.equal(result.first, 'CONTOUR_FIELD_SOURCE_REQUIRED');
  assert.equal(result.badResolution, 'INVALID_CONTOUR_OVERLAY_OPTIONS');
  assert.equal(result.duplicate, 'CONTOUR_OVERLAY_EXISTS');
  assert.match(result.pendingExport, /contour\.whenReady\(\)/);
  assert.equal(result.superseded, 'CONTOUR_OVERLAY_SUPERSEDED');
  assert.equal(result.budget, 'CONTOUR_IMAGE_BUDGET');
  assert.deepEqual(result.states, ['pending', 'pending', 'ready', 'hidden', 'pending', 'ready', 'destroyed']);
  for (const key of ['replacesPaint', 'keepsPicking', 'exportsField', 'hidden', 'restored', 'destroyed']) {
    assert.equal(result[key], true, key);
  }
}
