import React from 'react';
import { createRoot } from 'react-dom/client';
import { SparksPanel } from '../src/features/sparks/SparksPanel.jsx';
import { searchItems } from '../src/lib/sparkSearches.js';
import '../src/styles/index.css';

const now = 1700000000000;
const sparks = [
  { id: 'boss-fire', createdAt: now - 5000, category: 'Games/Skyhold/Enemies', text: 'fire boss who punishes shield turtling', tags: [], linkedFileIds: [] },
  { id: 'boss-ice', createdAt: now - 4000, category: 'Games/Skyhold/Enemies', text: 'ice witch boss with mirror-image phase', tags: [], linkedFileIds: [] },
  { id: 'arena', createdAt: now - 3000, category: 'Games/Skyhold/Enemies', text: 'arena adds smaller monsters halfway through', tags: [], linkedFileIds: [] },
  { id: 'boat', createdAt: now - 2000, category: 'Vehicles/Boat', text: 'small boat engine maintenance checklist', tags: [], linkedFileIds: [] }
];
const ordered = [sparks[0], sparks[1], sparks[2]];
const search = {
  id: 'search-bosses',
  name: 'Boss design',
  query: 'dangerous bosses and combat encounters',
  categories: ['Games/Skyhold'],
  kinds: ['text'],
  results: { text: searchItems(ordered, 'text', [0.91, 0.84, 0.67]) }
};
const searches = {
  searches: [search],
  loaded: true,
  progress: null,
  error: '',
  saveSearch: async () => {},
  deleteSearch: async () => {},
  renameCategory: async () => {}
};
const sorts = { sorts: [], loaded: true, progress: null, error: '', saveSort: async () => {}, deleteSort: async () => {}, renameCategory: async () => {} };

createRoot(document.getElementById('root')).render(
  <div style={{ height: '100vh' }}>
    <SparksPanel
      page
      token={null}
      sparks={sparks}
      loaded
      categoryTree={[
        { path: 'Games', name: 'Games', depth: 0, count: 3 },
        { path: 'Games/Skyhold', name: 'Skyhold', depth: 1, count: 3 },
        { path: 'Games/Skyhold/Enemies', name: 'Enemies', depth: 2, count: 3 },
        { path: 'Vehicles', name: 'Vehicles', depth: 0, count: 1 },
        { path: 'Vehicles/Boat', name: 'Boat', depth: 1, count: 1 }
      ]}
      busy={false}
      addSparkCapture={async () => {}}
      uploadSparkImages={async () => []}
      deleteSpark={async () => {}}
      saveSparks={async () => {}}
      filesMeta={[]}
      getBody={() => ''}
      onOpenNote={() => {}}
      sorts={sorts}
      searches={searches}
    />
  </div>
);

setTimeout(() => {
  [...document.querySelectorAll('.spark-category-select')].find((button) => button.textContent.includes('Boss design'))?.click();
}, 150);
