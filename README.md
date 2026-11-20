# @neural-maps/web

Independent JavaScript/TypeScript renderer for Neural Maps. Its runtime dependency is `@neural-maps/core`; production source uses that package's public exports. Core source is not duplicated in this repository.

Web owns SVG/Canvas rendering, pointer/touch/keyboard interaction, DOM lifecycle and SVG/CSV/PNG export. Prepared source geometry, camera math and picking stay in Core. Angular is an optional adapter in another repository; Web does not depend on it or on Neural Charts.

Public optional entries are `/map`, `/data`, `/sonification`, `/motion`, `/responsive`, `/composition`, `/heatmap`, `/accessibility` and `/ssr`. Import `createMap` from `@neural-maps/web/map` to defer optional owners; the existing root remains a compatible broad barrel. `npm run check:modules` verifies real extracted package imports, strict types, SSR-safe import, exact dependencies and deferred chunks. See [optional-module contracts and measurements](docs/OPTIONAL-MODULES.md).

```ts
import {createMap, prepareMap, preparePointLayer} from '@neural-maps/web';
const geographic = prepareMap(input, {idProperty: 'code', source});
const points = preparePointLayer([
  {id: 'madrid', name: 'Madrid', coordinate: [-3.7038, 40.4168], value: 50},
], {id: 'cities', type: 'bubble'});
if (geographic.status === 'ok' && points.status === 'ok') {
  const result = createMap(document.querySelector<HTMLElement>('#map')!, geographic.value, {
    pointLayers: [points.value], pointRenderer: 'auto',
    onPointSelect: point => console.log(point.id),
  });
  // Dispose result.value.destroy() when its owning view is removed.
}
```

Canvas is selected automatically at 2,000 visible drawing items and falls back to SVG if a 2D context is unavailable. Explicit `pointRenderer: 'webgl'` enables a bounded WebGL2 point backend; it streams batches through one private GPU scratch into independent accepted Canvas2D outputs and falls back independently to Canvas2D, then bounded SVG. `onPointRendererFallback(diagnostic, viewId)` and `data-point-renderer` / `data-point-renderer-fallback` expose the actual choice. GPU mode is opt-in and has no real-driver/FPS acceptance yet; see [WebGL details](docs/WEBGL.md). Server/vector SVG uses the same Core scene with an explicit 20,000-glyph limit. PNG/JPEG/WebP, PDF and print embed accepted point bitmaps for dense scenes. See [layer composition and export limits](docs/LAYER-COMPOSITION.md). `exportPointsCsv()` includes original offscreen and clustered point rows. Physical-device, real-browser and screen-reader acceptance remain pending; current integration checks use Node/linkedom and mocked Canvas.

## Additional local APIs

- `prepareAreaLayer` and `prepareGeoHeatmapLayer` provide independent areas and explicitly derived measurement cells. `prepareTileLayer` provides four cartogram shapes; grid positions are not administrative boundaries.
- Point layers accept grid, k-means, optimized k-means, automatic and custom clustering. Membership stays attached to the original data; cluster activation fits the original members. `prepareRegionBubbleLayer` anchors measurements inside source regions and reports unmatched IDs.
- `prepareFlowLayer` accepts coordinate or point-ID endpoints and arrow/mushroom terminals. Flow links are schematic quadratic curves. Core picking follows the actual curve even at high zoom; live linked endpoint updates remain pending.
- `setView`, `fitBounds`, configured `zoomLimits`, named layer legends, `setLayerVisibility`, `captureState` and `restoreState` share the same source ownership. Hidden series retain their originals and exports.
- `createProjection` and `registerProjection` are reexported from Core. Globe rotation and clipping use Core rather than browser-specific geometry.

`createDrilldown(controller, {root, levels?, load?, onChange?, onError?})` is an optional navigator. Each level supplies an actual prepared source and explicit `links: {sourceFeatureId: childLevelId}`. A loader receives `{signal, from, featureId}`; cancelled/stale loads cannot replace the map. `drillFeature`, `drillTo`, `drillUp(index?)` and `getState().path` support breadcrumbs. Returning restores the latest parent camera, selection and options. Destroying the map cancels pending navigation. The engine infers no administrative hierarchy. Do not independently replace the controller source while a navigator owns it; reset/recreate the navigator for a new root. Animation remains pending.

