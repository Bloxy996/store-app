import { useEffect, useMemo, useRef, useState } from 'react';

import { decodeSample } from './songAudio.js';

function decodeSampleData(data) {
  return decodeSample(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)).buffer);
}

function encodeSample(bytes) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 8192) {
    binary += String.fromCharCode(...view.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function useSongSamples(instruments) {
  const cache = useRef(new Map());
  const [decoded, setDecoded] = useState(() => new Map());

  useEffect(() => {
    let active = true;
    const data = new Set(instruments.map((i) => i.data));
    for (const key of cache.current.keys()) {
      if (!data.has(key)) cache.current.delete(key);
    }
    for (const key of data) {
      if (!cache.current.has(key)) cache.current.set(key, decodeSampleData(key).catch(() => null));
    }
    if (data.size) {
      Promise.all([...data].map(async (key) => [key, await cache.current.get(key)]))
        .then((entries) => {
          if (active) setDecoded(new Map(entries));
        });
    } else {
      setDecoded((previous) => previous.size ? new Map() : previous);
    }
    return () => { active = false; };
  }, [instruments]);

  const samples = useMemo(() => new Map(instruments.map((i) => [
    i.id, { rootPitch: i.rootPitch, buffer: decoded.get(i.data) }
  ])), [instruments, decoded]);
  const remember = (data, buffer) => {
    cache.current.set(data, Promise.resolve(buffer));
    setDecoded((previous) => new Map(previous).set(data, buffer));
  };
  return { samples, remember };
}

export { encodeSample, useSongSamples };
