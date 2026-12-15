// Before sorting became an on-demand action on any list of sparks, a
// category was switched into a "sorter" mode per device (this localStorage
// key; a fresh install defaulted to just "statements") and its sparks'
// stored order was their sorted order. Sparks now carry their own `sorted`
// flag (lib/sparkStore.js); this only tells useSparks.js which categories
// to flag when it loads a spark file written before that.
const STORAGE_KEY = 'store-sorted-spark-categories';

function loadLegacySortedCategories() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return new Set(['statements']);
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string' && p) : []);
  } catch {
    return new Set(['statements']);
  }
}

export { loadLegacySortedCategories };
