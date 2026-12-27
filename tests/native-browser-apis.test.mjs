import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { createMap, prepareMap } from '../dist/index.js';

function ok(result) {
  assert.equal(result.status, 'ok', result.diagnostic?.message);
  return result.value;
}

const data = ok(prepareMap({
  type: 'FeatureCollection',
  features: [{
    type: 'Feature', id: 'land', properties: { name: 'Land' },
    geometry: { type: 'Polygon', coordinates: [[[-15, -10], [15, -10], [15, 10], [-15, 10], [-15, -10]]] },
  }],
}, { source: { title: 'Map fixture', url: 'local:', version: '1', license: 'Test', attribution: 'Synthetic geometry' } }));

function mount(options) {
  const { document, window } = parseHTML('<body><div id="map"></div></body>');
  const host = document.getElementById('map');
  const map = ok(createMap(host, data, { width: 500, height: 350, ...options }));
  return { document, window, host, map };
}

test('a browser animation keeps the original camera until a frame and cancels stale destinations', async () => {
  const cameras = [];
  const { map, host, window } = mount({
    navigation: { zoomFactor: 2, transitionDuration: 80 },
    onCameraChange: camera => cameras.push(camera),
  });
  let sequence = 0;
  let time = 0;
  const scheduled = new Map();
  const environment = {
    requestAnimationFrame(callback) {
      scheduled.set(++sequence, callback);
      return sequence;
    },
    cancelAnimationFrame(id) { scheduled.delete(id); },
    performance: { now: () => time },
  };
  const original = Object.keys(environment).map(name => [name, Object.getOwnPropertyDescriptor(window, name)]);
  for (const [name, value] of Object.entries(environment)) {
    Object.defineProperty(window, name, { value, configurable: true });
  }
  const tick = elapsed => {
    const ready = [...scheduled.values()];
    scheduled.clear();
    time += elapsed;
    for (const callback of ready) callback(time);
  };
  const push = label => host.querySelector(`button[aria-label="${label}"]`).dispatchEvent(new window.Event('click'));
  const waitScheduled = async () => {
    for (let attempt = 0; attempt < 100 && scheduled.size === 0; attempt += 1) await setImmediate();
    assert.ok(scheduled.size, 'Se programó la animación de cámara');
  };
  try {
    push('Acercar');
    assert.equal(map.getFrame().camera.zoom, 1);
    await waitScheduled();
    tick(40);
    assert.ok(map.getFrame().camera.zoom > 1 && map.getFrame().camera.zoom < 2);
    tick(40);
    assert.equal(map.getFrame().camera.zoom, 2);
    assert.equal(cameras.at(-1).zoom, 2);

    ok(map.updateOptions({ navigation: { doubleClick: 'zoom' } }));
    map.resetView();
    const surface = host.querySelector('.nm-map-surface');
    const gesture = new window.Event('dblclick', { bubbles: true, cancelable: true });
    Object.assign(gesture, { clientX: 250, clientY: 175 });
    surface.dispatchEvent(gesture);
    assert.equal(map.getFrame().camera.zoom, 1);
    await waitScheduled();
    tick(120);
    assert.equal(map.getFrame().camera.zoom, 1.25);
    tick(120);
    assert.equal(map.getFrame().camera.zoom, 1.5);

    map.resetView(undefined, true);
    assert.equal(map.getFrame().camera.zoom, 1.5);
    await waitScheduled();
    tick(120);
    assert.equal(map.getFrame().camera.zoom, 1.25);
    tick(120);
    assert.equal(map.getFrame().camera.zoom, 1);

    map.zoomBy(2, undefined, true);
    await waitScheduled();
    tick(240);
    assert.equal(map.getFrame().camera.zoom, 2);

    push('Acercar');
    ok(map.updateOptions({ projection: 'mercator' }));
    await setImmediate();
    tick(100);
    assert.equal(map.getFrame().projection, 'mercator');
    assert.equal(map.getFrame().camera.zoom, 1);

    push('Acercar');
    await waitScheduled();
    map.destroy();
    assert.equal(scheduled.size, 0);
    assert.equal(host.querySelector('.nm-map'), null);
  } finally {
    map.destroy();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(window, name, descriptor);
      else delete window[name];
    }
  }
});

