# Raster basemaps during zoom

Raster layers use the first accepted Mercator frame and plan the next XYZ level for each camera change. The Web renderer keeps up to 256 already loaded tiles from one previous level of each layer while its replacement loads. It projects those same XYZ tiles in the current camera. The parent layer's opacity, draw order and viewport clip continue to apply. A fast reversal can reuse prior image elements and their decoded resources. The browser controls HTTP and decoded-image caching according to the provider's rules.

When adjacent levels overlap on screen, newly loaded tiles fade in over 160 ms. The owning browser's reduced-motion preference selects an immediate replacement. A tile error preserves previous coverage where available. Panning beyond that coverage leaves the normal map background visible. When all current tiles have loaded and their fades finish, the renderer releases the previous level. Removing or replacing the layer and destroying the map release all owned images and suppress their outstanding events.

Exports capture the accepted frame and its selected XYZ tiles. A transient previous level does not change an export's requested source or resolution. Raster image export requires decoded pixels and the applicable provider CORS policy. See [EXPORTS.md](EXPORTS.md).

The provider catalog exposes authentication modes, themes, native zoom limits, density options, credit text and policy references. Applications provide their account credentials and review current terms for the deployed provider and style. Custom URL templates can use explicitly allowed subdomains. Provider availability is independent of this configuration. The LimaLabs catalog entry reports the unavailable endpoint.

Run the loopback fixture with the optional browser test tools from the Web repository after building the package.

```sh
node tooling/verify-raster-motion-browser.mjs
```

The fixture uses real PNG responses, HTTP cache headers and a controlled server that delays or fails new tile levels. It checks the default raster stack and custom layer order, previous coverage and HTTP reuse on reversal, shortened render updates, credit display and a narrow viewport with reduced motion. It also checks provider configuration without contacting public tiles and tests drilldown and camera motion in Chromium.
