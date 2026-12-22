#!/bin/sh
set -e; cd "$(dirname "$0")"

engine() {
  cat src/rag-core.jsxinc; echo
  cat src/runtime.js; echo
  echo "var AutoRag = createAutoRag($1);"
  cat src/hyph-en.js src/hyph.js src/engine.js
}

{ echo "/* Good Rag | Auto Rag engine + panel | built $(date +%Y-%m-%d) | jeanxcrj */"
  echo "(function(){if(typeof window==='undefined'||window.GoodRag)return;"
  engine true
  echo "window.AutoRag = AutoRag;"
  cat src/pen-font.js src/check.js src/panel.js
  echo "})();"
  echo "if(typeof module==='object'&&module.exports)module.exports=typeof window!=='undefined'?window.GoodRag:{};"
} > package/goodrag.js
node --check package/goodrag.js
cp package/goodrag.js extension/goodrag.js

{ echo "/* Good Rag | Jean Chen | MIT */"
  echo "function createEngine() {"
  echo "var module; // Keep the core’s CommonJS export local to the engine."
  engine false
  echo "return GoodRagEngine;"
  echo "}"
  cat src/entry.mjs
} > package/engine.mjs
node --check package/engine.mjs
echo "built package/engine.mjs, package/goodrag.js and extension/goodrag.js"
