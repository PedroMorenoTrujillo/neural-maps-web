# Optional WebGL2 point renderer

`pointRenderer: 'webgl'` requests a WebGL2 backend in `createMap`. The opt-in `auto` mode chooses WebGL2 for a view with at least 50,000 source points and at least 10,000 glyphs to draw, provided the view has no image symbols and meets the configured Canvas threshold. Smaller visible scenes use SVG or Canvas2D. Omitting the option retains the SVG/Canvas2D policy. The high-level map owns one shared private GPU scratch. Each completed batch is copied into a separate Canvas2D output. Views and batches independently fall back to Canvas2D and bounded SVG. Geographic data, original IDs and CPU picking do not depend on the drawing backend.

```ts
const result = createMap(host, preparedMap, {
  pointLayers: [preparedPoints],
  pointRenderer: 'webgl',
  onPointRendererFallback(diagnostic, viewId) {
    console.info(viewId, diagnostic.code);
  }
});
```

The actual view backend is exposed on `.nm-map-surface` / `[data-map-inset]` as `data-point-renderer="webgl|canvas|svg|mixed"`. Fallback adds `data-point-renderer-fallback` with its diagnostic code. The observer runs after painting, deduplicates an unchanged diagnostic per view, catches observer exceptions, and stops on destruction. Recovery clears the fallback attribute. Explicit `canvas` and `svg` never request a GPU context.

The lower-level owner is also exported for integrations that manage their own surfaces and budgets:

```ts
createWebglPointRenderer(canvas, {
  maxPoints: 1_000_000,
  maxBufferBytes: 67_108_864,
  maxColorCacheEntries: 1024,
  onFallback(diagnostic) { /* Parent selects its existing fallback surface. */ },
  onInvalidate() { /* Parent requests a redraw after context restoration. */ }
}): MapResult<WebglPointRenderer>

owner.paint(frame, pixelRatio, viewId): boolean
owner.getState(): WebglPointRendererState
owner.dispose(): void
```

Creation compiles shaders and allocates GPU handles, but does not draw or start a render loop. `paint` returns true only for a complete supported frame, including an empty frame. False means the parent must hide the GPU surface and paint the existing Canvas2D/SVG fallback. Diagnostics are available in the creation result, `getState().lastDiagnostic` and `onFallback`. Repeated identical fallback diagnostics are deduplicated. Caller callback exceptions do not interrupt resource cleanup.

The GPU canvas must be separate from the Canvas2D canvas. A canvas cannot be switched between WebGL and 2D contexts after acquiring one. The owner never calls `getContext('2d')`, changes Core data, fetches resources, replaces geographic coordinates or handles CPU picking. For inset views, pass the inset's own frame and actual view ID; the parent must apply its existing inset field mask and placement. The owner paints its rectangular local surface and does not infer territorial bounds.

## Geometry and attributes

One `drawArraysInstanced(TRIANGLE_STRIP, 0, 4, count)` paints a batch in streamed Core layer/point order. `gl_VertexID` generates the quad, so there is only one instance buffer and no quad vertex buffer. All instance attributes have divisor 1.

Each instance occupies 32 bytes:

| Offset | Data |
| --- | --- |
|0 | Float32 pixel x, y, logical radius and stroke width |
|16 | Float32 rotation in radians and Core symbol index |
|24 | RGBA8 fill, with opacity quantized to 1/255 |
|28 | RGBA8 stroke, with the Core stroke opacity of 1 |

Core geographic positions and measurements remain unchanged in their original precision. Only disposable drawing attributes use GPU precision. Point and bubble radii, negative styling, symbols, rotation, colors and opacity come from `visitPointLayer`; this module never reads the lazy `PointLayerFrame.points` array or constructs `PlannedPoint` objects.

The shaders use `highp` floats. Circles use analytic distance. The other six symbols use the exact unit polygons supplied by `pointSymbolVertices`: square, diamond, triangle, triangle-down, cross and star. The fragment shader applies inverse rotation, even-odd polygon containment and distance to polygon edges, including concave cross/star glyphs. Stroke uses centered distance coverage; derivatives provide antialiasing. Output is premultiplied and uses `ONE / ONE_MINUS_SRC_ALPHA` blending, matching fill opacity followed by an opaque Core stroke mathematically. Actual driver/pixel equivalence has not been established.

