#!/bin/sh
# src/ -> package/goodrag.js (npm) and extension/goodrag.js (Chrome)
set -e; cd "$(dirname "$0")"
{ echo "/* Good Rag | Auto Rag engine + panel | built $(date +%Y-%m-%d) | jeanxcrj */"
  echo "(function(){if(typeof window==='undefined'||window.GoodRag)return;"
  cat src/rag-core.jsxinc; echo; cat src/runtime.js; echo
  cat src/hyph-en.js src/hyph.js src/engine.js src/pen-font.js src/check.js src/panel.js
  echo "})();"
  echo "if(typeof module==='object'&&module.exports)module.exports=typeof window!=='undefined'?window.GoodRag:{};"
} > package/goodrag.js
node --check package/goodrag.js
cp package/goodrag.js extension/goodrag.js
echo "built package/goodrag.js and extension/goodrag.js"
