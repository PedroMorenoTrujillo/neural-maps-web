# Optional public modules · 0.0.2

Neural Maps Web exposes explicit ESM package entries. Each entry exports existing implementations and public types; it does not copy a renderer, introduce a second Core or add a runtime dependency. The root `@neural-maps/web` API remains compatible.

| Entry | Contract |
| --- | --- |
| `@neural-maps/web/map` | `createMap` and map/controller option types. The existing mounting function is extracted without changing its body. |
| `@neural-maps/web/data` | CSV parsing/join, typed row normalization/join, table transforms, HTML reading, measurement/catalog/public-sheet loaders and original-source data export. |
| `@neural-maps/web/sonification` | Pure score/MIDI/WAV preparation and explicit playback/speech owners. |
| `@neural-maps/web/motion` | Camera/fade and cluster animation owners, with scheduler and reduced-motion contracts. |
| `@neural-maps/web/responsive` | Explicit responsive-rule owner and types. Importing does not apply a rule. |
| `@neural-maps/web/composition` | Generic anchored composition and the injected Neural Charts bridge. No Charts engine or Angular runtime is imported. |
| `@neural-maps/web/heatmap` | Original geographic cells, grid preparation/sampling, derived interpolation images and the optional image overlay owner. |
| `@neural-maps/web/accessibility` | Accessible explorer/table/announcement owner and types. |
| `@neural-maps/web/ssr` | Pure map planning, SVG rendering and static appearance/label/legend/annotation/pattern/image-resource inspection primitives used by Angular's fallback. It does not mount a browser map or load images. |

Use `/map` when optional owners should load later. The root remains a broad static compatibility barrel: native ESM imports evaluate its optional reexports too. Importing `createMap` from the root and then importing `/data` does not demonstrate deferred acquisition. Bundler tree shaking and native deferred module loading are different mechanisms.

```ts
import {createMap} from '@neural-maps/web/map';
import type {MapController} from '@neural-maps/web/map';
import {prepareMap} from '@neural-maps/core';

// The application supplies original geometry, source metadata and a connected host.
const prepared = prepareMap(geometry, {source});
if (prepared.status === 'ok') {
  const mounted = createMap(host, prepared.value, {height: 460});
  if (mounted.status === 'ok') await applyCsv(mounted.value, csvText);
}

async function applyCsv(map: MapController, text: string) {
  const {readMapCsv} = await import('@neural-maps/web/data');
  const parsed = readMapCsv(map.getData(), text);
  if (parsed.status === 'invalid') return parsed;
  return map.updateOptions({data: parsed.value.data});
}
```

For server rendering, import `prepareMap` from the public Core package and `renderMapSvg` from `/ssr`. That function returns the same `MapResult<string>` as the compatibility root. Source acquisition and output handling remain application responsibilities. Static rendering is not hydration or physical browser acceptance.

Importing an entry creates no DOM, AudioContext, speech, RAF loop, subscription or network request. Browser owners still require their explicit controller/host/provider when invoked. Score/MIDI/WAV helpers and static rendering retain their pure contracts; browser image encoding still requires its explicit document argument. Image-resource inspection does not acquire/decode images.

## Packaged verification

`npm run check:modules` runs after packing in `npm run check`. It extracts the Web tarball and a locally packed copy of the currently resolved Core package into an isolated consumer. Runtime imports and TypeScript resolve only installed archives through public package exports, with no source aliases. It verifies:

- Exact public runtime export sets and declaration files for all nine entries.
- Native dynamic imports in fresh Node processes, with a loader tracing every Web/Core file.
- Zero browser-global reads and zero fetch calls during import and the exercised parsing/transform, audio-artifact and authored static-SVG cases.
- `/map` without data, sonification, motion, responsive, composition, heatmap overlay/interpolation or accessibility owners. Importing `/data` later loads its files while sonification stays absent.
- Identity with the compatibility root, including `root.createMap === map.createMap`; private implementation subpaths stay blocked.
- A real packaged TypeScript consumer with `strict:true` and `skipLibCheck:false`.
- An esbuild ESM split graph and execution of generated files: the base loads first, data loads upon `import()`, and the sound chunk remains unloaded.

The following local measurement uses Node 24.22.1, TypeScript 6.0.3 and esbuild 0.28.2; packages remain 0.0.2. Bytes are exact uncompressed compiled Web JS in each standalone native import graph. Declarations and the shared Core graph are excluded from this table.

| Entry | Loaded Web files | Web JS bytes |
| --- | ---: | ---: |
| `/map` | 52 | 543,950 |
| `/data` | 6 | 59,621 |
| `/sonification` | 3 | 36,114 |
| `/motion` | 37 | 364,228 |
| `/responsive` | 2 | 20,075 |
| `/composition` | 5 | 35,474 |
| `/heatmap` | 6 | 53,785 |
| `/accessibility` | 8 | 88,500 |
| `/ssr` | 32 | 306,497 |

Entries using Core currently share its broad native ESM graph: 69 files, 631,586 compiled JS bytes. `/responsive` has no runtime Core import. ESM caches already evaluated dependencies when another entry is imported in the same process. `/motion` includes the existing SVG serializer required by cluster motion; `/ssr` includes static presentation validation and serialization. Base `/map` retains SVG, Canvas and WebGL renderer dependencies. This separates optional owners without claiming every renderer or every Core feature is individually lazy.

A minified ES2022 browser-targeted esbuild fixture with base `/map` and dynamic `/data`, `/motion`, `/sonification` produces seven files. Its initial static closure is **448,476 bytes** across four files. Deferred entry files are 33,629 bytes (data), 28,698 bytes (motion) and 18,802 bytes (sonification); shared dependencies are in initial chunks. Execution under Node verifies file acquisition order. These measurements do not claim browser transfer time, FPS, memory, compression or hardware performance.

`artifacts/optional-modules-verification.json` records archive hashes, tool versions, exact module lists, bytes, chunk imports and runtime checks. Regenerate measurements after code/tool changes. This local check does not publish npm packages or deploy a showcase.
