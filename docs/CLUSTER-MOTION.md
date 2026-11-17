# Optional cluster split/merge motion

`createMapClusterMotion(map, options)` adds a bounded presentation owner to an already mounted Web map. It does not prepare data, change clustering decisions, modify coordinates or create another geographic engine. Core continues to produce the accepted target scene; this owner moves temporary glyphs between original source memberships.

```ts
const result = createMapClusterMotion(map, {
  duration: 240,
  maxGlyphs: 1024,
  maxMembershipVisits: 100_000,
  respectReducedMotion: true,
  onState(state) {
    // active / reason / diagnostic describe motion or an explicit snap.
  }
});

if (result.status === 'ok') {
  const motion = result.value;
  // motion.cancel(); motion.refresh(); motion.getState(); motion.destroy();
}
```

The default cohort contains source point layers with clustering enabled, including their unclustered original children after zooming in. `layers` can select explicit original layer IDs. Main and inset scenes keep independent local view coordinates, projection/layout references and slot ownership. An animation overlay attaches to each affected original point slot, inheriting its existing frame/inset clipping and custom layer order. It never moves points into a global foreground.

## Continuity and original membership

Each target update samples the **last displayed presentation**, including a split or merge still in flight. It reuses persistent presentation identities and starts the next motion from those sampled positions and opacities. It does not restart from the previous Core target or advance a theoretical animation frame that was never drawn. For compatible camera changes, a view-transform delta carries displayed positions into the new view pixels, matching the owning map's camera preview.

Original member IDs determine split/merge associations. A split starts children at their previous aggregate's position; a merge uses the overlapping original memberships to derive its starting center. Incoming and outgoing glyphs crossfade. Old and new counts may coexist during that bounded fade; only accepted native target glyphs remain after completion. Core cell IDs can be reused for different memberships, so the owner verifies member identity before reusing a presentation key. Private presentation keys are separate from source IDs.

Matching indexes retain original member strings rather than copying source data or joining large source-ID strings. The kernel is linear in visited memberships/overlaps under an explicit work cap. It does not compare every old group with every new group. No Core `frame.points` or `PointLayerFrame.points` collection is expanded: bounded snapshots use `getVisiblePointAt` and `drawCount`. A source cluster whose membership is too large for the configured budget snaps explicitly.

SVG geometry is prepared once per accepted target update with the existing point serializer, symbol resources, pattern model and accepted PNG resource store. RAF ticks update position, shape scale and opacity; they do not replan maps, serialize paths, load resources or allocate another set of Core points. Built-in count text stays outside symbol rotation/shape scaling. New image-resource revisions cancel transient imagery in favor of the accepted scene.

## Limits and fallback

Defaults are 240 ms, 1,024 simultaneous presentation glyphs, 100,000 membership/work visits and 2,000,000 SVG characters. Limits include outgoing plus incoming glyphs across every owning view. Configurable hard limits are 2,000 ms, 8,192 glyphs, 2,000,000 visits and 8,000,000 SVG characters. These limits describe known work/markup, not measured browser FPS or total driver memory.

Canvas/WebGL outputs can contain several contiguous point layers. The owner hides an accepted output only when **all** its layer IDs belong to the selected cohort; each animated layer still uses its own ordered SVG slot. A mixed output containing a layer outside that cohort snaps with `surface-cohort`, leaving the complete native output visible. Include the other bounded layers in `layers` or use a vector backend when appropriate. The owner does not silently hide unrelated points, force another renderer, split accepted outputs or allocate GPU contexts.

Reduced-motion preference is respected by default and is observed while motion is active. `reducedMotion: true` always disables motion; `respectReducedMotion: false` ignores the system preference. A missing RAF host, a zero duration, budgets, incompatible view layouts/projections/viewport shapes, source replacement or explicit presentation changes finish with the native accepted target. `getState().reason` and its diagnostic explain fallback; this feature does not claim every dataset can animate within its budgets. Routine camera zoom changes with compatible layouts rebase continuously. Source/projection replacement is not interpreted as a movement between invented coordinates.

`onState` runs at starts/terminal transitions, not once per glyph or RAF tick. Observer exceptions cannot prevent cleanup. Configuration and dense layer-ID arrays are copied through own data descriptors at construction; option accessors, symbols, unknown fields and sparse arrays are rejected. Additional scheduler host state stays opaque and is never enumerated. Caller-owned containers remain mutable and are never frozen. Scheduler callbacks are captured once in a plain own-method record, retaining their host state but ignoring later method replacements. An optional `scheduler: {now, request, cancel}` supports host integration and deterministic tests; `request` must schedule asynchronously and its timestamps must use the same finite clock as `now`.

## Picking, export and lifecycle

Picking, hover, keyboard references, tooltips and selection always use the **accepted Core target frame**, including during motion. They do not pick transitional screen positions or expired aggregate IDs. The overlay is noninteractive, contains no native `data-point` targets/tab stops and is hidden from accessibility APIs. General map labels and other data/UI remain in their accepted target scene; this owner animates the selected point glyphs and built-in aggregate counts.

SVG/bitmap/image/PDF/print exports use the final committed scene with no transient duplicates. Native Canvas pixels remain intact while only their CSS visibility is leased. Original SVG glyph opacity is restored only when the lease still owns that value. Cancellation, reduced motion, source changes, map destruction and repeated destruction remove overlays, restore leases and cancel pending RAF callbacks. No late callback can recreate a destroyed map. A successfully constructed owner is automatically destroyed with its map.

Automated tests exercise authentic Core scenes, source memberships, split/merge and reused cell IDs, rapid reversal and between-RAF targets, explicit budgets/reduced motion, custom slots, Canvas cohort rejection, independent clipped insets, PNG resources/count text, committed-frame picking/export and teardown. Injected RAF/Canvas/PNG codecs verify state and DOM commands. Real browser pixel continuity, mobile GPU behavior, hydration and frame rate require separate physical/browser validation.

## Chromium continuity check

The optional `npm run check:browser` also exercises native Chromium RAF, a split followed by a rapid reverse zoom, exact continuity of retained presentation keys after the camera delta, final-scene export, original prepared-source identity, cleanup and a reduced-motion preference change. This complements the injected-clock tests; it is not a physical-device or FPS guarantee.
