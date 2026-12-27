# Animating accepted map updates

Attach `createMapDataMotion` from `@neural-maps/web/motion` to an existing map. It follows normal data and visibility transactions, including legend toggles and `updateMapLayers` batches.

```ts
import {createMapDataMotion} from '@neural-maps/web/motion';
import {updateMapLayers} from '@neural-maps/web/data';

const animation = createMapDataMotion(map, {
  layers: ['ports', 'connections'],
  duration: 260,
  easing: 'linear',
  reducedMotion: 'respect',
});
if (animation.status === 'invalid') throw new Error(animation.diagnostic.message);

const update = updateMapLayers(map, [{
  action: 'patchPoints',
  id: 'ports',
  changes: [{id: 'harbor-a', coordinate: [-4.2, 50.3], value: 36}],
}]);
if (update.status === 'invalid') throw new Error(update.diagnostic.message);
```

`updatePointLayer` and `updateMapLayers` rebind flows to the updated original point identities in the same transaction. Compatible point coordinates, radii, colors, route widths, ribbons and endpoint geometry interpolate in their owning view. Scalar changes interpolate through their mapped visual properties. Layer exits and entries interpolate opacity. Labels with compatible structure follow their positions. If the same identity changes shape or clipping structure incompatibly, its existing and new presentations crossfade. Source area boundaries use their exact paths.

The accepted frame takes effect immediately for selection, tooltips, legends and export. Transient visuals have no interaction or accessibility identity. A new compatible update starts at the last painted pose. Picking a committed item ends the transition so its accepted interaction state appears immediately. Invalid data transactions preserve both the accepted scene and its current animation.

Omit `layers` to include source regions, markers and all compatible layers. For a bitmap point surface, the animation temporarily draws its complete owning layer batch so unaffected points stay visible. Combined work across previous and current views is bounded by `maxPrimitives`, `maxCharacters` and `maxFrames`. Source replacement, changes in projection or view dimensions, and budget exhaustion apply the accepted scene immediately. `getState()` and `onState` report the outcome.

Frameworks may reconstruct equivalent appearance, theme, pattern configuration and layer-order objects while updating data or routes. Such equal accepted plain configuration values remain compatible, including when record property order differs. Array order still matters, as do function references, prepared pattern registry identity and point-image resource owner identity. Actual presentation changes apply the accepted scene immediately. Comparison first checks identity, then compares only accepted presentation snapshots within a fixed field/depth budget; exceeding that budget also applies the accepted scene immediately. Reusing unchanged options or updating only the affected layer remains the lowest-cost approach.

The owner respects `prefers-reduced-motion` by default and responds to preference changes. Set `duration: 0` or `reducedMotion: 'always'` for immediate rendering. `cancel()` shows the accepted frame immediately. Destroying the map releases the animation owner, or call the owner's `destroy()` independently.

Use `createMapMotion` for explicit camera and entry animations and `createMapClusterMotion` for split and merge camera animations. The base `@neural-maps/web/map` entry does not load these owners.

The deterministic checks run through `npm test`. Browser verification with a local Chromium installation and Playwright is available through `node tooling/verify-data-motion-browser.mjs`.