test('dragging an orthographic globe rotates the projection and leaves the accepted camera intact', () => {
  const { map, host, window } = mount({
    projection: { name: 'orthographic', rotation: [15, 0, 12] },
    navigation: { drag: 'rotate-globe' },
  });
  const surface = host.querySelector('.nm-map-surface');
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 350 });
  const events = [];
  const unsubscribe = map.subscribe(event => events.push(event));
  const p = (type, target, clientX, clientY) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX, clientY });
    target.dispatchEvent(event);
  };
  try {
    const before = map.getFrame();
    p('pointerdown', surface, 250, 175);
    p('pointermove', window, 320, 147);
    p('pointerup', window, 320, 147);
    const after = map.getFrame();
    assert.notEqual(after.projectionModel.options.rotation[0], 15);
    assert.notEqual(after.projectionModel.options.rotation[1], 0);
    assert.equal(after.projectionModel.options.rotation[2], 12);
    assert.deepEqual(after.camera, before.camera);
    assert.equal(map.getData(), data);
    assert.ok(events.some(event => event.type === 'render'));
  } finally {
    unsubscribe();
    map.destroy();
  }
});

test('vertical globe drags cross either pole repeatedly and reset the initial orientation', () => {
  for (const direction of [-1, 1]) {
    const {map,host,window}=mount({projection:{name:'orthographic',rotation:[15,0,0]},navigation:{drag:'rotate-globe'}});
    const surface=host.querySelector('.nm-map-surface');
    const before=map.getFrame();
    surface.getBoundingClientRect=()=>({left:0,top:0,width:before.width,height:before.height});
    const drag=(angle)=>{
      const pointer=(type,element,y)=>{
        const event=new window.Event(type,{bubbles:true,cancelable:true});
        Object.assign(event,{pointerId:1,pointerType:'mouse',button:0,clientX:240,clientY:y});
        element.dispatchEvent(event);
      };
      pointer('pointerdown',surface,150);
      assert.ok(surface.hasAttribute('data-map-grabbing'));
      const end=150+angle*Math.PI/180*before.transform.scale;
      pointer('pointermove',window,end);
      pointer('pointerup',window,end);
      assert.ok(!surface.hasAttribute('data-map-grabbing'));
    };
    try {
      drag(direction*110);
      const [,latitude,roll]=map.getFrame().projectionModel.options.rotation;
      assert.ok(Math.abs(latitude-direction*70)<1e-7);
      assert.equal(Math.abs(roll),180);
      drag(direction*110);
      assert.ok(Math.abs(map.getFrame().projectionModel.options.rotation[1]+direction*40)<1e-7);
      map.resetView();
      assert.deepEqual(map.getFrame().projectionModel.options.rotation,before.projectionModel.options.rotation);
    } finally {map.destroy();}
  }
});

test('navigation switches to an immediate camera update when the host cannot cancel animation frames', async () => {
  const { map, host, window } = mount({ navigation: { zoomFactor: 2, transitionDuration: 80 } });
  const original = ['requestAnimationFrame', 'cancelAnimationFrame']
    .map(name => [name, Object.getOwnPropertyDescriptor(window, name)]);
  Object.defineProperty(window, 'requestAnimationFrame', { value: () => 1, configurable: true });
  Object.defineProperty(window, 'cancelAnimationFrame', { value: undefined, configurable: true });
  try {
    host.querySelector('button[aria-label="Acercar"]').dispatchEvent(new window.Event('click'));
    for (let attempt = 0; attempt < 100 && map.getFrame().camera.zoom === 1; attempt += 1) await setImmediate();
    assert.equal(map.getFrame().camera.zoom, 2);
    assert.ok(host.querySelector('[data-feature="land"]'));
  } finally {
    map.destroy();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(window, name, descriptor);
      else delete window[name];
    }
  }
});