For XYZ backgrounds, `prepareRasterLayer` requires a URL template and explicit source metadata; use `projection: 'mercator'` and `rasterLayers: [layer]`. Web reuses visible SVG images, aligns them during affine gesture previews, reports `onRasterTileEvent`, displays linked attribution and releases retired images/listeners. Browser HTTP/image caching owns resource reuse; a separate offline/LRU cache and level transitions are not implemented. Provider conditions, API keys and access policies belong to the caller/provider adapter.

SVG exports preserve external tile references and attribution. PNG export embeds CORS-loaded images before rasterizing the SVG, uses at most six simultaneous tile decodes and fails on missing/CORS-blocked images. Temporary tile canvases are released. This path has mocked-image/Canvas tests; real browser/provider acceptance is still pending. The local showcase defaults to technical fixture tiles and offers an explicit OpenStreetMap selection.

`parseCsv` and `readMapCsv` are reexported from Core. `readHtmlTable(element)` reads immutable cell text from an existing table without interpreting its markup. Header, row/column/text budgets and rectangular shape are checked; merged/nested tables require explicit caller mapping. The CSV showcase supports editable text, mapped columns, alternate delimiters, decimal comma, unmatched-key reporting and atomic rejection of invalid input.

`createDataLoader(controller, {load, intervalMs?, autoStart?, onState?, onError?})` is an optional measurement acquisition owner. `load({signal, data})` returns an array of `MapDatum`; Core validates it before committing. New refreshes abort old requests; stale results, invalid rows and geometry replacements cannot overwrite the current view. `refresh`, `start`, `stop`, `destroy` and `getState` support manual or periodic acquisition. Polling starts its next interval only after settlement, at a minimum interval of 250 ms. Stopping before automatic startup prevents a load; destroying the map aborts and disposes the loader. The library adds no service-specific network client. Connect spreadsheet/HTTP clients through the loading callback.

## Insets, labels and tooltips

Use `insets` to display territories in independent views while retaining their original source identities. Each view owns SVG/Canvas surfaces and pan/pinch/keyboard navigation. `setInsetView`, `setInsetCamera`, `zoomBy(factor, viewId)` and `resetView(viewId)` address a child camera. An explicit inset `camera` is controlled: `onInsetCameraChange(id, camera)` proposes changes. Compatible uncontrolled cameras survive data refreshes/resizes and snapshots. Source exports contain originals once. SVG/PNG serialization includes the child scenes; geographic routes between separate views still need defined cross-view behavior.

`showLabels` enables region/tile labels. `labels` adds `kinds` and `layers` overrides, plain-text `formatter(context)`, priorities, positions, offsets, font/halo styles and collision budgets. Null/false suppresses a label. Default limits are 10,000 candidates and 1,000 placed labels per view; dense point labels use bounded random access rather than materializing all point objects. `getMapLabels(frame, options, viewId)` exposes accepted labels and budget flags. Exact host text metrics are optional; default estimates cannot certify font-specific pixel collisions. Rotation, connectors, rich text runs and adaptive contrast remain open.

`tooltip` supports `position: 'pointer' | 'point' | 'fixed'`, fixed corners, offsets, width and tap policies. Its formatter receives a typed `MapItemContext` with the source ID, value, kind, layer and view plus the corresponding region/point/route/tile/marker. Return text or `{title, lines}`, or null/false to hide. Content is inserted through text nodes. Optional `showDelay`, `hideDelay` and `stickOnContact` control pointer timing and contact, while focus and taps remain immediate; their defaults preserve the existing behavior. Descriptions are removed on dismissal/destruction. Shared multi-layer content is supported; interactive custom slots, outside/portal and split panels remain separate work. See [timing and contact](docs/TOOLTIP-TIMING.md). Physical-device and screen-reader acceptance is still required.

## Point symbols

Point layers accept `symbol` and `rotation` defaults plus per-point overrides. Symbols are `circle`, `square`, `diamond`, `triangle`, `triangle-down`, `cross` and `star`; rotations accept degrees in [-360, 360]. All shapes fit within the configured radius and keep their pixel size on camera zoom. Cached immutable unit polygons drive SVG paths, streamed Canvas vertices and contour picking. Circles keep their native drawing fast path; cluster glyphs remain circles. Source coordinates, IDs and memberships remain unchanged. Image markers, custom factories and complete per-point styles are still pending.

