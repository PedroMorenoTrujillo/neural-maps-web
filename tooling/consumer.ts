import { renderMapSvg } from '@neural-maps/web/ssr';
import { prepareMap, type PreparedMap } from '@neural-maps/web';

const result = prepareMap({
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    id: 'district',
    properties: { name: 'District' },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] }
  }]
}, { source: { title: 'District', version: '1', url: 'local:', license: 'MIT', attribution: 'Synthetic' } });

if (result.status !== 'ok') throw new Error(result.diagnostic.message);
const data: PreparedMap = result.value;

const svg = renderMapSvg(data, { width: 640, height: 320, title: 'District' });
if (svg.status !== 'ok') throw new Error(svg.diagnostic.message);
if (!svg.value.includes('<svg') || !svg.value.includes('data-feature="district"')) {
  throw new Error('Expected a server-rendered district');
}
