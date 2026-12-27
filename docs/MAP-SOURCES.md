# Application-owned map sources

Neural Maps renders geography supplied by the application. Choose a GeoJSON or TopoJSON file, record its version, licence and attribution, and keep measurements joined to the source feature IDs.

Use `prepareMap(document, options)` for synchronous preparation of parsed geometry. Use `loadMapSource(input, options)` when a view can select between a URL, a local file and parsed data through the same asynchronous API. All three paths return a `PreparedMap` for Web and Angular.

```ts
import {loadMapSource} from '@neural-maps/web/data';
import type {MapSourceInput, MapSourceLoadOptions} from '@neural-maps/web/data';

const options = {
  source: {
    title: 'Service areas',
    url: 'https://example.org/data/service-areas',
    license: 'Application data',
    version: '2026-01',
    attribution: 'Example operations team',
  },
  idProperty: 'code',
  nameProperty: 'name',
} satisfies MapSourceLoadOptions;

const input: MapSourceInput = {kind: 'url', url: '/assets/service-areas.geojson'};
const result = await loadMapSource(input, options);
```

Pass `{kind: 'file', file}` for a `File` or `Blob`. Pass `{kind: 'data', data}` for a parsed document such as a JSON asset imported by the application. Use `objectName` when the topology contains several objects. Set `format` when the application expects a specific format for a choice.

If the application offers an original geography download, `loadMapSourceDocument` accepts the same URL or file options and returns `{map, originalText, bytes}`. Use `bytes` for a byte-exact download or integrity calculation. `originalText` is decoded UTF-8 with the optional byte order mark removed for JSON parsing.

URL requests use browser CORS rules and omit credentials and the referrer. Relative URL paths resolve against the document base URL. Applications can supply an explicit `baseURL` or a pre-resolved `URL`, including for server rendering. Resolve server-side URLs from the application's trusted asset configuration.

Downloads and files are streamed with a 16 MiB decoded-byte budget by default. Increase `maxBytes` for known larger assets and set Core's `maxFeatures` and `maxVertices` to match the device budget. A progress listener receives decoded `loadedBytes` and a `totalBytes` hint when available. While loading, the view can retain its dimensions and show a labelled spinner or a determinate progress bar.

Use an `AbortController` for each selection and abort the previous one before starting another. With Web, replace the source through `controller.update(result.value)` after `status === 'ok'` and handle any planning diagnostic. With Angular, assign `result.value` to the map's `[data]` input after validating the choice. The acquisition function leaves the displayed map under the application's ownership. A rejected or cancelled load can keep the previous geography on screen. A cancelled request returns `MAP_SOURCE_CANCELLED`.