Canvas drawing reuses each symbol polygon across consecutive points and streams vertices without allocating per-vertex tuples. Each bitmap is bounded to 16,777,216 pixels and an 8,192-pixel side; large logical views reduce raster resolution. Insets allocate against their displayed size rather than their virtual layout size. Geographic data, picking coordinates and vector exports retain their original precision.

## Optional point editing and linked updates

`createPointEditor(controller, {onCommit, layers?, axis?, bounds?, snap?, constrain?, onPreview?, onCancel?})` attaches one optional editor to the Web owner. It previews a single glyph and emits an immutable `PointEditProposal`; it never mutates source points itself. Apply accepted proposals with `patchPointLayer(previous, [{id, coordinate}])` or by preparing a replacement point layer. Value/style patches reuse Core projection and spatial caches; coordinate patches currently rebuild the index when planned. `updatePointLayer(controller, replacement)` replaces an existing source and rebinds its ID-based flows in one transaction, preserving the other point layers. Set `rebindFlows: false` explicitly when retaining previously resolved routes. Invalid/dangling links leave the current scene unchanged.

Dragging has a movement threshold, skips clusters and can be limited to layers and one coordinate axis. Snap spacing is in degrees; geographic bounds can cross the antimeridian. A constraint can return adjusted coordinates or null. The original view owns coordinate conversion; dragging across another inset field is ignored. Scene replacement, cancellation, multitouch and destruction release the preview/capture. Touch respects the map's page-scrolling mode. Real browser pointer capture and mobile gesture acceptance remain pending; current tests use Node/linkedom.

The module follows the map's destruction lifecycle. Its controller also supports `cancel()` and `destroy()`. `MapController.getElement()` exposes the owned Web root for optional integration modules; `hideTooltip()` clears transient hover content without changing the scene. Angular applications can attach the editor through `mapReady` and apply proposals through signals; the showcase includes a strict-template example.

## Color legends

`showLegend` now enables scalar legends for measured regions and visible area/tile layers as well as layer controls. `colorLegend: false` hides only scalar legends. `colorLegend` configures `orientation`, corner `position`, width/length, title, numeric `formatValue`, explicit `tickValues` or automatic `tickCount`, missing-data swatches and class `pageSize`. `regions` and `layers[id]` override rules independently. Gradient palettes and class precedence come from the same Core compiler that colors the geometry; reversed gradients, logarithmic scales and constant domains therefore match the displayed data.

`getColorLegends(frame, options)` exposes immutable legend primitives and original layer contexts. Numeric label density is limited by the own collision planner; default labels use compact scientific notation for extreme magnitudes. Class legends normally show every class together, wrapping compactly in horizontal orientation. They do not introduce pagination on resize. Exceptionally large class sets above 100 require an explicit presentation budget. Applications that explicitly configure `pageSize` can use `setColorLegendPage(id, page)` and `onColorLegendPageChange(context, page)`; that optional state survives snapshots without removing source measurements. Hidden layers remove their associated scalar legend.

Map SVG/PNG includes legends inside their map viewport. Long stacks can scroll in Web and are cropped to the map viewport in map exports; `exportColorLegendSvg()` or the DOM-free `renderColorLegendsSvg(frame, options)` exports the complete legend stack for the configured current class pages. `maxLegends` defaults to eight, with an explicit remaining-scale count. Shared named axes, category keys, patterns, class filtering, exact host-font layout and full browser/RTL acceptance remain open.

## Anchored annotations

`prepareAnnotationLayer(data, {id, name?, enabled?, maxAnnotations?})` creates an immutable overlay layer. Add it through `annotationLayers`. Labels with connectors, circles, rectangles, polylines and polygons use explicit Core anchors: coordinates, regions, points, areas, tiles, routes or view-local screen pixels. They retain their own IDs and never create map features. Input geometry/style objects remain mutable; the prepared models capture only recognized fields.

`getMapAnnotations(frame, options)` reports planned items, original counts and unresolved anchors. Entity IDs resolve to existing visible objects; absent/hidden entities do not become fictional anchors. Map items follow their view's camera; screen notes stay fixed during camera previews. Live vector overlays sit above point Canvas, matching SVG exports. Mixed-view paths remain unresolved, and a single shape cannot mix map and screen anchors. Labels use deterministic font estimates; full editing/rotation/custom shape controls remain open.

