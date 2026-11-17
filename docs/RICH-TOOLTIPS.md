# Safe rich tooltip text

Single and shared tooltip formatters accept plain strings or the existing `{title?, lines}` content. Titles and individual lines may now also contain structured runs:

```ts
import type {MapOptions, TooltipContent} from '@neural-maps/web';

const options: MapOptions = {
  tooltip: {
    formatter(item): TooltipContent {
      return {
        title: {runs: [{text: item.name, fontWeight: 'bold', fontSize: 16}]},
        lines: [
          'Original observation',
          {runs: [
            {text: 'Value: ', fontStyle: 'italic'},
            {text: item.value === null ? 'Missing' : String(item.value), color: '#2563eb', fontWeight: 'bold'}
          ]}
        ]
      };
    }
  }
};
```

`TooltipTextRun` supports `text`, hexadecimal `color` (`#RGB`, `#RRGGBB`, `#RRGGBBAA`), `fontSize` from6 to48 logical pixels, `fontWeight: 'normal' | 'bold'` and `fontStyle: 'normal' | 'italic'`. `TooltipRichText` is `{runs: readonly TooltipTextRun[]}` and `TooltipText` is its union with string. Omitted run styles inherit the tooltip theme; a title retains its existing strong/block semantics. Plain line strings keep their existing presentation. Text, spaces, newlines and bidirectional text remain literal browser text, without introducing a second text-layout engine.

The SDK creates only its own `strong`, `div` and `span` elements. All supplied content enters through text nodes, and supported styles are assigned to explicit style properties. HTML, CSS strings, event handlers, URLs, links, interactive components and arbitrary DOM nodes are not accepted. This is a text presentation contract; it does not add tooltip portals, sticky interaction, split panels or timing controls.

Normalization snapshots own data properties without invoking text getters. Nonplain content objects, accessors, sparse lists, unknown fields and invalid styles fail as a whole. Single tooltips retain the existing16000-character plain-text limit and128-line structured limit; shared tooltips retain65536 total UTF-16 code units and257 lines. Each structured line/title is limited to4000 code units, including all of its runs. Rich content additionally accepts up to64 runs per line/title and2048 runs in total. Budget failures report `TOOLTIP_CONTENT_BUDGET`; malformed content reports `INVALID_TOOLTIP_CONTENT` through `tooltip.onError`. Content is never silently shortened.

A validated fragment is built off-DOM and accepted only while the map/frame/options still belong to the same tooltip operation. Formatter exceptions, invalid content, suppression, data replacement and destruction hide the tooltip and remove its `aria-describedby` association. Keyboard focus and touch use the same content and ownership path as pointer inspection. Run styling does not change the existing touch enablement, hit testing, viewport clamping or pointer-event policy.

Rich content does not modify source geometry, identities, coordinates or values. A shared formatter receives the same bounded original items and explicit truncation metadata as before. Use shared `availability`/`sourceValue`, and source-aware route `availability`, to distinguish absent measurements from explicit null and numeric zero. Tooltips remain transient DOM presentation and are not inserted into map SVG/bitmap exports; map labels and exported source data preserve their separate contracts.

Regression evidence: `tests/rich-tooltip.test.mjs` checks literal markup and style handling, multiple entity families, original absent/null/zero route semantics, shared query metadata, focus/touch/ARIA cleanup, descriptor-safe rejection, all content budgets and formatter reentrancy. These checks do not certify physical-device or screen-reader acceptance.
