// Good Rag for React. Loaded only in the browser (inside effects), so it is safe with SSR.
import { useRef, useEffect } from 'react';

let lib;
const load = () => lib || (lib = import('./goodrag.js').then((m) => m.default || window.GoodRag));

// const ref = useGoodRag('Intro')  ->  <p ref={ref}>...</p>
export function useGoodRag(name, settings = {}) {
  const ref = useRef(null);
  const key = JSON.stringify(settings);
  useEffect(() => {
    let off, alive = true;
    load().then((G) => { if (alive && ref.current) off = G.register(ref.current, name, settings, 'react'); });
    return () => { alive = false; if (off) off(); };
  }, [name, key]);
  return ref;
}

// Mount once near the root while developing: {process.env.NODE_ENV === 'development' && <GoodRagRoot />}
export function GoodRagRoot() {
  useEffect(() => {
    let G;
    // the panel is a file of its own, fetched only here
    load().then((g) => g.dev || import('./goodrag-panel.js')).then(() => { G = window.GoodRag; G.dev(); });
    return () => { if (G) G.close(); };
  }, []);
  return null;
}