`onAnnotationSelect(item)` receives the original layer/item identity and resolved anchors. Annotation controls take priority over points underneath. Without a callback, annotations remain descriptive overlays. `exportAnnotationsJson()` preserves every source annotation, including disabled/unresolved records; `readAnnotationsJson(text, {maxCharacters?})` imports this bounded schema through the same validators. Parent annotations restore after drilldown; child levels configure their own layers. Angular fallback uses the same primitives and `annotationSelect` output.

## Charts anchored to map entities

Inject `createChart` from `@neural-charts/web` into `createNeuralChartsComposition` from `@neural-maps/web/composition`. Each item resolves its original entity, view, label and local dimensions. Use `sourceInteraction: {activate: true}` to route chart point activation through the map's normal interaction policy. The resolver receives `context.selected` for current region or area selection and can supply the corresponding Charts `selectedPoints`. An optional `sourceInteraction.activePoint` maps a hovered source to the native Charts highlight and tooltip.

Compact miniatures export the plot and its data labels. Set native Charts `legend.visible: true` to fit the chart card and its interactive legend into the item and include the legend in vector exports. Share the Charts `onHiddenSeriesChange` and Maps `setLayerVisibility` callbacks through application-owned state where the series represent the same data. Use `composition.refresh()` when external presentation state changes. Map SVG, raster and PDF exports consume the current vector composition and its original anchors.

## Optional sonification

Map lifecycle and integration events are documented in [docs/EVENTS.md](docs/EVENTS.md). `onEvent` observes the initial mount; `controller.subscribe(listener, {types})` attaches independently owned observers that survive source changes. Angular forwards them through `(mapEvent)`.

`createSonification(controller, options)` plans an immutable Core score without creating audio or timers. Its source is the map's original regions by default, or `{type: 'points' | 'areas' | 'tiles' | 'routes', layerId}`. Point sources retain every original behind clusters; area sources use actual source identities and exclude unmatched measurements. Zero remains a measurement, while nulls can be skipped or timed as rests. Core timeline options make sampling and note/duration budgets explicit.

`mapping(observation)` can use a secondary measurement, source position or feature property to set pitch, stereo, order, duration, gain, instrument or speech text. Mapping receives the original immutable map feature or layer datum and distinguishes `value`, `null` and `absent` availability. Point positions use their source coordinate space, tiles use grid positions and route positions identify the first vertex. A feature exposes its full original geometry, including inset components. A feature's `position` is defined for Point geometry. The callback runs at construction and when `play()` prepares a new score. Camera movements, selection and event navigation use the prepared score.

```ts
import {createSonification} from '@neural-maps/web/sonification'

const sound = createSonification(map, {
  source: {type: 'points', layerId: 'cities'},
  timeline: {order: 'ascending', instrument: {harmonics: [0.65, 0.22, 0.1], attackMs: 8, releaseMs: 20, midiProgram: 8}},
  mapping(point) {
    if (point.type !== 'points' || point.coordinateSpace !== 'geographic') return
    const longitude = point.position[0]
    return {
      pitchValue: point.original.colorValue ?? point.value,
      orderValue: longitude,
      pan: longitude / 180,
      durationMs: point.value === null ? 100 : 180,
      speech: `${point.name}. Original longitude ${longitude.toFixed(2)} degrees.`
    }
  }
})
```

Only `play()` or `resume()` starts Web Audio. The owner provides `pause()`, `stop()`, `destroy()`, `getState()` and `getTimeline()`, with `onNote`, `onState` and diagnostic callbacks. Notes use oscillator/gain fades and a stereo panner when available; volume defaults to 0.2 and pan to the center. Supported waveforms are sine, square, sawtooth and triangle. A caller-supplied `AudioContext` is never closed or suspended by this module. Own contexts close on destruction, including map destruction.

Playback watches original source identity/measurements, preserves camera/style changes, and cancels stale asynchronous starts. A blocked audio resume has a ten-second bound. A delayed scheduling loop pauses at the next unplayed measurement rather than compressing missed notes into a burst. Browser timer delays can delay callbacks; physical-device latency and assistive-technology acceptance remain pending. Current coverage uses mocked AudioContext and clocks; this is a basic numerical-tone adapter, without speech, instrument libraries or synchronized multi-track composition.

