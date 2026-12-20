import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { VectorEditorView } from '../src/features/vector/VectorEditorView.jsx';
import { makeDrawingPlane } from '../src/features/vector/drawingPlanes.js';
import { addEdge, addVertex, makeDefaultVectorState, serializeVectorState } from '../src/features/vector/vectorState.js';
import '../src/styles/index.css';

const key = 'store-demo-vector-drawing-planes-v1';
const file = { id: 'demo-vector-drawing-planes', name: 'Perspective workshop.vec' };
const stroke = (color, width, xy) => ({ color, width, points: xy.map(([x, y]) => ({ x, y })) });
const front = makeDrawingPlane('front', 'Front elevation');
front.strokes = [
  stroke('#8cdbf0', 5, [[-150, 112], [-150, -35], [0, -128], [150, -35], [150, 112], [-150, 112]]),
  stroke('#8cdbf0', 4, [[-150, -35], [150, -35]]),
  stroke('#f0bc78', 5, [[-41, 112], [-41, 23], [41, 23], [41, 112]]),
  ...[-110, 69].map((x) => stroke('#8cdbf0', 4, [[x, -2], [x + 40, -2], [x + 40, 39], [x, 39], [x, -2]]))
];
const floor = makeDrawingPlane('floor', 'Floor plan', { x: 0, y: 112, z: -155 }, { x: 90, y: 0, z: 0 });
floor.strokes = [
  stroke('#eeb570', 5, [[-150, 155], [-150, -125], [150, -125], [150, 155], [41, 155]]),
  stroke('#eeb570', 4, [[-150, 155], [-41, 155]]),
  stroke('#eeb570', 4, [[-150, -32], [-33, -32], [-33, -125]]),
  stroke('#eeb570', 4, [[33, -125], [33, -28], [150, -28]])
];

const coords = [[0, 0], [260, -60], [440, 15], [180, 106], [0, 147], [180, 294], [440, 163], [260, 85]];
let state = makeDefaultVectorState('Perspective workshop');
coords.forEach(([x, y], i) => { state = addVertex(state, x, y, String(i)); });
[[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [3, 5], [2, 6], [4, 5], [5, 6], [4, 7], [7, 6], [1, 7]].forEach(([a, b]) => {
  state = addEdge(state, String(a), String(b), { color: '#b5dff2', thickness: 3 }).state;
});
const seed = serializeVectorState({ ...state, drawingPlanes: [front, floor] });

function Demo() {
  const [content, setContent] = useState(() => localStorage.getItem(key) || seed);
  return <VectorEditorView file={file} content={content} allFiles={[]}
    onChange={(next) => { localStorage.setItem(key, next); setContent(next); }} />;
}

createRoot(document.getElementById('root')).render(<Demo />);
