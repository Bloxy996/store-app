import { useEffect, useRef, useState } from 'react';

// KaTeX math: `$inline$` and `$$block$$` (lib/markdownRender.jsx). Invalid
// TeX renders as red source text instead of throwing. KaTeX is its own
// chunk, fetched the first time a note shows math; until it arrives the
// TeX source is shown.
let katexLib = null;
let katexPromise = null;
function loadKatex() {
  if (!katexPromise) {
    katexPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(([m]) => (katexLib = m.default))
      .catch((err) => {
        katexPromise = null;
        throw err;
      });
  }
  return katexPromise;
}

function MathView({ tex, block = false }) {
  const [ready, setReady] = useState(!!katexLib);
  useEffect(() => {
    if (ready) return undefined;
    let live = true;
    loadKatex().then(() => live && setReady(true), () => {});
    return () => {
      live = false;
    };
  }, [ready]);
  const Tag = block ? 'div' : 'span';
  const cls = block ? 'md-math-block' : 'md-math';
  if (!ready) return <Tag className={cls}>{tex}</Tag>;
  const html = katexLib.renderToString(tex, { displayMode: block, throwOnError: false, output: 'html' });
  return <Tag className={cls} dangerouslySetInnerHTML={{ __html: html }} />;
}

// Mermaid is several MB, so it loads from a CDN on first use (network needed once per
// session) rather than being bundled. Pinned to an exact release: this code
// runs inside the signed-in app, so it must never float to a new version
// unreviewed. Bump deliberately.
const MERMAID_URL = 'https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.esm.min.mjs';
let mermaidPromise = null;
let mermaidSeq = 0;
const isLightTheme = () => document.documentElement.dataset.theme === 'light';
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import(/* @vite-ignore */ MERMAID_URL)
      .then((m) => m.default)
      .catch((err) => {
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
}

function MermaidBlock({ code }) {
  const [state, setState] = useState({ svg: '', error: '' });
  const idRef = useRef(`mermaid-${++mermaidSeq}`);
  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isLightTheme() ? 'neutral' : 'dark' });
        const { svg } = await mermaid.render(idRef.current, code);
        if (!cancelled) setState({ svg, error: '' });
      })
      .catch((err) => {
        document.getElementById(`d${idRef.current}`)?.remove();
        if (!cancelled) setState({ svg: '', error: err?.message || 'Could not render diagram' });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);
  if (state.error) {
    return (
      <div className="md-mermaid md-mermaid-error">
        <div className="error-text">Mermaid: {state.error}</div>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    );
  }
  if (!state.svg) return <div className="md-mermaid muted small">Rendering diagram…</div>;
  return <div className="md-mermaid" dangerouslySetInnerHTML={{ __html: state.svg }} />;
}

export { MathView, MermaidBlock };
