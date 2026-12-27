import assert from 'node:assert/strict';

export async function verifyDataMotion(page) {
  const result = await page.evaluate(async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const map = ok(sdk.createMap(host, window.map.getData(), {
      width: 400, height: 300, data: [{ featureId: 'original', value: 0 }],
      colorScale: { domain: [0, 10], colors: ['#0000ff', '#ff0000'] },
    }));
    const invalid = sdk.createMapDataMotion(map, { duration: -1 });
    const states = [];
    let complete;
    const ready = new Promise(resolve => { complete = resolve; });
    const motion = ok(sdk.createMapDataMotion(map, {
      duration: 120, reducedMotion: 'never',
      onState(state) {
        states.push(state);
        if (state.reason === 'complete') complete();
      },
    }));
    const original = () => host.querySelector('[data-feature="original"]');
    try {
      const path = original().getAttribute('d');
      ok(map.updateOptions({ data: [{ featureId: 'original', value: 10 }] }));
      const wasScheduled = motion.getState().active;
      motion.cancel();
      const cancelled = [
        motion.getState().reason, motion.getState().active,
        original().getAttribute('fill'), host.querySelectorAll('[data-map-data-motion]').length,
      ];
      ok(map.updateOptions({ data: [{ featureId: 'original', value: 5 }] }));
      let timer;
      try {
        await Promise.race([ready, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('No avanzó la animación con RAF real')), 2000);
        })]);
      } finally {
        clearTimeout(timer);
      }
      return {
        invalid: invalid.diagnostic.code,
        wasScheduled, cancelled,
        completed: motion.getState().reason,
        interpolated: states.some(state => state.reason === 'running' && state.progress > 0 && state.progress < 1),
        final: [map.getFrame().baseFeatures[0].value, original().getAttribute('d') === path, motion.getState().active],
      };
    } finally {
      motion.destroy();
      map.destroy();
      host.remove();
    }
  });
  assert.deepEqual(result, {
    invalid: 'INVALID_DATA_MOTION',
    wasScheduled: true,
    cancelled: ['cancelled', false, '#ff0000', 0],
    completed: 'complete',
    interpolated: true,
    final: [5, true, false],
  });
}
