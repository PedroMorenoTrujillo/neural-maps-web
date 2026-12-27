# Neural Maps Web

Build interactive maps in JavaScript or TypeScript. Combine regions with markers, bubbles, routes and heatmaps, then let users explore the data with a mouse, touch or keyboard. Web handles rendering and interaction. It installs the matching Core engine automatically.

[Showcase](https://maps.neuralui.org) · [English guide](https://maps.neuralui.org/docs/primer-mapa?lang=en&integration=javascript) · [Guía en español](https://maps.neuralui.org/docs/primer-mapa?lang=es&integration=javascript) · [API reference](https://maps.neuralui.org/docs/api?lang=en&integration=javascript)

## Installation

```sh
npm install @neural-maps/web
```

## Mount a map

Use an ESM application with a bundler. Add a container to the page and run the module after that element exists. This example uses two fictional districts and needs no network requests.

```html
<div id="districts" style="width: 100%; max-width: 640px"></div>
```

```js
import { prepareMap, createMap } from '@neural-maps/web';

const regions = {
  type: 'FeatureCollection',
  features: ['West', 'East'].map((name, i) => ({
    type: 'Feature',
    id: name,
    properties: { name },
    geometry: {
      type: 'Polygon',
      coordinates: [[[i, 0], [i + 1, 0], [i + 1, 1], [i, 1], [i, 0]]]
    }
  }))
};

const prepared = prepareMap(regions, {
  source: {
    title: 'Two districts', version: '1', url: 'local:',
    license: 'MIT', attribution: 'Neural Maps example'
  }
});
if (prepared.status !== 'ok') throw new Error(prepared.diagnostic.message);

const host = document.getElementById('districts');
if (!host) throw new Error('Missing map container');

const map = createMap(host, prepared.value, {
  title: 'District boundaries', height: 320, projection: 'equalEarth'
});
if (map.status !== 'ok') throw new Error(map.diagnostic.message);

export function unmount() {
  map.value.destroy();
}
```

## Integrate with your application

- Animate compatible data and route updates with `createMapDataMotion` from `@neural-maps/web/motion`. Equivalent presentation configuration can be recreated between updates; resource owners and callbacks retain their identity. See [data motion](docs/DATA-MOTION.md).
- Call `unmount()` when the view is removed so the controller can release its listeners and rendering resources.
- Use `loadMapSource` from `@neural-maps/web/data` to read a URL, a user-selected file or data in memory. Keep source attribution with the geometry.
- For server rendering, use the [SSR entry point](https://maps.neuralui.org/docs/ssr?lang=en&integration=javascript) at `@neural-maps/web/ssr`. Mount the interactive controller in the browser once the host exists.
- SVG supports vector features. Canvas and optional WebGL point rendering can help with dense layers. Test the chosen renderer with your data and target devices.

## Source and license

[GitHub repository](https://github.com/PedroMorenoTrujillo/neural-maps-web) · [Issue tracker](https://github.com/PedroMorenoTrujillo/neural-maps-web/issues) (repository access required).

MIT © Pedro Moreno Trujillo. See the included `LICENSE` file. Third-party maps and datasets retain their own licenses and attribution requirements.


## Updating and navigating maps

`update(data, options)` replaces the configuration. `updateOptions(patch)` merges a patch. Omitting `selectedId` releases control and may retain the current selection. Pass `null` to clear it. Compatible camera state can also persist.

On the map surface, arrow keys select regions once. Home and End select the first and last regions. With a multiple or toggle selection owner, navigation previews a region and Enter or Space confirms it. Keyboard panning follows the navigation settings. The nearest language declaration selects English or Spanish instructions. Explicit navigation labels take precedence.

The framework adapters share event binding and static SVG construction through `@neural-maps/web/adapter`. Map rendering creates DOM nodes without registering a Trusted Types policy.