## Local development

The root `package.json` is the library's release manifest. `development/` is a private npm project for build/test tools and local sibling packages; it is excluded from library archives. This keeps unpublished local package paths out of runtime dependencies. Its lockfile is committed only when the user authorizes versioning; dependency installation does not publish anything.

Use Node.js 24.15+ (or a version supported by Angular 22 when working on Angular).

```sh
npm run setup
npm run check
```

`setup` installs the locked development dependencies and links root `node_modules` to that private directory. `check` compiles, verifies available tests and creates an npm archive under ignored `artifacts/`; it does not publish. The generated `dist/`, dependency directories and archives are ignored by Git.

The libraries are experimental 0.0.2 snapshots, not complete Highcharts Maps parity. Local edits and commits are authorized for traceability. Remote repository creation, pushes, npm publication and showcase deployment are deferred until the user resumes them.

Before setup, place `neural-maps-core` next to this repository. Build/check Core first. The development lockfile links that local package while the root runtime manifest retains its release version.

```sh
npm --prefix ../neural-maps-core run setup
npm --prefix ../neural-maps-core run check
npm run setup
npm run check
npm run benchmark:points
```

The private showcase is independent at `../sites/neural-maps-showcase`:

```sh
npm run bundle:showcase
npm run check:showcase
```

These commands update/check only the local showcase vendor bundle; they do not deploy or push. The showcase can also build from its existing vendor bundle without these repositories. The functional parity inventory and source provenance are maintained by Core. The former monorepo is retained only for history.

MIT, copyright 2026 Pedro Moreno Trujillo.

The Web entry point also exports `exportSonificationMidi(timeline, options)` from Core. Export `player.getTimeline()` to MIDI without starting playback; the showcase includes this download. This exports MIDI events, not rendered audio.

Size legends use `bubbleLegend` with rules per original point layer. `getBubbleLegends` exposes the shared scene; `renderBubbleLegendsSvg` and `controller.exportBubbleLegendSvg()` export it independently. Each inset has its own reference panel in composed display units. Clusters retain the original size domain and are explicitly identified as aggregates with another size rule.

See [docs/EXPORTS.md](docs/EXPORTS.md) for bounded PNG/JPEG/WebP/PDF exports, printing, fullscreen, CORS and browser acceptance limits.

## Original data exports

`buildMapDataTable(controller, {source})` creates an immutable typed table from original regions, points, areas, tiles or routes. A layer source can specify `layerId`; otherwise it includes all its configured layers, including hidden layers and originals behind clusters or outside the viewport. IDs and route coordinates remain original. Unknown region measurements become explicitly unmatched rows rather than geography; `includeUnmatched: false` omits those rows. Region bubbles without a geographic anchor retain their source record and report an unavailable position. The `availability` column distinguishes measured zero, explicit null and absent measurements.

`exportMapData(controller, {format, source})` returns `{content, mimeType, extension, rowCount, columnCount}` inside a `MapResult`, without creating DOM, downloading files or changing the map. Formats are `html`, `spreadsheet-xml`, `json` and `columnar-json`. The standalone serializers are `renderMapDataHtml(table)`, `renderMapSpreadsheetXml(table)` and `renderMapDataJson(table, {layout: 'rows' | 'columns', pretty?})`.

HTML escapes markup and quotes formula-like text for spreadsheet HTML imports; JSON retains the original text and primitive types. Spreadsheet export is actual SpreadsheetML XML 2003 with an `.xml` extension and `application/xml;charset=utf-8`, suitable for compatible spreadsheet applications. It is not XLS or XLSX. Text cells remain typed strings without formulas, including IDs with leading zeros. Numbers requiring more precision or range than Excel supports become text cells to preserve their original decimal representation. Unsupported XML characters produce a diagnostic. Sheets split after 65,535 data rows by default; `rowsPerSheet` and `worksheetName` configure that output.

All formats enforce explicit row, cell and character budgets and fail without truncating records. Defaults are 100,000 rows, 2,000,000 cells and 16,000,000 characters; options can raise these within hard limits. Serialization is synchronous and returns a complete bounded string. JSON has the richest portable type/metadata representation; document output does not include arbitrary feature properties, map geometry or application-specific objects.

