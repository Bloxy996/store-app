import { useEffect, useRef } from 'react';

import { buildPassages } from '../lib/passages.js';
import { runSimilarityJob } from '../lib/similarity.js';

// Reads every note passage and spark with the meaning model in the
// background once the store is loaded, and again as text is added or
// changed, so Chat and the Sparks tools find them already scored. Quiet:
// no progress bar, gives way to any job the user starts, and a failure
// only means the text is read when it is first needed. Not started when
// the browser asks to save data (the model is a 33 MB download).
function useEmbeddingWarmup({ ready, notes, getBody, bodiesVersion, sparks }) {
  const sent = useRef(new Set());
  useEffect(() => {
    if (!ready || navigator.connection?.saveData) return undefined;
    const timer = setTimeout(() => {
      const passages = buildPassages(
        notes.map((n) => ({ id: n.id, path: n.name, content: getBody(n.id) })),
        sparks
      );
      const texts = passages.map((p) => p.embedText).filter((t) => !sent.current.has(t));
      if (!texts.length) return;
      runSimilarityJob('warm', { texts })
        .then(() => texts.forEach((t) => sent.current.add(t)))
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(timer);
  }, [ready, notes, getBody, bodiesVersion, sparks]);
}

export { useEmbeddingWarmup };
