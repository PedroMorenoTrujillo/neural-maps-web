# Optional map motion

`createMapMotion(controller, options)` creates one optional owner for live camera interpolation and whole-map fade-in. Construction attaches lifecycle/input listeners but starts no animation, requests no frame and changes no style. It uses the map element's owning window, with no global frame polyfill. Applications can inject a deterministic scheduler and reduced-motion media resource.

```ts
import {createMapMotion} from '@neural-maps/web';

const result = createMapMotion(controller, {
  duration: 350,
  easing: 'easeInOut',
  reducedMotion: 'respect'
});
if (result.status === 'ok') {
  const motion = result.value;
  const camera = await motion.animateCamera({zoom: 2, panX: 0, panY: 0});
  if (camera.status === 'invalid') console.error(camera.diagnostic);
  // Disposing the map also disposes this owner.
}
```

Camera ticks call `setCamera` or `setInsetCamera`; they never call `update`/`updateOptions`, replace source data, interpolate geographic boundaries, fabricate intermediate regions or clone coast geometry. Frame layouts and base features remain shared during camera-only interpolation. `fadeIn()` changes only the owned Web root's inline opacity. It includes all rendered overlays while leaving the map frame unchanged.

## Configuration and completion

Defaults are `duration: 300`, `easing: 'easeInOut'`, `maxDuration: 10000`, `maxFrames: 10000`, `reducedMotion: 'respect'` and `controlled: 'reject'`. Durations can be zero and must fit the configured maximum; the maximum cannot exceed 60,000 ms. Frame budgets are positive integers up to 100,000. A stalled or invalid injected clock cannot retain an unlimited frame loop.

Built-in easings are `linear`, `easeIn`, `easeOut` and `easeInOut`. A custom function receives normalized intermediate progress and must return a finite value in `[0, 1]`. Start/end states are exact and do not depend on a custom function's endpoint rounding. Camera zoom and pan components interpolate within validated endpoint limits. A target object remains caller-owned and mutable; subsequent mutations do not change the accepted target.

- `animateCamera(target, {viewId?, duration?, easing?})` animates `main` by default, or an existing independent inset.
- `fadeIn({duration?, easing?})` fades from zero to the root's existing computed opacity.
- `cancel()` stops current work and leaves its last applied camera in place.
- `destroy()` stops current work and releases scheduler, media, input and map subscriptions. It is idempotent.
- `getState()` returns immutable status metadata, including request ID, kind, view, normalized progress, reduction, application and cancellation reason.

Both animation methods return `Promise<MapResult<MapMotionState>>`. Normal completion/cancellation resolves `ok` with `status: 'finished'`, `'cancelled'` or `'destroyed'`; inspect that status before assuming completion. A malformed target, invalid option, camera/easing/scheduler/resource failure or exhausted frame budget resolves `invalid`. Promises do not remain pending after cancellation or destruction. A valid new request supersedes the previous request; invalid replacement parameters preserve current work.

Observers are optional. `onState` receives state transitions and intermediate progress; its exceptions are reported through `onError` without stopping valid work. Observer failures cannot retain frame resources. If a map camera callback itself throws, the motion ends with a diagnostic and keeps the last camera already applied by the map.

## Ownership and interruption

Source replacement, measurement/layer data updates, projection changes, viewport changes, independent view removal, changed layout/limits/control state and external camera updates cancel stale motion. Pointer/touch start, wheel, double click, native gesture start, navigation keys and window blur/resize give control back to the user. Compatible styling or selection updates can coexist with a camera animation when they preserve its source, view and camera.

The owner distinguishes its synchronous camera events from external updates, including an application applying a controlled proposal. Motion started from an event callback does not mistake the transaction that produced its initial frame for a later external change. Reentrant animation requests retain the latest valid request.

A fade temporarily owns only `opacity`, including its inline priority. Completion/cancellation restores the exact prior inline value and priority, or removes only that temporary property when no prior inline opacity existed. If application code changed opacity meanwhile, the owner leaves that new value intact. Another motion owner cannot acquire an already owned fade property. No stylesheet, unrelated inline property or global transition rule is modified.

## Controlled cameras

A configured root or inset camera remains application-controlled. Camera animation rejects it by default with `MOTION_CONTROLLED_CAMERA`; there is no implicit opt-out from control semantics.

Explicit `controlled: 'propose'` mode emits normal camera proposals. The application can apply them using its existing callback:

```ts
let controller;
const options = {
  camera: {zoom: 1, panX: 0, panY: 0},
  onCameraChange(camera) {
    controller.updateOptions({camera});
  }
};
// Create controller with options, then:
const motion = createMapMotion(controller, {controlled: 'propose'});
```

Without application acceptance, a proposal-mode animation can finish its timeline while the map stays still. Its returned `applied` field reflects whether the final camera actually equals the target; timeline completion alone is not a claim of visual application. Camera callbacks still receive mutable proposals; changing one cannot mutate the motion target or the map's owned camera.

## Reduced motion and platform resources

`respect` uses `(prefers-reduced-motion: reduce)` from the owning window or injected `getMedia`. `always` always reduces motion to an immediate endpoint; `never` explicitly opts out of that preference. If the preference becomes reduced during a camera animation, the owner finishes at the validated target and cancels the queued frame. A reduced fade never flashes opacity zero. Turning the preference off does not restart finished work.

The optional scheduler implements `now()`, `request(callback)` and `cancel(handle)`. Frame callbacks must be asynchronous, timestamps finite and monotonic in the same timebase as `now()`, and handles nonnegative integers. Missing browser frame APIs produce a diagnostic when animated work is requested; immediate/reduced operations remain available. Scheduler resources and media query objects are not frozen or globally replaced.

## Drilldown and framework attachment

Pass `transition` to `createDrilldown` to fade each level once its source and camera have committed. The same options apply when drilling down and returning to an accepted ancestor. The navigator owns the fade and releases it when navigation is cancelled or superseded. The fade respects reduced motion, runs on the owning window and leaves stored camera, selection and source data intact.

```ts
const navigation = createDrilldown(controller, {
  root,
  levels,
  transition: {duration: 240, easing: 'easeOut', reducedMotion: 'respect'},
});
```

The operation result and breadcrumbs reflect the accepted level immediately. `transition: false` or an omitted option keeps navigation immediate. Loading a missing or invalid level leaves the current source visible. Applications can also create a separate motion owner for explicit camera operations and fades.

Angular consumers can attach the same owner in `mapReady`; static SSR output remains static. Other frameworks use the Web controller directly. This module does not claim geometry morphing, animated data interpolation, animated cluster membership, physical-device smoothness, screen-reader acceptance or complete Highcharts animation parity. The deterministic tests and Chromium loopback fixture cover intermediate frames, exact camera endpoints, opacity restoration and native reduced-motion preference changes. Physical device acceptance remains separate.