## Sonification navigation, cues and explicit speech

Sonification owners support `seek(ms)`, `playPoint(originalId)`, `playEvent(index)`, `stepPrevious()` and `stepNext()`. These preserve the original timeline and report `activeSourceId`/`activeEventIndex`; a skipped or sampled-out ID produces a diagnostic. Seeking a paused/idle score stays silent, while seeking during playback continues from that position. Event navigation plays only that event, including a rest, then finishes. Steps do not wrap at either end. An initial step selects the first event. `play()` still prepares a new score from the current original source. `followSelection: true` selects only actual region IDs for the map source; other sources remain available through `onNote`.

Optional `earcons` contain at most sixteen rules `{id, when(event), frequency, volume?, waveform?, durationMs?, pan?}`. Predicates run at actual note announcement, including timed rests, after explicit playback. Cues use the same fades, panning and teardown as notes. At most sixteen cue voices may sound concurrently; exceeding that budget stops playback with a diagnostic. Cues stop with the score or the selected event, so they cannot extend the original timeline. There are no audio effects at construction.

`createSonificationSpeech({synthesis, ownership: 'exclusive', createUtterance, ...})` is a separate opt-in owner with explicit `speak(originalEvent)`, `stop()`, `destroy()` and `getState()`. It requires an injected speech provider and a factory returning a fresh utterance. A supplied formatter takes precedence over mapped `event.speech`, then the default reads the original name and measurement. The voice can come from the provider's `getVoices()` list. Language, rate, pitch and volume are configurable, with a default fifteen-second duration budget. New requests replace this owner's active speech, and stale callbacks cannot finish a replacement.

### Two or more sources on one clock

`createSonificationComposition(map, options)` uses the same playback controls for two to eight source tracks. Each track accepts its own mapping, timing, instrument, gain and earcons. Use `order: 'simultaneous'` to overlap tracks or `order: 'sequential'` with an optional `gapMs`. Playback state exposes `activeTrackId`. When two layers use the same source ID, call `playPoint(sourceId, trackId)` to select one event.

```ts
import {createSonificationComposition,exportSonificationWav} from '@neural-maps/web/sonification'

const result = createSonificationComposition(map, {
  order: 'simultaneous',
  volume: 0.15,
  tracks: [
    {id: 'regions', source: {type: 'map'}, waveform: 'triangle'},
    {id: 'cities', source: {type: 'points', layerId: 'cities'}, volume: 0.6,
      timeline: {instrument: {harmonics: [0.7, 0.3], midiProgram: 8}}}
  ]
})
if (result.status === 'ok') {
  const score = result.value.getTimeline()
  if (score) exportSonificationWav(score, {volume: 0.15})
}
```

Supply a reserved caller-owned speech owner and a track's `speakWhen(event)` predicate to read selected mapped context during explicit playback. `tone: false` permits a track dedicated to context. If the provider is already reading a cue, subsequent speech cues are skipped while their timing and data events continue. Pause, stop, seek and teardown cancel composition-owned speech. The last active utterance can finish when music ends. WAV and MIDI export note tracks, and context-only tracks retain silence. Live earcons, platform speech and provider voice selection run in Web.

Native `SpeechSynthesis` has no API to cancel an individual utterance. Consequently the application must reserve the supplied queue exclusively for this owner and must not enqueue unrelated speech on it while reserved. Shared ownership and a provider that is already speaking/pending are rejected. If the idle owner detects foreign queued speech, it returns a diagnostic without cancelling it. Cancellation is called only while this owner has an active utterance; destruction releases the reservation. This exclusive-queue contract cannot protect unrelated speech enqueued externally in violation of that reservation. The module does not attach automatic speech to map selection or playback; applications choose explicit user-triggered integration. Browser voices, user activation policies and physical-device acceptance still require browser validation.

## Published Google Sheets CSV

`createPublicSheetLoader(controller, {url, csv?, intervalMs?, ...})` adapts a sheet explicitly published as CSV to the existing measurement loader. Its only accepted endpoint is `https://docs.google.com/spreadsheets/d/e/2PACX-…/pub?gid=0&single=true&output=csv`, using the published ID and worksheet `gid` copied from the publication settings. It does not access private document URLs, Google accounts, OAuth, API keys or Google SDKs. Publication and browser CORS access remain requirements; unpublishing or restricting the sheet makes acquisition fail.

