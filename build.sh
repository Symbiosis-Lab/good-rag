#!/bin/sh
set -e; cd "$(dirname "$0")"

engine() {
  cat src/rag-core.jsxinc; echo
  cat src/runtime.js; echo
  echo "var AutoRag = createAutoRag($1);"
  cat src/hyph-en.js src/hyph.js src/engine.js
}

# goodrag.js, for pages: the engine and page.js, which sets data-good-rag paragraphs. No panel.
page() {
  echo "(function(){if(typeof window==='undefined'||window.GoodRag)return;"
  engine true
  echo "window.AutoRag = AutoRag;"
  cat src/page.js
  echo "})();"
  echo "if(typeof module==='object'&&module.exports)module.exports=typeof window!=='undefined'?window.GoodRag:{};"
}
# goodrag-panel.js: the panel, the red-pen checker and the pen font, on top of goodrag.js. Loaded only when asked for
# (good-rag/dev, GoodRagRoot, data-dev, ?goodrag); does nothing without goodrag.js, or when a panel is already there.
panel() {
  echo "(function(){var G=typeof window!=='undefined'&&window.GoodRag;if(!G||!G._page||G.open)return;"
  echo "var GoodRagEngine=G.engine,AutoRag=window.AutoRag;"
  cat src/pen-font.js src/check.js src/panel.js
  echo "})();"
}

# Minified with esbuild when npx can fetch it (pinned, so every build gives the same file);
# otherwise, or with MINIFY=off, left readable.
ESBUILD="npx --yes esbuild@0.28.2"
min="minified"
out() {  # out FILE HEADER FUNCTION
  if [ "$MINIFY" != off ] && [ "$min" = minified ] && $3 | $ESBUILD --minify --legal-comments=none "--banner=$2" > "$1" 2>/dev/null; then :
  else
    { echo "$2"; $3; } > "$1"
    [ "$MINIFY" = off ] && min="not minified" || min="not minified: esbuild was not available"
  fi
  node --check "$1"
}
out package/goodrag.js "/* Good Rag | Auto Rag engine | built $(date +%Y-%m-%d) | jeanxcrj | MIT */" page
out package/goodrag-panel.js "/* Good Rag | panel, loaded on demand after goodrag.js | built $(date +%Y-%m-%d) | jeanxcrj | MIT */" panel
# if esbuild gave out halfway, the two files are written the same way
[ "$min" = minified ] || { { echo "/* Good Rag | Auto Rag engine | built $(date +%Y-%m-%d) | jeanxcrj | MIT */"; page; } > package/goodrag.js; node --check package/goodrag.js; }

# the extension injects one file into the page's isolated world: both, readable, as before
{ echo "/* Good Rag | Auto Rag engine + panel | built $(date +%Y-%m-%d) | jeanxcrj */"
  page; panel
} > extension/goodrag.js
node --check extension/goodrag.js

{ echo "/* Good Rag | Jean Chen | MIT */"
  echo "function createEngine() {"
  echo "var module; // Keep the core’s CommonJS export local to the engine."
  engine false
  echo "return GoodRagEngine;"
  echo "}"
  cat src/entry.mjs
} > package/engine.mjs
node --check package/engine.mjs
echo "built package/engine.mjs, package/goodrag.js and package/goodrag-panel.js ($min), extension/goodrag.js"