## Budgets and unsupported features

The default limit is one million instances. `maxBufferBytes` bounds retained CPU staging plus GPU instance payload and the 700 byte glyph uniform upload. At full default capacity, the accounted instance payload is 64,000,000 bytes plus those uniforms. CPU staging grows geometrically within both limits and is reused; the same GPU buffer handle is resized only on capacity changes. Uploads include only the populated prefix. `getState` exposes allocated capacity and accounted payload bytes.

This is a payload budget, not a promise about physical driver memory, framebuffer storage, transient reallocations, shader/program allocations or JavaScript heap overhead. Device-pixel ratio is capped at 3, dimensions at the supported renderbuffer limit/8192, and bitmap area at 16,777,216 pixels. The bounded color parser uses a FIFO cache of six-digit Core HEX colors; cache size 0 disables storage.

Cluster count labels and patterns actually assigned to visible points/bubbles require fallback. They are never silently omitted. Region-only patterns do not force fallback, and their rules can skip per-point capability resolution. Pattern callbacks already captured by the frame are not rerun by the GPU renderer. A frame that exceeds budgets or has unsupported point content is rejected before any instance draw, and old GPU content is cleared. Future valid frames can use the same owner.

Vector SVG uses the CPU/Core serializer with an explicit 20,000-glyph budget. Image/PDF/print exports capture accepted copied outputs in their exact source slots, with complete vector geometry and legends. They do not directly read GPU scratch or build a million-glyph SVG. See [composition and export limits](LAYER-COMPOSITION.md). CPU hit testing, keyboard navigation and source identities remain unchanged. Controller integration retains the existing SVG scene and its markers, routes and labels; annotation/selection overlays remain above the point bitmap, inset backgrounds and field masks retain their existing placement, and gestures transform every active owning-view point and vector output exactly once, leaving fixed screen UI unchanged.

## Lifecycle

Controller integration retains the last accepted copied pixels on context loss and queues a bounded, coalesced transaction to install a complete fallback scene. It removes inactive GPU owners when switching away from WebGL and disposes all view surfaces when an inset or map is removed. Pending invalidation cannot revive a destroyed map.

The owner subscribes to `webglcontextlost` and `webglcontextrestored`. Loss calls `preventDefault`, drops invalid GPU handles and requests fallback. CPU staging can remain for bounded reuse. Restoration requests invalidation; shaders, uniforms, VAO and buffer are recreated lazily on the next paint. `dispose` removes listeners, deletes valid GPU objects, releases staging/cache references, clears the bitmap and is idempotent. A disposed canvas can receive a new owner; one canvas cannot have two simultaneous owners.

## Evidence and remaining validation

Node tests use a mock GPU and real Core frames. They cover context/capability failure, shader compile and program link failure cleanup, uniform data from all seven Core glyphs, bubble area radii and zero/null/negative values, opacity/color/rotation attributes, bounded buffer reuse/growth, fallback for clusters/assigned point patterns, permitted region-only patterns, context loss/restoration, disposal, dense streamed layers and input validation.

Controller and compositor tests cover explicit opt-in, shared scratch with independent main/inset/batch outputs, CPU callbacks, unchanged coast nodes, SVG/CSV export, per-view cluster fallback, patterned SVG fallback, context loss/restoration, mode changes, observer deduplication, touch previews and complete final SVG fallback.

Mocks verify commands and metadata. They do not compile GLSL on a driver, rasterize pixels, measure GPU memory or establish FPS. Required next checks are real WebGL2 compilation across desktop/mobile browsers; image comparisons for every glyph/rotation/radius/stroke/opacity/DPR including concave symbols; `WEBGL_lose_context` restoration; exact fallback surface switching and inset masks; and browser performance/memory measurements on representative hardware. No performance advantage or complete rendering parity is claimed by this prototype.