Construction never requests data. Call `refresh()` once, or `start()` to load and enable the configured polling interval. `stop()` aborts pending work and removes polling timers; map destruction destroys the loader. Existing `createDataLoader` semantics prevent overlapping polls, give the latest refresh priority and reject results if the source geography changed. Acquisition failures preserve current measurements. Browser requests omit credentials and referrers, accept CSV, and default to `cache: 'no-cache'`; an injected `fetch` and another supported browser cache policy are optional.

`csv` uses Core `readMapCsv` options: `idColumn`, `valueColumn`, `mapKey`, `delimiter`, `header`, `decimalPoint`, and parser budgets. IDs remain text, empty measurement fields become null, and numeric zero remains zero. Dates, localized thousands separators, booleans and textual null tokens are not guessed. Only matches to existing source geography are applied. `createPublicSheetSource(options).value.load({data, signal?})` provides the lower-level `MapResult<CsvMapData>` with the original parsed table and `unmatchedKeys`, so applications can inspect unmapped rows without creating regions.

Responses must declare UTF-8 CSV and provide a readable byte stream. Defaults enforce 8 MiB, 15 seconds and the Core CSV parsing budgets; hard maxima are 64 MiB and 120 seconds. Streaming byte/character limits, unsupported text controls, invalid CSV and non-CSV account pages produce diagnostics. Abort and timeout settle even if injected acquisition ignores its signal. Diagnostics omit URLs, response bodies and underlying fetch exception text. Tests use injected local responses; Google availability and device/browser CORS acceptance require validation with an explicitly supplied published sheet.

## Accepted configuration and snapshots

A controller accepts an immutable snapshot of plain options after successful validation. Caller arrays/records stay mutable, but changing them alone does not alter the accepted map. Apply changes explicitly with `updateOptions({data: rows})`, `updateOptions(rawOptions)` or `update(data, rawOptions)`. Reapplying the same mutable object reads its current contents; mutable caller objects are never cached by identity. Invalid updates retain the previous accepted state.

`snapshotOptions` internally recognizes the frozen containers it created. A style update reuses unchanged accepted measurement arrays, marker coordinates and nested configuration; prepared geographic models and callback functions retain their identity. `captureState()` returns those owned options directly rather than cloning all measurements on each render or camera change. Inset camera descriptors are cached per immutable frame. Non-plain platform/resource objects remain opaque references, as before; function closure state remains controlled by the application.

Local camera/selection values live in the snapshot's `camera`, `selectedId`, `selectedArea` and `insetCameras` fields. Their corresponding options remain undefined when uncontrolled, including during render callbacks and restoration. Camera callbacks still receive a mutable proposal; mutating that proposal cannot change the controller's accepted local camera. Source data, historical snapshots and drilldown parent state remain intact.

Run `node tooling/benchmark-snapshots.mjs` after building for a 100,000-measurement copy/acceptance benchmark. It checks row-copy counts and records Node timings in ignored `artifacts/snapshot-benchmark.json`; it does not measure browser paint, FPS or mobile performance.

## Themes, region styles and export composition

Neural Maps owns light, dark and high-contrast skins, partial themes, source-region styles/states, font propagation, scoped CSS tokens and optional source credits. Source values/IDs remain unchanged. See [docs/APPEARANCE.md](docs/APPEARANCE.md) for the API, merge order, export-layer phases, root `setCamera` proposals and limits of external CSS overrides.

Shared overlap tooltips are optional through `tooltip.shared`, with a separate typed `sharedFormatter`. `querySharedTooltip` exposes bounded original items, exact zero/null/absent availability, explicit truncation and geographic/planar/grid coordinate spaces. See [shared tooltip API](docs/SHARED-TOOLTIPS.md).

Responsive presentation is an optional `createMapResponsive` owner. Rules apply bounded dimension conditions, preserve external changes and restore only their own options; see [responsive rules](docs/RESPONSIVE.md). Live geographic cell interpolation uses `prepareHeatmapLayerGrid` and `createHeatmapOverlay`, with original picking, cancellation and current-image exports; see [interpolation](docs/HEATMAP-INTERPOLATION.md).

