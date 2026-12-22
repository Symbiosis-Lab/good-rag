/* Good Rag hyphenation: Liang's algorithm over the TeX en-US patterns in hyph-en.js.
   GoodHyph.points(word, minSide) -> letter counts after which the word may break.
   Only plain lowercase words: capitalised words, numbers and words with
   apostrophes or hyphens are never broken (the user's rule from the InDesign tool). */
var GoodHyph = (function () {
  var map = null, maxL = 0, cache = {};
  function build() {
    map = {};
    for (var L in GR_HYPH.p) {
      var s = GR_HYPH.p[L], n = +L;
      for (var i = 0; i < s.length; i += n) {
        var pat = s.substr(i, n), letters = '', pts = [], k = 0;
        for (var j = 0; j < pat.length; j++) {
          var c = pat.charAt(j);
          if (c >= '0' && c <= '9') pts[k] = +c; else { letters += c; k++; }
        }
        var arr = [];
        for (var q = 0; q <= letters.length; q++) arr.push(pts[q] || 0);
        map[letters] = arr;
        if (letters.length > maxL) maxL = letters.length;
      }
    }
  }
  function points(word, minSide) {
    if (!/^[a-z]+$/.test(word)) return [];
    var key = word + '|' + minSide;
    if (cache[key]) return cache[key];
    if (!map) build();
    var w = '.' + word + '.', P = [];
    for (var i = 0; i <= w.length; i++) P.push(0);
    for (i = 0; i < w.length; i++) {
      for (var l = 1; l <= maxL && i + l <= w.length; l++) {
        var v = map[w.substr(i, l)];
        if (v) for (var j = 0; j < v.length; j++) if (v[j] > P[i + j]) P[i + j] = v[j];
      }
    }
    var left = Math.max(GR_HYPH.l, minSide), right = Math.max(GR_HYPH.r, minSide), out = [];
    for (var c = left; c <= word.length - right; c++) if (P[c + 1] % 2) out.push(c);
    return (cache[key] = out);
  }
  return { points: points };
})();
