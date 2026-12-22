// The runtime needs a canvas. Wait until the first paragraph so servers can import this module.
let engine;

export function apply(el, settings) {
  if (!engine) engine = createEngine();
  return engine.ragWith(el, settings);
}

export function restore(el) {
  if (engine) engine.release(el);
}