CSV point/route/tile exports append an `availability` column. Point CSV also appends `source_feature_id` and keeps region-bubble rows without an anchor, leaving their coordinate fields empty. Existing leading columns retain their order; consumers should resolve columns by header.

Point/bubble/route layers can map `colorValue` through their own `colorScale`, independently of primary size/weight. Their quantitative color legends use the actual frame's full-source domain; `colorLegend.layers[layerId]` configures each axis. Canvas, WebGL, SVG and Angular fallback consume the same planned colors. Explicit point/route colors and existing negative/cluster styles retain their precedence. Source tables/JSON and point/route CSV append raw `color_value` and `color_availability`, including zero/null/absence; these fields are not replaced by inferred primary-channel values.

`interaction` configures tracking, tooltip, hover, native selection and cursor per instance, group or layer. It gates user activation in the optional selection, accessibility and point-editing owners while preserving explicit programmatic APIs and map pan/pinch. See [interaction policy](docs/INTERACTION.md).

`getMapTopologyReport` exposes the prepared source's bounded validation evidence. Polar source coast strokes use optional lazy Core boundary paths rather than stroking virtual seam/horizon cuts. Live styling, selection, insets, image/SVG export and Angular fallback share that distinction. The diagnostic report is separate from the original geographic data and does not certify every spherical/quantized case.

Advanced `labels` add rotation/alignment, source-anchored connectors, safe structured text and per-entity `resolve` overrides. The accepted scene drives live SVG, exports and Angular; serializers do not call formatters again. Update, camera and inset-camera planning validate labels before committing. Failed callbacks or stale reentrant plans preserve the latest accepted state. See [label layout and limits](docs/LABELS.md).

Geographic contexts expose `context.feature.properties` from their actual candidate frame. `getPreparedMapFeature(data, id)` provides indexed lookup outside a formatter. These are original source properties, distinct from applied measurements such as `context.value`; they are immutable references, not another copy of a coastline.

Prepared vector `symbol` resources from `preparePointSymbol` share exact flattened evenodd contours across Core picking, SVG/export, Canvas, selection halos, drag previews and Angular fallback, including holes. Symbol names are escaped text; images and arbitrary SVG/XML are outside this vector milestone. WebGL reports `WEBGL_CUSTOM_SYMBOL_UNSUPPORTED` and uses the existing complete Canvas→SVG fallback for that view. Built-in tokens remain GPU-supported. Per-point stroke/fill opacity and regular-point radius overrides use the same planned styles; bubble radius continues to follow `value` so its reference legend remains meaningful.

Route and flow appearance now resolves layer rules followed by per-row `opacity`, `dash`, `dashOffset`, `lineCap`, `lineJoin`, `miterLimit` and independent `startMarker`/`endMarker` rules. Endpoints share Core geometry, dimensions, fill/border, opacity and original endpoint visibility with picking, SVG export, selection halos and Angular fallback. Explicit marker fill overrides route patterns; omitted fill inherits them. Per-row pixel width belongs to ordinary lines; flow width continues to encode source weight. Dash gaps retain continuous geometric tracking. Zero-width or globally transparent routes leave no focusable SVG glyphs, while original data remains available. Existing `markerEnd` and `arrow` inputs remain compatible.

`layerOrder` accepts typed source/layer targets and stable z-index values. The same Core stack controls live SVG/Canvas/WebGL composition, geometric pointer priority and export placement; selection, annotations and chart owners use an explicit UI foreground. See [composition, budgets and examples](docs/LAYER-COMPOSITION.md).

`transformMapTable(input, options)` selects inclusive source ranges and optionally transposes a scalar table while preserving an owned full original and compact provenance. CSV/HTML parsing and explicit numeric conversion remain separate. See the [copyable import examples](docs/TABULAR-IMPORT-EXAMPLES.md), verified through public exports and strict TypeScript by `npm run check:table-examples`. No geometry or source ID is inferred from an unmatched table row.

Enable a theme-aware outline around the point, bubble or cluster under the pointer or keyboard focus with `appearance: {pointHover: {}}`. Set `stroke`, `strokeWidth` or `padding` to customize it. The outline uses the accepted glyph's silhouette and original radius, including in inset views and with Canvas or WebGL. Hover updates just one overlay and preserves the accepted frame and hit target. Layer interaction policy controls eligibility. The transient outline is excluded from exports. The existing selection owner still exports applied selection outlines.
