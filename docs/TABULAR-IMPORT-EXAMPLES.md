# Select and transpose tabular measurements · 0.0.2

`transformMapTable` works on a scalar table independently of geography or the DOM. It selects inclusive, zero-based ranges of data rows and columns, then optionally transposes. The separate `columns` header is not counted as a data row. With transposition, the first selected column becomes headers; the remaining original headers become first-column data cells. Identifiers come from the source table and must match the supplied map; no region is added for an unmatched identifier.

The returned `original` contains every source cell, including excluded ranges. `sourceRows` and `sourceColumns` refer to original positions before transposition. Header promotion requires unique nonempty strings. Numbers, zero, null and undefined are never coerced by this operation. Complete-input validation and combined original/output budgets apply before owned copies are allocated. CSV and HTML text consequently need an explicit numeric conversion before `readMapTable`.

This complete example accepts a CSV or an HTML table with a first header such as `metric`, a row named `value`, and optional metadata rows. For example, `metric,001,002` followed by `value,0,` produces measurements for original IDs `001` and `002`, with zero and null respectively. An empty CSV cell is explicit null here; a missing observation remains a separate absence. Decimal conversion below accepts a dot and exponent notation; it does not guess dates, thousands separators or textual null tokens.

```ts
import {parseCsv,readHtmlTable,transformMapTable,readMapTable} from '@neural-maps/web';
import type {MapResult,MapTableInput,MapTableCell,MapTableTransformOptions,PreparedMap} from '@neural-maps/web';

function accepted<T>(result:MapResult<T>):T {
  if(result.status==='invalid')throw new Error(result.diagnostic.message);
  return result.value;
}
function measurement(cell:MapTableCell):number|null|undefined {
  if(cell===null||cell===undefined)return cell;
  if(typeof cell==='number'&&Number.isFinite(cell))return cell;
  if(typeof cell!=='string')throw new Error('Expected a decimal measurement.');
  const text=cell.trim();if(!text)return null;
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text))throw new Error('Expected a decimal measurement.');
  const value=Number(text);if(!Number.isFinite(value))throw new Error('Measurement exceeds the numeric range.');
  return value;
}
export function prepareTransposedMeasurements(
  map:PreparedMap,input:MapTableInput,range:Omit<MapTableTransformOptions,'transpose'>={},
) {
  const transformed=accepted(transformMapTable(input,{...range,transpose:true}));
  const table=transformed.table,column=table.columns.indexOf('value');
  if(column<0)throw new Error('The selected table needs a value row.');
  const numeric:MapTableInput={columns:table.columns,rows:table.rows.map(row=>row.map((cell,index)=>index===column?measurement(cell):cell))};
  const joined=accepted(readMapTable(map,numeric,{idKey:table.columns[0],valueKey:'value'}));
  return {data:joined.data,unmatchedKeys:joined.unmatchedKeys,transformed};
}
export function measurementsFromCsv(map:PreparedMap,csv:string,range:Omit<MapTableTransformOptions,'transpose'>={}) {
  return prepareTransposedMeasurements(map,accepted(parseCsv(csv)),range);
}
export function measurementsFromHtml(map:PreparedMap,table:HTMLTableElement,range:Omit<MapTableTransformOptions,'transpose'>={}) {
  return prepareTransposedMeasurements(map,accepted(readHtmlTable(table)),range);
}
```

Apply the returned `data` through the existing `controller.updateOptions({data})` transaction only after inspecting `unmatchedKeys`. Invalid acquisition, transformation or conversion leaves the existing map untouched. The immutable `transformed.original` remains available for auditing and original downloads; it is independent of the map's current display. HTML markup is read as literal cell text; merged or nested tables still require explicit application mapping.

The optional local verification `node tooling/verify-tabular-examples.mjs` compiles this exact example and exercises CSV/HTML, range selection, literal metadata, leading-zero IDs, zero/null/absence, unmatched records and failed-conversion rollback. It uses authored synthetic source features, not a claim about administrative boundaries. Date parsing, multi-series import hooks and arbitrary merged-cell inference remain outside this increment.
