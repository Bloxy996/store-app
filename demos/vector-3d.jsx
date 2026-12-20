import { createRoot } from 'react-dom/client';
import { VectorEditorView } from '../src/features/vector/VectorEditorView.jsx';
import '../src/styles/index.css';

const title = 'Relay coupler';
const drawing = {
  title,
  canvas: { width: 900, height: 580, background: '#17191e' },
  layers: [
    { id: 'shell', name: 'Coupler shell', depth: 85 },
    { id: 'pins', name: 'Terminal pins', depth: 128, elevation: 16 },
    { id: 'marks', name: 'Inlays', elevation: 86 }
  ].map((layer) => ({ ...layer, visible: true })),
  vertices: [],
  edges: [],
  fills: [],
  circles: []
};

function addRegion(id, layerId, color, outline, holes = []) {
  const components = [outline, ...holes].map((loop, index) => {
    const ids = loop.map(([x, y], i) => {
      const vertexId = `${id}-${index}-${i}`;
      drawing.vertices.push({ id: vertexId, x, y });
      return vertexId;
    });
    ids.forEach((v1, i) => drawing.edges.push({
      id: `${v1}-side`, v1, v2: ids[(i + 1) % ids.length], layerId,
      style: { color: '#172332', thickness: 1.5 }
    }));
    return ids.map((vertexId) => ({ type: 'vertex', id: vertexId }));
  });
  drawing.fills.push({ id, color, layerId, boundary: { outer: components[0], holes: components.slice(1) } });
}

addRegion('shell', 'shell', '#559cce', [[150, 110], [690, 110], [770, 185], [770, 390], [690, 470], [150, 470], [80, 400], [80, 190]], [
  [[182, 185], [336, 185], [380, 226], [380, 355], [336, 396], [182, 396], [144, 355], [144, 226]]
]);
for (const [id, cx, cy, r] of [['big', 595, 285, 74], ['upper', 454, 213, 26], ['lower', 454, 363, 26]]) {
  drawing.circles.push({ id, cx, cy, r, fill: '#f5c06d', style: { color: '#614016', thickness: 2 }, layerId: 'pins' });
}
addRegion('accent-top', 'marks', '#d3edf5', [[540, 145], [667, 145], [696, 172], [540, 172]]);
addRegion('accent-bottom', 'marks', '#d3edf5', [[540, 398], [696, 398], [667, 425], [540, 425]]);

const file = { id: 'demo-coupler', name: `${title}.vec` };
const key = 'vector-3d-demo';
createRoot(document.getElementById('demo')).render(
  <VectorEditorView file={file} content={sessionStorage.getItem(key) || JSON.stringify(drawing)}
    onChange={(content) => sessionStorage.setItem(key, content)} loading={false} handlers={{}} allFiles={[]} />
);
