/* Good Rag engine for the browser: the Auto Rag core (rag-core) driven by a level of refinement,
   the same RAG.levels the InDesign script uses. Uses the runtime's canvas measuring, DOM
   calibration, <br class="ar-br"> insertion and per-line tracking correction.

   settings (all optional):
     level        'natural' | 'meticulous'   (default meticulous)
     track        0..20   tracking allowance, +- InDesign units (1/1000 em). Default: the level's
     softBreaks   true    may move a word down with a soft line break
     wordSpacing  true    may adjust word spacing subtly
     inset        0..16   how far the column's right edge may move in, % of its width. Default: 16
     hyph         false   may hyphenate (only to close a real hole, never capitalised words)

   The designer's process, as the solver runs it: it looks at every possible line break in the
   paragraph at once (dynamic programming over the whole paragraph, so every change is judged by
   its effect on all the lines after it), and for each line asks whether tightening inside the
   allowance pulls the next word up, whether a soft break pushing a word down reads better, and
   how far a short line may loosen. Lines inside the level's free band keep their natural spacing.
*/
var GoodRagEngine = (function () {
  var AR = AutoRag;
  var DEFAULTS = { level: 'meticulous', track: 20, softBreaks: true, wordSpacing: true, inset: 16, hyph: false, hand: [] };
  var LEVELS = ['natural', 'meticulous'];

  // "your | typeface" may break when the rag needs it, like "of | the": held at every level,
  // but yielding at meticulous. Browser only; the InDesign script keeps the stricter core list.
  var POSS = ['my', 'your', 'his', 'her', 'its', 'our', 'their'];
  RAG.strongAfter = ' ' + RAG.strongAfter.trim().split(/\s+/).filter(function (w) { return POSS.indexOf(w) < 0; }).join(' ') + ' ';
  RAG.prepAfter += POSS.join(' ') + ' ';

  // Two levels on screen. The allowance is the same both ways. natural: calm, half the range. meticulous: a near
  // perfect edge, using the whole allowance. (The InDesign script keeps the core's own levels.)
  var CORE = RAG.levels.meticulous, lv = function (o) { var x = {}, k; for (k in CORE) x[k] = CORE[k]; for (k in o) x[k] = o[k]; return x; };
  RAG.levels = {
    natural:    lv({ track: 10, words: [-0.1, 0.1], band: 2, loosen: 1, contrast: 600 }),
    meticulous: lv({ track: 20, words: [-0.2, 0.2], band: 0, loosen: 1 })
  };
  // what each costs the eye, in (% of the measure)^2: spacing at its limit, spacing that jumps from one
  // line to the next, and ending a line on a word that belongs to the next one
  var EYE = {
    natural:    { dent: 3, space: 80, jump: 60, strong: 25,  prep: 14, medium: 4, name: 10 },
    meticulous: { dent: 8, space: 24, jump: 110, strong: 25,  prep: 5,  medium: 1, name: 4 }
  };

  function levelTrack(l) { return (RAG.levels[l] || RAG.levels.natural).track; }
  function levelSpace(l) { return Math.round(-(RAG.levels[l] || RAG.levels.natural).words[0] * 100); }
  function defaultsFor(level) { var d = {}; for (var k in DEFAULTS) d[k] = DEFAULTS[k]; d.level = level; d.track = levelTrack(level); d.space = levelSpace(level); d.hand = []; d.breaks = []; return d; }

  // fills in defaults and reads the older settings shape ({tight, track, words, hyph:'off'})
  function norm(S) {
    S = S || {};
    var level = S.level === 'refined' ? 'natural' : S.level;   // the old name
    if (!RAG.levels[level]) level = S.tight !== undefined ? (S.tight >= 90 ? 'meticulous' : 'natural') : DEFAULTS.level;
    var o = defaultsFor(level);
    if (S.track !== undefined && S.track !== null) o.track = Math.max(0, Math.min(20, +S.track));
    if (S.space !== undefined && S.space !== null) o.space = Math.max(0, Math.min(20, +S.space));
    var inset = parseFloat(S.inset); if (isFinite(inset)) o.inset = Math.max(0, Math.min(DEFAULTS.inset, Math.round(inset)));
    if (S.breaks && S.breaks.length) o.breaks = S.breaks.filter(function (x) { return x > 0; }).map(Math.round).sort(function (a, b) { return a - b; }).filter(function (x, i, a) { return !i || a[i - 1] !== x; });
    if (S.width > 0) { o.width = Math.round(+S.width); if (S.past) o.past = true; }   // past: it was dragged beyond its column on purpose
    if (o.breaks.length && S.at > 0) o.at = Math.round(+S.at);                         // the width its line breaks were placed at
    if (S.softBreaks !== undefined) o.softBreaks = !!S.softBreaks;
    if (S.wordSpacing !== undefined) o.wordSpacing = !!S.wordSpacing;
    else if (typeof S.words === 'number') o.wordSpacing = S.words > 0;
    if (S.hyph !== undefined) o.hyph = S.hyph === true || S.hyph === 'rare' || S.hyph === 'often';
    if (S.hand && S.hand.length) o.hand = S.hand.filter(function (x) { return x && x.length >= 3 && x[1] > x[0] && x[2]; }).map(function (x) { return x[3] === 'w' ? [x[0], x[1], x[2], 'w'] : [x[0], x[1], x[2]]; });
    return o;
  }

  /* ---- languages ----
     Chinese, Japanese, Thai, Lao, Khmer and Burmese run without spaces, so a line may end between two characters.
     Chinese and Japanese: anywhere but before closing marks and small kana or after opening marks, and rather between
     words than inside one. The others: only between words, which the browser's own dictionary finds (Intl.Segmenter). */
  var CJ = /[\u2e80-\u2fdf\u3000-\u30ff\u3100-\u312f\u31a0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef\u{20000}-\u{3ffff}]/u;
  var SEA = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;
  // Tibetan ends a line after the dot between syllables, older Ethiopic after its word mark
  var DOTTED = /[\u0f0b\u0f0d\u0f0e\u1361-\u1368](?=[\u0f40-\u0fbc\u1200-\u135a])/g;
  var NOSTART = /[\p{M}\p{Cf}\p{Pe}\p{Pf}!%,.:;?\u00b7\u2010-\u2014\u2025\u2026\u2030\u2103\u3001\u3002\u3005\u301c\u303b\u3041\u3043\u3045\u3047\u3049\u3063\u3083\u3085\u3087\u308e\u3095\u3096\u309b-\u309e\u30a1\u30a3\u30a5\u30a7\u30a9\u30c3\u30e3\u30e5\u30e7\u30ee\u30f5\u30f6\u30fb-\u30fe\u31f0-\u31ff\uff01\uff05\uff0c\uff0e\uff1a\uff1b\uff1f\uff5e\uff61\uff64\uff65\u0e2f\u0e46\u0eaf\u0ec6\u104a\u104b\u17d4-\u17d6]/u;
  // small Chinese words the dictionary cuts loose: "not", "very", "each" lean on the next word; particles belong to the one before
  var LEANS = /[\u4e0d\u6ca1\u6c92\u5f88\u6700\u66f4\u6bcf\u7b2c\u8fd9\u9019\u90a3]/, TRAILS = /[\u7684\u4e86\u5730\u5f97\u7740\u8457\u5417\u55ce\u5462\u5427\u4eec\u5011]/;
  // Japanese: a loanword in katakana is one word, and so are the polite endings (masu, masen, desu, deshita)
  var KANA = /[\u30a1-\u30fa\u30fc]{2}|\u307e[\u3059\u305b\u3057]|\u3067[\u3059\u3057]|\u305b\u3093|\u3057\u305f/;
  var NOEND = /[\p{Ps}\p{Pi}$#\u00a3\u00a5\uff04\uffe5\uffe1]/u;
  // a word is what sits between places a line may end: a no-break space holds its two words together
  var WORD = /[^ \t\n\r\f\v\u1680\u2000-\u2006\u2008-\u200a\u205f]+/g;
  // tracking pulls joined letters apart
  var JOINED = /[\u0980-\u09ff\u{1e900}-\u{1e95f}\u0600-\u06ff\u0700-\u074f\u0750-\u077f\u07c0-\u07ff\u08a0-\u08ff\u0900-\u09ff\u0a00-\u0a7f\u1800-\u18af\ufb50-\ufdff\ufe70-\ufefc]/u;
  // a note's marker stays with the word it follows: superscript figures, and circled or bracketed ones after a character
  var NOTE = /[\u00b2\u00b3\u00b9\u2070-\u209c]/, RING = /[\u2460-\u249b\u24ea-\u24ff\u2776-\u2793\u3220-\u3229\u3280-\u3289]/;
  var segs = {};
  function wordEnds(w, lang) {
    if (typeof Intl === 'undefined' || !Intl.Segmenter) return null;
    var k = lang || (SEA.test(w) ? 'th' : /[\u3040-\u30ff]/.test(w) ? 'ja' : 'zh'), at = {};
    if (!segs[k]) { try { segs[k] = new Intl.Segmenter(k, { granularity: 'word' }); } catch (e) { segs[k] = new Intl.Segmenter(undefined, { granularity: 'word' }); } }
    for (var x of segs[k].segment(w)) at[x.index] = true;
    return at;
  }
  // where a run without spaces may break: [offset, 1 between words | 1.5 inside a word | 2 between a number and what it counts | 3, 4 after the hyphen of a compound]
  function joints(w, lang) {
    var out = [], m, at = /\p{L}[-\u2010](?=\p{L})/gu;
    // "one-click" may break after its own hyphen, as it does in any browser. 4: a stub of one or two letters ("in-person")
    while ((m = at.exec(w))) {
      var cut = m.index + m[0].length, near = Math.min(w.slice(out.length ? out[out.length - 1][0] : 0, cut).replace(/\P{L}/gu, '').length, /^\p{L}*/u.exec(w.slice(cut))[0].length);
      out.push([cut, near < 3 ? 4 : 3]);
    }
    if (out.length) return out;
    while ((m = DOTTED.exec(w))) out.push([m.index + 1, 1]);
    if (out.length) return out;
    if (!CJ.test(w) && !SEA.test(w)) return out;
    var ends = wordEnds(w, lang), ch = Array.from(w), off = 0;
    for (var i = 1; i < ch.length; i++) {
      var p = ch[i - 1], q = ch[i]; off += p.length;
      if (NOSTART.test(q) || NOEND.test(p) || NOTE.test(q) || (RING.test(q) && /\p{L}/u.test(p)) || /[\u200d\u2060\u00a0\u202f\ufeff]/.test(p + q)) continue;
      if (CJ.test(p) || CJ.test(q)) out.push([off, /\d/.test(p) ? 2 : (ends && !ends[off]) || LEANS.test(p) || TRAILS.test(q) || KANA.test(p + q) ? 1.5 : 1]);       // a number stays with what it counts
      else if ((SEA.test(p) || SEA.test(q)) && ends && ends[off]) out.push([off, 1]);
    }
    return out;
  }
  /* Mostly Chinese or Japanese: square characters fill a line by themselves, so the edge should be as even as it can be.
     A few words of English among them do not change that; a few Chinese words in an English paragraph do not start it. */
  function square(text) {
    var cj = 0, other = 0;
    for (var c of text) if (/[\p{L}\p{N}]/u.test(c)) { if (CJ.test(c)) cj++; else other++; }
    return cj * 2 > other;                                        // a square is about as wide as two letters
  }
  // how much text there is, in words: about two Chinese characters make one
  function wordCount(text) {
    return (text.match(WORD) || []).reduce(function (s, w) { return s + Math.max(1, (w.match(DOTTED) || []).length, CJ.test(w) || SEA.test(w) ? Math.round(AR._letters(w) / (SEA.test(w) ? 4 : 2)) : 1); }, 0);
  }
  function langOf(el) { var l = el && el.closest && el.closest('[lang]'); return l ? (l.getAttribute('lang') || '').toLowerCase().split('-')[0] : ''; }
  // words that belong to the next one, per language: [strong, preposition, medium], as RAG's own English lists
  var SMALL = {
    fr: ['le la les un une des du de ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs', '\u00e0 au aux en dans par pour sur avec sans sous chez vers entre', 'et ou mais ni que qui si je tu il elle on nous vous ils elles ne est sont'],
    es: ['el la los las un una unos unas mi mis tu tus su sus', 'de del a al en con por para sin sobre entre desde hasta', 'y e o u pero que si no se es son'],
    de: ['der die das den dem des ein eine einen einem einer eines mein meine dein deine sein seine ihr ihre unser unsere', 'in im an am auf aus bei beim mit nach von vom zu zum zur f\u00fcr \u00fcber unter vor um durch gegen ohne', 'und oder aber als wenn dass ist sind nicht ich du er sie es wir'],
    it: ['il lo la i gli le un uno una', 'di del della dei degli delle a al alla ai alle in nel nella da dal dalla con su sul sulla per tra fra', 'e o ma che se non si \u00e8 sono'],
    pt: ['o a os as um uma', 'de do da dos das em no na nos nas por para com sem', 'e ou mas que se n\u00e3o \u00e9 s\u00e3o'],
    nl: ['de het een mijn jouw haar ons onze', 'van in op aan bij met naar uit voor over onder door tot te', 'en of maar dat die niet is zijn'],
    af: ['die my jou sy haar ons', 'in op aan by met na van uit vir oor onder deur tot te', 'en of maar dat wat nie is'],
    ca: ['el la els les un una uns unes', 'de del dels a al als en amb per pel pels sense sobre entre fins', 'i o però que si no es és són'],
    gl: ['o a os as un unha uns unhas', 'de do da dos das en no na nos nas por para con sen', 'e ou pero que se non é son'],
    ro: ['un o niște al a ai ale', 'de la în din pe cu pentru prin spre fără sub peste între', 'și sau dar că nu se este sunt să'],
    sv: ['en ett den det de min mitt mina din ditt dina sin sitt sina vår vårt våra', 'i på av till från med för om vid hos mot utan över under efter mellan genom', 'och eller men att som är inte jag du han hon vi ni'],
    da: ['en et den det de min mit mine din dit dine sin sit sine vores', 'i på af til fra med for om ved hos mod uden over under efter mellem gennem', 'og eller men at som er ikke jeg du han hun vi'],
    no: ['en ei et den det de min mitt mine din ditt dine sin sitt sine vår vårt våre', 'i på av til fra med for om ved hos mot uten over under etter mellom gjennom', 'og eller men at som er ikke jeg du han hun vi'],
    // the Slavic one-letter words never end a line in good setting
    pl: ['i a o u w z', 'we ze na do od po za pod nad przed przez przy dla bez między', 'oraz ale lub albo że nie jest są jak czy'],
    cs: ['a i k o s u v z', 'ke ku ve ze na do od po za pod nad před při pro bez mezi přes', 'ale nebo že ne je jsou jak když'],
    sk: ['a i k o s u v z', 'ku so vo zo na do od po za pod nad pred pri pre bez medzi cez', 'ale alebo že nie je sú ako keď'],
    sl: ['a in s z k h v o u', 'na po za iz od do brez pod nad pri skozi med pred ob', 'ali da ne je so kot'],
    hr: ['a i u o s k', 'na po za iz od do bez pod nad pri kroz među pred sa ka uz', 'ali ili da ne je su kao'],
    sr: ['а и у о с к a i u o s k', 'на по за из од до без под над при кроз међу пред са ка уз na po za iz od do bez pod nad pri kroz među pred sa ka uz', 'али или да не је су као ali ili da ne je su kao'],
    ru: ['а в и к о с у я', 'во ко со на по за из от до для без под над при про об обо через между перед', 'но или что не ни как это'],
    uk: ['а в у і й о з я', 'на по за із зі від до для без під над при про через між перед', 'але або що не ні як це та'],
    be: ['а в у і й о з я', 'на па за із са ад да для без пад над пры пра праз між перад', 'але або што не ні як гэта'],
    bg: ['а в и с о у', 'във със на по за от до из без под над при през между пред към', 'но или че не как да ще е са'],
    mk: ['а и в о у', 'во со на по за од до без под над при низ меѓу пред кон', 'но или дека не како да ќе е се'],
    el: ['ο η το οι τα τον την τη του της των τους τις ένας μια μία ένα', 'σε στο στη στην στον στους στις στα από με για προς χωρίς κατά μετά', 'και ή αλλά που ότι να θα δεν μην είναι'],
    lt: ['', 'į iš su be prie nuo iki už po per ant', 'ir ar bet kad ne yra'],
    lv: ['', 'uz no ar bez pie līdz par pēc pa', 'un vai bet ka ne ir'],
    hu: ['a az egy', '', 'és vagy de hogy nem'],
    fi: ['', '', 'ja tai mutta että ei on'],
    et: ['', '', 'ja või aga et ei on'],
    tr: ['bir bu şu', '', 've veya ama'],
    id: ['para sebuah seorang', 'di ke dari pada untuk dengan oleh tanpa dalam', 'dan atau tetapi yang tidak adalah'],
    vi: ['các những một mỗi', 'của ở tại với cho từ trong trên dưới', 'và hoặc nhưng là không'],
    sw: ['', 'ya wa za la cha vya kwa katika', 'na au lakini'],
    he: ['', 'של על אל עם את בין לפני אחרי בלי', 'או אבל כי לא גם הוא היא'],
    ar: ['', 'في من إلى على عن مع بين بعد قبل تحت فوق', 'أو لا لم لن ما هو هي أن'],
    fa: ['', 'به از در با برای تا بر', 'و یا اما که این آن'],
    ur: ['', '', 'اور یا کہ'],
    hi: ['', '', 'और या कि लेकिन']
  };
  // words that belong to the one before them, so a line never starts with one: "in", "from", "of" follow their noun in Hindi and Urdu
  var AFTER = {
    hi: 'में से को का की के ने पर तक भी ही तो',
    ur: 'میں سے کو کا کی کے نے پر تک بھی ہی تو'
  };
  function follows(words, i, lang) {
    var l = AFTER[ALIAS[lang] || lang], w = words[i + 1];
    return !!l && !!w && !/[,;:.!?\u0964\u060c\u061b\u06d4]$/.test(words[i]) && (' ' + l + ' ').indexOf(' ' + w.replace(/[\p{P}]+$/u, '') + ' ') >= 0;
  }
  var ALIAS = { nb: 'no', nn: 'no', bs: 'hr', sh: 'sr', ms: 'id', iw: 'he', 'in': 'id' };
  function speak(lang) {
    var was = [RAG.strongAfter, RAG.prepAfter, RAG.mediumAfter];
    if (lang && !/^(en|zh|ja|ko|th|lo|km|my)$/.test(lang)) {                // these keep the English lists, for the English among them
      var l = SMALL[ALIAS[lang] || lang] || ['', '', '']; RAG.strongAfter = ' ' + l[0] + ' '; RAG.prepAfter = ' ' + l[1] + ' '; RAG.mediumAfter = ' ' + l[2] + ' ';
    }
    return function () { RAG.strongAfter = was[0]; RAG.prepAfter = was[1]; RAG.mediumAfter = was[2]; };
  }

  // text -> tokens. With hyphenation a word becomes several tokens joined by hy[i] = true.
  function tokens(text, S, lang) {
    var out = { pieces: [], whole: [], after: [], hy: [], gl: [] }, re = new RegExp(WORD.source, 'g'), m, minLen = 8, minSide = 3;
    var hyph = S.hyph && S.softBreaks;
    while ((m = re.exec(text))) {
      var w = m[0], cuts = [];
      if (hyph && w.length >= minLen && !RAG.isCap(w)) {
        var core = /^([^A-Za-z]*)([a-z]+)([^A-Za-z]*)$/.exec(w);
        if (core && core[2].length >= minLen) {
          var pts = GoodHyph.points(core[2], minSide);
          for (var i = 0; i < pts.length; i++) cuts.push(core[1].length + pts[i]);
        }
      }
      var glue = cuts.length ? [] : joints(w, lang);
      if (glue.length) cuts = glue.map(function (g) { return g[0]; });
      var prev = 0;
      for (var c = 0; c <= cuts.length; c++) {
        var end = c < cuts.length ? cuts[c] : w.length;
        out.pieces.push(w.slice(prev, end));
        out.whole.push(w);
        out.after.push(m.index + end);
        out.hy.push(c < cuts.length && !glue.length);
        out.gl.push(c < cuts.length && glue.length ? glue[c][1] : 0);
        prev = end;
      }
    }
    return out;
  }
  function join(tk, a, b) { var s = ''; for (var i = a; i < b; i++) s += tk.pieces[i] + (i < b - 1 && !tk.hy[i] && !tk.gl[i] ? ' ' : ''); return s; }

  // where the text wraps by itself: the longest line from a that fits untouched
  function geometry(widths, spaces, chars, measure, indent, adj) {
    var n = widths.length, pw = [0], ps = [0], pc = [0], safety = RAG.opts.safety;
    for (var i = 0; i < n; i++) { pw.push(pw[i] + widths[i]); ps.push(ps[i] + spaces[i]); pc.push(pc[i] + chars[i]); }
    function W(a) { return a === 0 ? measure - (indent || 0) : measure; }
    function len(a, b) { return pw[b] - pw[a] + (ps[b - 1] - ps[a]); }
    function shrink(a, b) {
      var C = RAG.capsOverride || { wMin: 0, tMin: 0 }, gaps = b - a - 1;
      return (adj.words ? (ps[b - 1] - ps[a]) * -C.wMin : 0) + (adj.letters ? (pc[b] - pc[a] + gaps) * adj.em * -C.tMin : 0);
    }
    function nat(a) { var b = a + 1; while (b < n && len(a, b + 1) <= W(a) - safety) b++; return b; }
    function pullable(a, b) { return b < n && len(a, b + 1) - shrink(a, b + 1) <= W(a) - safety; }
    return { n: n, nat: nat, pullable: pullable, len: len, W: W };
  }

  // soft breaks off: every line ends where the text wraps by itself, or one word later when
  // tightening inside the allowance pulls that word up. Try the combinations, keep the best.
  function solveWithoutBreaks(tk, widths, spaces, chars, measure, indent, adj, hard0) {
    var g = geometry(widths, spaces, chars, measure, indent, adj), paths = [], LIMIT = 256;
    (function walk(a, acc) {
      if (paths.length >= LIMIT) return;
      var b = g.nat(a);
      if (b >= g.n) { paths.push(acc); return; }
      walk(b, acc.concat(b - 1));
      if (adj.intensity && g.pullable(a, b)) {
        var b2 = b + 1;
        if (b2 >= g.n) paths.push(acc); else walk(b2, acc.concat(b2 - 1));
      }
    })(0, []);
    var best = null, a2 = {};
    for (var k in adj) a2[k] = adj[k];
    a2.target = 1;
    for (var p = 0; p < paths.length; p++) {
      var nb = [], hard = [], set = {};
      for (var q = 0; q < paths[p].length; q++) set[paths[p][q]] = true;
      for (var i = 0; i < g.n; i++) { var hh = !!(hard0 && hard0[i]); nb.push(!set[i] && !hh && i < g.n - 1); hard.push(hh); }
      var r = RAG.solve(tk.whole, widths, spaces, hard, nb, measure, indent, a2);
      if (r && r.cost < 1e9 && (!best || r.cost < best.cost)) best = r;
    }
    return best;
  }

  /* The evenest edge. Tries a few edges at or just inside the measure; for each, dynamic programming
     over pairs of lines finds the breaks whose lines land closest to that edge, weighing the spacing
     it takes, how much spacing changes between neighbours, and phrases that would be split.
     Never ragged either: a line more than two steps inside the edge pays DEEP, and two such lines in a row pay PAIR,
     because together they read as a bite out of the paragraph.
     Never loose beside tight: spacing that changes by more than EASY (10 of the 20) between neighbours pays SWING;
     FINE stopping places per step give the lines room to ease into each other.
     Never justified: each line may stop at the edge or a few small steps inside it, and two neighbours
     (the last line too) that would end closer than one step pay FLUSH, more than any phrase or dent worth keeping.
     Chinese and Japanese are the exception (tk.square): their characters are all one width, so a stepped edge looks like
     saw teeth. No FLUSH there: the lines may all end together.
     They break between any two characters, in headlines too: a whole word is not worth a notch in the edge.
     Only a number split from what it counts pays INWORD, and a word of theirs inside another language's paragraph.
     A compound broken after its own hyphen pays COMPOUND, twice that for a stub: worth it only to close a real hole.
     A Hindi or Urdu line starting with a word that belongs to the one before pays PARTED: almost never.
     only (optional): the line ends allowed, when the breaks are already decided.
     pick (optional): the edge to use, 0 to adj.inset, when the whole column has agreed on one. */
  var STEP = 0.4, FLUSH = 150, REACH = 4, DEEP = 1200, PAIR = 400, SWING = 600, EASY = 0.5, FINE = 2, COMPOUND = 200, INWORD = 400, PARTED = 1500;                                    // the step is in ems: enough to see, too little to look ragged
  var asked = new Map();
  function even(tk, widths, spaces, hard, chars, measure, indent, adj, hyW, K, only, pick) {
    var key = JSON.stringify([tk.pieces, tk.whole, tk.hy, tk.gl, tk.lang, tk.square, widths, spaces, hard, chars, measure, indent, adj, hyW, K, only, RAG.capsOverride, RAG.opts, RAG.strongAfter, RAG.prepAfter, RAG.mediumAfter]);
    var found = asked.get(key);
    if (!found) { found = search(tk, widths, spaces, hard, chars, measure, indent, adj, hyW, K, only); if (asked.size > 120) asked.delete(asked.keys().next().value); }
    else asked.delete(key);
    asked.set(key, found);                                        // the latest asked is the last to go
    if (!found.best) return null;
    var best = found.ends[pick] || found.best, out = { breaks: [], lines: [], fit: [], cost: best.c, costs: found.costs.slice(), edge: best.e };
    for (var x = best; x && x.prev; x = x.prev) {
      out.lines.unshift([x.a, x.b]);
      out.fit.unshift({ L: x.q.L, Leff: x.q.Leff, ws: x.q.ws, ls: x.q.ls, hy: x.b < widths.length && !!tk.hy[x.b - 1] });
      if (x.b < widths.length && !hard[x.b - 1]) out.breaks.unshift(x.b - 1);
    }
    return out;
  }
  function search(tk, widths, spaces, hard, chars, measure, indent, adj, hyW, K, only) {
    var n = widths.length, C = RAG.capsOverride, pw = [0], ps = [0], pc = [0], pg = [0], i, bond = [];
    for (i = 0; i < n; i++) {
      pw.push(pw[i] + widths[i]); ps.push(ps[i] + spaces[i]); pc.push(pc[i] + chars[i]); pg.push(pg[i] + (tk.hy[i] || tk.gl[i] ? 0 : 1));
      var bp = i < n - 1 && !hard[i] && !tk.hy[i] && !tk.gl[i] ? RAG.breakPenalty(tk.whole, i) : 0, o = RAG.opts;
      if (i < n - 1 && !hard[i] && ENUM.test(tk.whole[i])) { bond.push(K.strong * 4); continue; }      // "1." stays with what it numbers
      if (tk.square && i < n - 1 && !hard[i] && !tk.gl[i] && /\d$/.test(tk.pieces[i]) && CJ.test(tk.pieces[i + 1].charAt(0))) { bond.push(PARTED * 4); continue; }      // "3.5 米": a number and its unit, with a space between
      if (i < n - 1 && !hard[i] && !tk.hy[i] && !tk.gl[i] && follows(tk.whole, i, tk.lang)) { bond.push(PARTED); continue; }
      bond.push(tk.hy[i] ? 12 : tk.gl[i] ? (tk.gl[i] > 2 ? COMPOUND * (tk.gl[i] - 2) : tk.gl[i] > 1 && (tk.gl[i] === 2 || !tk.square) ? INWORD : 0) : bp >= o.bondStrong ? K.strong : bp >= o.bondPrep ? K.prep : bp >= o.bondName ? K.name : bp > 0 ? K.medium : 0);
    }
    var room = measure - RAG.opts.safety, best = null, costs = [], ends = [];
    // a line that stops short: small misses hardly show, a dent past 4% does
    function gap(d) { var o = Math.max(0, d - 4); return d * d + K.dent * o * o; }
    function deep(x) { x = Math.max(0, x - 2 * STEP); return DEEP * x * x; }
    var step = STEP * adj.em;
    function single(a, b) { while (++a < b) if (!(tk.gl[a - 1] > 2)) return false; return true; }      // one word, or the parts of one compound
    // one line, words a..b-1, reaching for `edge`, or `k` steps inside it
    function line(a, b, edge, k) {
      var full = a === 0 ? edge - (indent || 0) : edge, W = full - k * step, gaps = pg[b - 1] - pg[a], last = b === n || hard[b - 1];
      var L = pw[b] - pw[a] + ps[b - 1] - ps[a] + (b < n && tk.hy[b - 1] ? hyW : 0), letters = pc[b] - pc[a] + gaps;
      var sp = gaps ? (ps[b - 1] - ps[a]) : 0, u = 0, reach;
      if (L > W) { reach = (adj.words ? sp * -C.wMin : 0) + (adj.letters ? letters * adj.em * -C.tMin : 0); u = reach > 0 ? -(L - W) / reach : -9; if (u < -1.0001) return b - a === 1 ? { over: 1, L: L, Leff: L, u: 0, gaps: gaps, last: last } : null; }
      else if (!last && L < W) { reach = (adj.words ? sp * C.wMax : 0) + (adj.letters ? letters * adj.em * C.tMax : 0); u = reach > 0 ? Math.min(1, (W - L) / reach) : 0; }
      var q = { L: L, u: u, gaps: gaps, last: last };
      q.ws = !gaps || !adj.words ? 0 : u * (u < 0 ? -C.wMin : C.wMax) * sp / gaps;
      q.ls = adj.letters ? u * (u < 0 ? -C.tMin : C.tMax) * adj.em : 0;
      q.Leff = L + gaps * q.ws + letters * q.ls;
      q.d = full - q.Leff;                                        // how far inside the edge it stops
      q.t = q.ls / adj.em * 50;                                   // tracking in twentieths of the +-20 scale
      q.cost = K.space * q.t * q.t + (last ? 0 : gap((full - q.Leff) / measure * 100) + deep(q.d / adj.em)) + (b < n ? bond[b - 1] : 0);
      if (b < n && last && a > 0 && !hard[a - 1] && single(a, b)) q.cost += 9000;    // a list item, or text before a set line break, has a last line too
      if (b === n && n > 3) q.cost += (single(a, b) ? 9000 : 0) + (L < 0.25 * measure ? 60 : 0);
      return q;
    }
    /* Chinese and Japanese fill their lines by themselves. The lines as they fall, unless something is really wrong with
       them: a line more than a character short of the longest (a long Latin word moved down), a number parted from its unit,
       a note parted from its word, or a last line of one character. Null then, and the search below sets the paragraph. */
    function asItFalls() {
      var node = { c: 0, t: null, prev: null }, lo = Infinity, hi = 0, a = 0, b, q, next;
      while (a < n) {
        for (b = a + 1, q = line(a, b, measure, 0); b < n && !hard[b - 1]; b++) { next = line(a, b + 1, measure, 0); if (!next || next.over || next.L > (a ? measure : measure - (indent || 0)) + 0.01) break; q = next; }
        if (!q || q.over || (b < n && !hard[b - 1] && bond[b - 1] >= INWORD)) return null;
        q.u = q.ws = q.ls = q.t = 0; q.Leff = q.L; q.d = (a ? measure : measure - (indent || 0)) - q.L;
        if (!q.last) { lo = Math.min(lo, q.L + (a ? 0 : indent || 0)); hi = Math.max(hi, q.L + (a ? 0 : indent || 0)); }
        else if (a > 0 && (tk.pieces.slice(a, b).join('').match(/[\p{L}\p{N}]/gu) || []).length < 2) return null;
        node = { c: 0, t: 0, prev: node, a: a, b: b, q: q }; a = b;
      }
      return hi - lo > adj.em * 1.1 ? null : node;
    }
    var falls = tk.square && !only ? asItFalls() : null;
    if (falls) {
      for (var g = 0; g <= adj.inset; g++) { ends[g] = Object.assign({}, falls, { e: g }); costs[g] = g * g * 1.5; }      // its column may agree on any edge: its lines stay
      return { best: ends[0], ends: ends, costs: costs };
    }
    for (var e = 0; e <= adj.inset; e++) {
      var edge = room - measure * e * 0.01, at = [], done = null;
      for (i = 0; i <= n; i++) at.push([]);
      at[0].push({ c: 0, t: null, prev: null });
      for (var a = 0; a < n; a++) {
        if (!at[a].length) continue;
        for (var b = a + 1; b <= n; b++) {
          if (only && b < n && !only[b - 1]) continue;
          // far too short, and the next word fits as well: never the line to pick (keeps long Chinese text quick)
          if (!only && b < n && !hard[b - 1] && !hard[b] && b + 1 < n && pw[b + 1] - pw[a] + ps[b] - ps[a] < edge * 0.5) continue;
          var q0 = line(a, b, edge, 0);
          if (!q0) break;
          for (var k = 0, was = null; k < 4 * FINE; k++) {
            var q = k ? line(a, b, edge, k / FINE) : q0;
            if (!q || (k && (q.over || q.last))) break;
            if (was !== null && Math.abs(q.d - was) < 0.5) continue;   // it cannot reach that far: the same line again
            was = q.d;
            if (q.over) q.cost = 400, q.t = 0, q.ws = 0, q.ls = 0, q.d = 0;
            var top = null;
            for (i = 0; i < at[a].length; i++) {
              var s = at[a][i], c = s.c + q.cost; if (top && c >= top.c) continue;      // the rest only adds to it
              if (s.t !== null && !q.last) { var dt = Math.abs(s.t - q.t), sw = dt > EASY ? dt - EASY : 0; c += K.jump * (dt * dt) + SWING * (sw * sw); if (top && c >= top.c) continue; }
              if (s.q) {
                var near = Math.abs(s.q.d - q.d);
                var both = Math.min(s.q.d, q.last ? 0 : q.d) / adj.em - 0.8; if (both > 0 && !s.q.last) c += PAIR * Math.min(1, both * 2.5);
                if (!tk.square && near < step - 0.5) c += FLUSH * (1 - near / step * 0.5);
                if (!tk.square && s.prev.q && Math.abs(s.prev.q.d - q.d) < step / 2) c += 8;   // in, out, in, out is a pattern too
              }
              if (!top || c < top.c) top = { c: c, t: q.t, prev: s, a: a, b: b, q: q };
            }
            at[b].push(top);
          }
          if (hard[b - 1]) break;
        }
      }
      for (i = 0; i < at[n].length; i++) if (!done || at[n][i].c < done.c) done = at[n][i];
      if (done) done.e = e;
      costs.push(Infinity);
      if (!done) continue;
      done.c += e * e * (tk.square ? 6 : 1.5); if (!best || done.c < best.c) best = done;   // a narrower column costs a little, and more where squares would fill it anyway
      ends[e] = done;
      // for the column: how far inside the edge its longest line stops, so the paragraph would look narrower than its neighbours
      var near = Infinity; for (var y = done; y && y.prev; y = y.prev) if (!y.q.last) near = Math.min(near, Math.max(0, y.q.d));
      near = near === Infinity ? 0 : near / measure * 100; costs[e] = done.c + REACH * near * near;
    }
    return { best: best, ends: ends, costs: costs };
  }

  // how uneven a set paragraph looks: short lines, tracking that jumps line to line, lines ending on
  // a word that belongs to the next one ("a | party"), a stub of a last line
  function rough(r, words, w, em) {
    var fit = r.fit, n = fit.length - 1, hi = 0, lo = Infinity, sq = 0, jump = 0, bad = 0, i;
    if (n < 1) return 0;
    for (i = 0; i < n; i++) { hi = Math.max(hi, fit[i].Leff); lo = Math.min(lo, fit[i].Leff); }
    for (i = 0; i < n; i++) {
      sq += Math.pow((hi - fit[i].Leff) / w * 100, 2);
      if (i) jump = Math.max(jump, Math.abs(fit[i].ls - fit[i - 1].ls) / em * 1000);
      var bp = RAG.breakPenalty(words, r.lines[i][1] - 1);
      bad += bp >= RAG.opts.bondStrong ? 6 : bp >= RAG.opts.bondPrep ? 1.5 : 0;
    }
    var last = r.lines[n];
    return (hi - lo) / w * 100 + Math.sqrt(sq / n) + jump * 0.12 + bad + (fit[n].L / w < 0.25 ? 10 : 0) + (last[1] - last[0] < 2 ? 20 : 0);
  }

  // measure + solve, no DOM changes
  function plan(el, S, f, text, shrinkBy) {
    S = norm(S);
    var lang = langOf(el);
    if (lang && lang !== 'en') S.hyph = false;                    // the hyphenation patterns are English
    if (JOINED.test(text) || square(text)) S.track = 0;          // square characters keep their grid: no spacing between them
    var tk = tokens(text, S, lang), n = tk.pieces.length; tk.lang = lang; tk.square = square(text);
    if (n < 2) return null;
    var me = AR._measure(tk.pieces, f), hyW = AR._measure(['-'], f).widths[0];
    if (f.icons && f.icons.length) {                              // an icon belongs to the word it touches
      me.widths = me.widths.slice();
      f.icons.forEach(function (c) { for (var t = 0; t < n; t++) if (c.at <= tk.after[t] || t === n - 1) { me.widths[t] += c.w; break; } });
    }
    if (f.runs && (f.runs.fonts.length || f.runs.pads.length)) {
      me.widths = me.widths.slice();
      f.runs.fonts.forEach(function (x) {
        x.f.k = x.f.k || f.k;
        for (var t = 0; t < n; t++) {
          var a = Math.max(x.a, tk.after[t] - tk.pieces[t].length), b = Math.min(x.b, tk.after[t]); if (b <= a) continue;
          var part = [text.slice(a, b)]; me.widths[t] += AR._measure(part, x.f).widths[0] - AR._measure(part, f).widths[0];
        }
      });
      f.runs.pads.forEach(function (c) { for (var t = 0; t < n; t++) if (c.at <= tk.after[t] || t === n - 1) { me.widths[t] += c.w; break; } });
    }
    // hand tracking widens or narrows the words it covers: the breaks must know
    if (S.hand.length) {
      var emH = parseFloat(f.size), spH = spaceWidth(f);
      me.widths = me.widths.slice();
      for (var t = 0; t < n; t++) {
        var a0 = tk.after[t] - tk.pieces[t].length, b0 = tk.after[t];
        for (var q = 0; q < S.hand.length; q++) {
          var hq = S.hand[q];
          if (hq[3] === 'w') { if (b0 >= hq[0] && b0 < hq[1] && t < n - 1) me.widths[t] += hq[2] / 100 * spH; continue; }
          var ov = Math.min(b0, hq[1]) - Math.max(a0, hq[0]);
          if (ov > 0) me.widths[t] += ov * hq[2] / 1000 * emH;
        }
      }
    }
    var hush = speak(lang), lv = RAG.useLevel(S.level, { track: S.track, wordSpacing: S.wordSpacing, space: S.space });
    try {
      var spaces = [], hard = [], nb = [], chars = [];
      for (var i = 0; i < n; i++) {
        spaces.push(i < n - 1 && !tk.hy[i] && !tk.gl[i] ? me.space : 0);
        hard.push(false); nb.push(false); chars.push(AR._letters(tk.pieces[i]));
      }
      /* forced line breaks: S.breaks holds the text offset where a word must start a new line */
      var hardIdx = [];
      for (var t2 = 1; t2 < n; t2++) {
        var st = tk.after[t2] - tk.pieces[t2].length;
        if (!tk.hy[t2 - 1] && (S.breaks.indexOf(st) >= 0 || (f.ends && f.ends.some(function (e) { return e > tk.after[t2 - 1] && e <= st; })))) { hard[t2 - 1] = true; hardIdx.push(t2 - 1); }
      }
      var adj = { intensity: lv.intensity, em: parseFloat(f.size), chars: chars, words: lv.words, letters: lv.letters, hy: tk.hy, hyW: hyW, inset: S.inset };
      var measure = f.width - (shrinkBy || 0);
      var r = S.softBreaks ? even(tk, me.widths, spaces, hard, chars, measure, f.indent, adj, hyW, EYE[S.level], null, f.pick) ||
                             RAG.solveFit(tk.whole, me.widths, spaces, hard, nb, measure, f.indent, adj)
                           : solveWithoutBreaks(tk, me.widths, spaces, chars, measure, f.indent, adj, hard);
      if (r && !S.softBreaks) {                                    // same breaks, but never flush
        var only = {}; r.lines.forEach(function (l) { only[l[1] - 1] = true; });
        r = even(tk, me.widths, spaces, hard, chars, measure, f.indent, adj, hyW, EYE[S.level], only, f.pick) || r;
      }
      if (!r) return null;
      // what each line did, relative to where the text would wrap by itself from the same start
      var g = geometry(me.widths, spaces, chars, measure, f.indent, adj), notes = [];
      for (var L = 0; L < r.lines.length; L++) {
        var a = r.lines[L][0], b = r.lines[L][1], nat = g.nat(a), note = { kind: 'natural', words: [] };
        if (L < r.lines.length - 1) {
          if (b > nat) note = { kind: 'pulled', words: tk.whole.slice(nat, b) };
          else if (b < nat) note = { kind: 'pushed', words: tk.pieces.slice(b, nat) };
        }
        if (r.fit[L] && r.fit[L].hy) note.hyphen = true;
        notes.push(note);
      }
      return { hardIdx: hardIdx, tk: tk, r: r, width: f.width, S: S, notes: notes, space: me.space, em: parseFloat(f.size) };
    } finally { lv.restore(); hush(); }
  }

  // a line end where the text has no space: with a hyphen, or bare
  function hyphenAt(el, off, bare) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, pos = 0;
    while ((n = walker.nextNode())) {
      var len = n.data.length;
      if (off <= pos + len && off > pos) {
        var rest = n.splitText(off - pos);
        var hy = document.createElement('span'); hy.className = 'ar-hy'; hy.textContent = '-';
        var br = document.createElement('br'); br.className = 'ar-br';
        if (!bare) n.parentNode.insertBefore(hy, rest); n.parentNode.insertBefore(br, rest);
        return;
      }
      pos += len;
    }
  }

  /* a page may already set its own rag (Good Rag's site port: .rag-ln line spans, .rag-br breaks);
     start from the words as written, or the two sets of breaks stack */
  function clean(el) {
    if (!el.querySelector('.rag-ln, .rag-br')) return el.innerHTML;
    var c = el.cloneNode(true);
    c.querySelectorAll('.rag-br').forEach(function (b) { b.remove(); });
    c.querySelectorAll('span.rag-ln').forEach(function (s) { while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s); s.remove(); });
    c.normalize();
    return c.innerHTML;
  }
  function original(el) {
    if (!AR._originals.has(el)) AR._originals.set(el, clean(el));
    return AR._originals.get(el);
  }
  /* A paragraph whose lines were broken by hand, with <br> or one block <span> per line, is still one paragraph.
     Told apart from stacked labels (a title over its caption) by a line that stops mid-sentence, and by
     every line looking the same. Returns the lines' spans or the <br>s, or null. */
  /* Lists are never marked, and never changed unless someone picks one: then each item is set by itself and still
     starts its own line. A real one (li, dt, dd, role=list), and one that is only typed: two or more lines
     that start with a number, a letter or a bullet, split by <br>, by blocks, or by line breaks the page keeps. */
  var MARK = /^\s*(?:[-*\u2022\u2023\u25e6\u25aa\u25cf\u25cb\u25a0\u00b7\u2013\u2014\u2713\u2714\u2192]\s+\S|[\u2022\u25cf\u25aa\u2460-\u2473]|[(\uff08]?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})[.)\uff09]\s+\S|[(\uff08]?\d{1,3}(?:[)\uff09\u3001\uff0e]|\.(?=[^\d\s]))|[(\uff08]?[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]{1,3}[)\uff09\u3001])/;
  var ENUM = /^(?:[(\uff08]?(?:\d{1,3}|[a-zA-Z])[.)\uff09]|[\u2022\u25cf\u25aa\u25e6\u00b7*-])$/;
  function keepsLines(el) { return /^(pre|break-spaces)/.test(getComputedStyle(el).whiteSpace); }
  function typedList(el) {
    var out = '', keeps = keepsLines(el);
    (function walk(p) {
      for (var n = p.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) out += keeps ? n.data : n.data.replace(/\s+/g, ' ');
        else if (n.nodeName === 'BR') { if (!n.classList.contains('ar-br')) out += '\n'; }
        else if (n.nodeType === 1) { var b = /^(block|list-item|flex|grid)$/.test(getComputedStyle(n).display); if (b) out += '\n'; walk(n); if (b) out += '\n'; }
      }
    })(el);
    return out.split('\n').filter(function (l) { return MARK.test(l); }).length > 1;
  }
  function isList(el) {
    if (!el || !el.closest) return false;
    if (/^(LI|UL|OL|MENU|DL|DT|DD)$/.test(el.nodeName) || el.querySelector('li,dt,[role=listitem]') || el.closest('[role=list],[role=listitem]')) return true;
    var li = el.closest('li');                                   // cards are often built as a list without bullets: the paragraphs in those are paragraphs
    return !!(li && getComputedStyle(li).listStyleType !== 'none') || typedList(el);
  }
  // a whole list: items in elements of their own, which must not run together
  function holdsList(el) {
    return /^(UL|OL|MENU|DL)$/.test(el.nodeName) || !!el.querySelector('li,dt,[role=listitem]') ||
      (typedList(el) && [].some.call(el.children, function (c) { return /^(block|list-item|flex|grid)$/.test(getComputedStyle(c).display); }));
  }
  function handLines(el) {
    if (!el || !el.firstElementChild || el.childElementCount > 200 || typedList(el)) return null;
    var kids = [].slice.call(el.children), mid = false, i;
    var runsOn = function (a, b) { return /[^\s.!?:;\u2026][\u201d\u2019"')]*\s*$/.test(a) && /^\s*[\u201c\u2018"'(]*[a-z]/.test(b); };
    if (kids.length > 1 && kids.every(function (k) { return k.tagName === 'SPAN'; })) {
      for (i = el.firstChild; i; i = i.nextSibling) if (i.nodeType === 3 && /\S/.test(i.data)) return null;
      var look = null;
      for (i = 0; i < kids.length; i++) {
        var c = getComputedStyle(kids[i]), l = [c.fontFamily, c.fontSize, c.fontWeight, c.color, kids[i].className.replace(/\S*\d\S*/g, '').trim()].join('|');
        if (c.display !== 'block' || (look !== null && l !== look) || kids[i].querySelector('br,div,p')) return null;
        look = l; if (i && runsOn(kids[i - 1].textContent, kids[i].textContent)) mid = true;
      }
      return mid ? kids : null;
    }
    var brs = [].slice.call(el.querySelectorAll('br:not(.ar-br)')); if (!brs.length) return null;
    var parts = ['']; (function walk(n) { for (n = n.firstChild; n; n = n.nextSibling) { if (n.nodeName === 'BR') { if (!n.classList.contains('ar-br')) parts.push(''); } else if (n.nodeType === 3) parts[parts.length - 1] += n.data; else walk(n); } })(el);
    for (i = 1; i < parts.length; i++) { if (!/\S/.test(parts[i]) && i < parts.length - 1) return null; if (runsOn(parts[i - 1], parts[i])) mid = true; }   // an empty line is a real gap
    return mid ? brs : null;
  }
  /* Things inside a paragraph that are not its words: an icon takes room on the line, a tooltip or hidden note takes none.
     'in': sits on the line.  'out': positioned away or hidden, so its text is not part of the paragraph. */
  function extraKind(n) {
    if (/^(svg|img|picture|math)$/i.test(n.nodeName)) return getComputedStyle(n).position === 'absolute' ? 'out' : 'in';
    var c = getComputedStyle(n);
    return c.display === 'none' || c.position === 'absolute' || c.position === 'fixed' ? 'out' : '';
  }
  // the paragraph's own words, where its icons sit in them, and where a set line break ends a line
  function flow(el) {
    var o = { text: '', icons: [], ends: [], nodes: [], extras: [] };
    (function walk(p) {
      for (var n = p.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { o.text += n.data; o.nodes.push(n); continue; }
        if (n.nodeType !== 1 || (n.classList && n.classList.contains('ar-hy'))) continue;
        if (n.nodeName === 'BR') { if (!n.classList.contains('ar-br')) o.ends.push(n); continue; }
        var k = extraKind(n);
        if (!k) { walk(n); continue; }
        o.extras.push({ n: n, kind: k });
        if (k === 'in') { var c = getComputedStyle(n); o.icons.push({ at: o.text.length, w: n.getBoundingClientRect().width + (parseFloat(c.marginLeft) || 0) + (parseFloat(c.marginRight) || 0) }); }
      }
    })(el);
    return o;
  }
  // text set in another font than the paragraph's (code, a second face, a smaller size), and the padding around it:
  // both change how much room a word takes. Offsets are in the paragraph's own text
  function runsOf(el) {
    var own = AR.fontOf(el), o = { fonts: [], pads: [] }, at = 0, px = function (c, side) { return (parseFloat(c['padding' + side]) || 0) + (parseFloat(c['border' + side + 'Width']) || 0) + (parseFloat(c['margin' + side]) || 0); };
    (function walk(p, f) {
      for (var n = p.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { if (f && n.data) o.fonts.push({ a: at, b: at + n.data.length, f: f }); at += n.data.length; continue; }
        if (n.nodeType !== 1 || n.classList.contains('ar-x')) continue;
        var c = getComputedStyle(n), g = AR.fontOf(n), l = px(c, 'Left'), r = px(c, 'Right'), from = at;
        if (c.fontFamily === getComputedStyle(el).fontFamily) g.k = 0;                       // same face: the page and the canvas disagree by as much as for the paragraph
        walk(n, g.font !== own.font || g.letter !== own.letter ? g : null);
        if (at > from) { if (l) o.pads.push({ at: from + 1, w: l }); if (r) o.pads.push({ at: at, w: r }); }
      }
    })(el, null);
    return o;
  }
  // take the extras out while the lines are worked out, then put the very same ones back
  function lift(el) {
    return flow(el).extras.map(function (x) { var hole = document.createElement('i'); hole.className = 'ar-x'; x.n.parentNode.replaceChild(hole, x.n); return { hole: hole, n: x.n, kind: x.kind }; });
  }
  function putBack(list, kind) { list.forEach(function (x) { if ((!kind || x.kind === kind) && x.hole.parentNode) x.hole.parentNode.replaceChild(x.n, x.hole); }); }
  // whoever broke the lines by hand chose a width too: the longest of them, not the column they sit in
  function handWidth(el, hand) { return hand ? Math.ceil(Math.max.apply(null, lineBoxes(el).map(function (l) { return l.width; }).concat(0))) + 2 : 0; }
  function fontFor(el, hw) { var f = AR.fontOf(el); if (hw > 80) f.width = Math.min(f.width, hw); return f; }
  // the paragraph as written, its hand-set lines run together so it can be set afresh
  function load(el) {
    el.innerHTML = original(el);
    var hand = handLines(el); el.__grHand = handWidth(el, hand); el.__grEnds = [];
    if (!hand) {
      /* a line break between sentences stays a line break: the space put in its place is where the line must end.
         In a run of them only the last is swapped, so an empty line stays empty */
      var all = flow(el).ends, off = 0;
      all.forEach(function (br, i) {
        var next = br.nextSibling; while (next && next.nodeType === 3 && !/\S/.test(next.data)) next = next.nextSibling;
        if (next && next.nodeName === 'BR') return;
        var sp = document.createTextNode(' '); sp.__end = 1; br.parentNode.replaceChild(sp, br);
      });
      var keeps = keepsLines(el);                                 // white-space: pre-line and the like: a line break in the text ends a line
      flow(el).nodes.forEach(function (n) {
        if (keeps) for (var i = n.data.indexOf('\n'); i >= 0; i = n.data.indexOf('\n', i + 1)) el.__grEnds.push(off + i + 1);
        off += n.data.length; if (n.__end) el.__grEnds.push(off);
      });
      return;
    }
    for (var k = el.firstChild; k; k = k.nextSibling) if (k.nodeType === 3 && !/\S/.test(k.data)) k.data = k.previousSibling && k.nextSibling ? ' ' : '';
    hand.forEach(function (n, i) {
      if (n.nodeName === 'BR') { n.parentNode.replaceChild(document.createTextNode(' '), n); return; }
      n.style.setProperty('display', 'inline', 'important'); n.style.setProperty('white-space', 'normal', 'important');
      if (i && !/\s$/.test(hand[i - 1].textContent) && !(n.previousSibling && n.previousSibling.nodeType === 3)) el.insertBefore(document.createTextNode(' '), n);
    });
  }
  // the same reading without touching the page: words, icons, and the offsets where a line is made to end
  function flowText(el) {
    var f = flow(el), ends = [], t = '', at = 0, marks = [];
    if (!f.ends.length) return { text: f.text, icons: f.icons, ends: [] };
    (function walk(p) {
      for (var n = p.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) t += n.data;
        else if (n.nodeType === 1 && n.nodeName === 'BR') {
          var x = n.nextSibling; while (x && x.nodeType === 3 && !/\S/.test(x.data)) x = x.nextSibling;
          if (!(x && x.nodeName === 'BR')) { t += ' '; ends.push(t.length); }
        } else if (n.nodeType === 1) {
          var k = extraKind(n);
          if (k === 'in') marks.push(t.length); else if (!k) walk(n);
        }
      }
    })(el);
    return { text: t, icons: f.icons.map(function (c, i) { return { at: marks[i], w: c.w }; }), ends: ends };
  }
  // its text, one space where a hand-set line ended
  function textOf(el) {
    var hand = handLines(el); if (!hand) return flowText(el).text;
    if (hand[0].nodeName !== 'BR') return hand.map(function (n) { return n.textContent.trim(); }).join(' ');
    var c = el.cloneNode(true); c.querySelectorAll('br').forEach(function (b) { b.parentNode.replaceChild(document.createTextNode(' '), b); }); return c.textContent;
  }
  /* an optional measure: S.width sets the paragraph's width (it may run past its column),
     capped by the screen so it still narrows on small screens */
  function setWidth(el, w, past) {
    if (el.__grMW === undefined) { el.__grMW = el.style.maxWidth; el.__grW = el.style.width; el.__grMin = el.style.minWidth; el.__grFl = el.style.flex; }
    /* min-width and flex can pin a paragraph to its column; a chosen width beats both */
    if (w > 0) { el.style.width = w + 'px'; el.style.maxWidth = past && innerWidth > 820 ? 'calc(100vw - 32px)' : 'min(100%, calc(100vw - 32px))'; el.style.minWidth = '0'; el.style.flex = 'none'; }
    else { el.style.width = el.__grW; el.style.maxWidth = el.__grMW; el.style.minWidth = el.__grMin; el.style.flex = el.__grFl; }
  }
  function restore(el) {
    if (el.__grMW !== undefined) setWidth(el, 0);
    if (AR._originals.has(el)) el.innerHTML = AR._originals.get(el);
  }

  // The panel restores temporarily for previews. A caller handing the paragraph back may replace its text or width.
  function release(el) {
    if (!AR._originals.has(el)) return;
    restore(el);
    AR.reset(el);
    set.delete(el.__grRef);
    delete el.__grRef;
    delete el.__goodrag;
    delete el.__grMW;
    delete el.__grW;
    delete el.__grMin;
    delete el.__grFl;
    delete el.__grHand;
    delete el.__grEnds;
    delete el.__grWarned;
  }

  /* ---- one column, one edge ----
     Paragraphs stacked in a column are read as one shape. Each could settle on its own edge, a few percent inside the
     measure, and the column would step in and out between them. So the ones already set share an edge: the one that
     costs all of them together the least. A paragraph that joins later can move the edge, and the others follow. */
  function column(el, f) {
    var box = el.getBoundingClientRect(), up = el.parentNode, over = up && up.parentNode, out = [];
    if (!over || !over.querySelectorAll) return out;
    set.forEach(function (ref) {
      var q = ref.deref ? ref.deref() : ref, G = q && q.__goodrag;
      if (!q || !q.isConnected) { set.delete(ref); return; }
      if (q === el || !G || q.__grOff || !G.plan.r.costs || !q.querySelector('.ar-br,.ar-fit')) return;
      var qu = q.parentNode, qo = qu && qu.parentNode;
      if (!(qu === up || qo === up || qu === over || (qo === over && over !== document.body)) || q.contains(el) || el.contains(q)) return;
      var b = q.getBoundingClientRect();
      if (Math.abs(G.plan.width - f.width) > 1 || Math.abs(b.left - box.left) > 1.5 || Math.abs(G.plan.em - parseFloat(f.size)) > 0.5) return;
      out.push(q);
    });
    return out;
  }
  function agree(costs, peers) {
    var best = -1, low = Infinity;
    for (var e = 0; e < costs.length; e++) {                      // an edge past a neighbour's own inset sums to NaN: never the lowest
      var c = peers.reduce(function (s, q) { return s + q.__goodrag.plan.r.costs[e]; }, costs[e]);
      if (c < low) { low = c; best = e; }
    }
    return best;                                                  // -1: no edge suits them all
  }
  var set = new Set();
  function remember(el) { if (el.__grRef) return; el.__grRef = typeof WeakRef === 'function' ? new WeakRef(el) : el; set.add(el.__grRef); }

  // rag el with settings S on the page. Returns stats (or null when there is nothing to rag).
  // pick: the edge its column has agreed on (only from here, when a neighbour moves it)
  function ragWith(el, S, pick) {
    if (holdsList(el)) return null;                               // its items would run together
    S = norm(S);
    setWidth(el, S.width, S.past);
    load(el);
    var put = lift(el), text = el.textContent;
    if (tokens(text, S, langOf(el)).pieces.length < 2) { el.innerHTML = original(el); return null; }
    var f = fontFor(el, S.width > 0 ? 0 : el.__grHand);
    if (f.width <= 0) { el.innerHTML = original(el); return null; }
    // a line break placed by hand suits the width it was placed at: in another column it would only leave a gap
    var track = S.track; if (JOINED.test(text)) S.track = 0;
    var held = S.breaks; if (S.at && Math.abs(f.width - S.at) > Math.max(2, S.at * 0.03)) S.breaks = [];
    AR.calibrate(el, f, text);
    f.ends = el.__grEnds; putBack(put, 'in'); f.icons = flow(el).icons; putBack(put); put = lift(el); f.runs = runsOf(el);
    var em = parseFloat(f.size), lim = [-S.track / 1000 * em, S.track / 1000 * em];
    var SLACK = [1, 3, 5, 7, 14, 24];                             // padded links and code chips take room the words don't show
    for (var attempt = 0; attempt < SLACK.length; attempt++) {
      f.pick = pick;
      var p = plan(el, S, f, text, SLACK[attempt]);
      if (!p) { el.innerHTML = original(el); return null; }
      var peers = pick === undefined && p.r.costs ? column(el, f) : [], edge = peers.length ? agree(p.r.costs, peers) : -1;
      if (edge >= 0 && edge !== p.r.edge) { f.pick = edge; p = plan(el, S, f, text, SLACK[attempt]) || p; }
      var br = p.r.breaks.concat(p.hardIdx).sort(function (x, y) { return x - y; });
      for (var b = br.length - 1; b >= 0; b--) {
        var e = br[b];
        if (p.tk.hy[e] || p.tk.gl[e]) hyphenAt(el, p.tk.after[e], !p.tk.hy[e]); else AR._breakAt(el, p.tk.after[e]);
      }
      var spans = null;
      if (S.track > 0 || S.wordSpacing) { spans = AR._applyFit(el, p.r.fit); putBack(put, 'in'); AR._correctLines(el, spans, p.r.fit, f, lim); }
      if (S.hand.length) applyHand(el, S.hand, em, spaceWidth(f));
      putBack(put, 'in');
      if (AR._lineCount(el) <= p.r.lines.length) {
        putBack(put);
        S.breaks = held; S.track = track; el.__goodrag = { S: S, plan: p, spans: spans }; remember(el);
        var done = stats(el, p, f, spans);
        if (edge >= 0) peers.forEach(function (q) { if (q.__goodrag.plan.r.edge !== edge) ragWith(q, q.__goodrag.S, edge); });
        return done;
      }
      load(el); put = lift(el);
    }
    el.innerHTML = original(el);
    if (!el.__grWarned) { el.__grWarned = true; console.warn('Good Rag: left this paragraph as it was, its lines wrapped differently than planned.', el); }
    return null;
  }

  // ---- hand tracking: ranges of the original text, [start, end, units], set by the designer ----
  function textNodes(el) { return flow(el).nodes; }
  // a DOM position inside el -> offset in the paragraph's own text (inserted hyphens and tooltips don't count)
  function offsetOf(el, node, off) {
    var r = document.createRange(), pos = 0; r.setStart(el, 0); r.setEnd(node, off);
    textNodes(el).some(function (n) {
      if (n === node) { pos += off; return true; }
      if (r.comparePoint(n, n.data.length) > 0) return true;
      pos += n.data.length;
    });
    return pos;
  }
  function posAt(el, off) {
    var ns = textNodes(el), pos = 0;
    for (var i = 0; i < ns.length; i++) { var L = ns[i].data.length; if (off <= pos + L) return [ns[i], off - pos]; pos += L; }
    var last = ns[ns.length - 1]; return last ? [last, last.data.length] : [el, 0];
  }
  function selectRange(el, s, e) {
    var a = posAt(el, s), b = posAt(el, e), r = document.createRange();
    r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]);
    var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }
  function spaceWidth(f) { var m = AR._measure(['a a', 'aa'], f).widths; return m[0] - m[1]; }
  function applyHand(el, hand, em, spW) {
    hand.forEach(function (h) {
      var ns = textNodes(el), pos = 0;
      for (var i = 0; i < ns.length; i++) {
        var n = ns[i], L = n.data.length, a = Math.max(h[0], pos), b = Math.min(h[1], pos + L);
        if (b > a) {
          var mid = n;
          if (a > pos) mid = n.splitText(a - pos);
          if (b < pos + L) mid.splitText(b - a);
          var cs = getComputedStyle(mid.parentNode), sp = document.createElement('span'); sp.className = 'ar-hand';
          if (h[3] === 'w') sp.style.wordSpacing = ((parseFloat(cs.wordSpacing) || 0) + h[2] / 100 * (spW || em * 0.25)).toFixed(3) + 'px';
          else sp.style.letterSpacing = ((parseFloat(cs.letterSpacing) || 0) + h[2] / 1000 * em).toFixed(3) + 'px';
          mid.parentNode.insertBefore(sp, mid); sp.appendChild(mid);
        }
        pos += L;
      }
    });
  }

  // what the page actually shows: every line's box, and its right edge vs the measure
  function lineBoxes(el) {
    var cs = getComputedStyle(el), box = el.getBoundingClientRect();
    var left = box.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
    var r = document.createRange(); r.selectNodeContents(el);
    var rects = r.getClientRects(), lines = [], hand = handLines(el), fl = el.firstElementChild ? flow(el) : null;
    if ((hand && hand[0].nodeName !== 'BR') || (fl && fl.extras.length)) {                    // a block per line is as wide as the column, a tooltip is not on any line: read the words instead
      rects = []; if (fl) fl.extras.forEach(function (x) { if (x.kind === 'in') rects.push(x.n.getBoundingClientRect()); });
      (fl ? fl.nodes : textNodes(el)).forEach(function (n) { if (!/\S/.test(n.data)) return; r.selectNodeContents(n); rects.push.apply(rects, [].slice.call(r.getClientRects())); });
    }
    rects = [].filter.call(rects, function (q) { return q.width >= 0.5; });
    var at = AR._groupLines(rects).at;
    for (var i = 0; i < rects.length; i++) {
      var q = rects[i]; if (at[i] < 0) continue;
      var hit = lines[at[i]];
      if (!hit) lines[at[i]] = (hit = { top: q.top, bottom: q.bottom, left: q.left, right: q.right });
      else { hit.right = Math.max(hit.right, q.right); hit.left = Math.min(hit.left, q.left); hit.bottom = Math.max(hit.bottom, q.bottom); }
    }
    lines = lines.filter(Boolean).sort(function (a, b) { return a.top - b.top; });
    var rtl = AR._ragsLeft(cs), right = box.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    lines.forEach(function (l) { l.width = rtl ? right - l.left : l.right - left; });
    return lines;
  }
  function measureLines(el) { return lineBoxes(el).map(function (l) { return l.width; }); }

  // per line: what was changed. Tracking is read back from the page after correction.
  function stats(el, p, f, spans) {
    var w = measureLines(el), W = f.width, body = w.slice(0, -1), lo = Infinity, hi = 0;
    for (var i = 0; i < body.length; i++) { lo = Math.min(lo, body[i] / W); hi = Math.max(hi, body[i] / W); }
    var em = parseFloat(f.size), lines = [], trMin = 0, trMax = 0, moved = 0;
    for (var L = 0; L < p.r.lines.length; L++) {
      var fit = p.r.fit[L] || { ls: 0, ws: 0 }, ls = fit.ls;
      var sp = spans && spans[L];
      if (sp && sp.length && sp[0].__base !== undefined) ls = sp[0].__ls - sp[0].__base;
      var tr = Math.round(ls / em * 1000), ws = Math.round(fit.ws / p.space * 100);
      if (tr === 0) tr = 0;
      if (ws === 0) ws = 0;
      trMin = Math.min(trMin, tr); trMax = Math.max(trMax, tr);
      var a = p.r.lines[L][0], b = p.r.lines[L][1], note = p.notes[L];
      if (note.kind !== 'natural') moved++;
      lines.push({ text: join(p.tk, a, b), tracking: tr, wordSpacing: ws, kind: note.kind, moved: note.words,
        hyphen: !!note.hyphen, width: w[L] !== undefined ? w[L] / W : null });
    }
    var last = w.length ? w[w.length - 1] / W : 0;
    return { lines: w.length, edgeMin: body.length ? lo : 1, edgeMax: body.length ? hi : 1, last: last,
      hyphens: el.querySelectorAll('.ar-hy').length, track: [trMin, trMax], moved: moved, perLine: lines, widths: w, measure: W };
  }

  // the paragraph as the browser sets it on its own (call while it shows the original)
  function before(el) {
    var f = fontFor(el, handWidth(el, handLines(el))), w = measureLines(el), W = f.width, body = w.slice(0, -1);
    var lo = body.length ? Math.min.apply(null, body) / W : 1, hi = body.length ? Math.max.apply(null, body) / W : 1;
    return { lines: w.length, edgeMin: lo, edgeMax: hi, last: w.length ? w[w.length - 1] / W : 0, widths: w, measure: W };
  }

  // least intervention: the lowest level whose result is already calm, otherwise meticulous
  function score(p) {
    if (!p) return Infinity;
    var fit = p.r.fit, W = p.width, s = 0, n = fit.length;
    for (var i = 0; i < n - 1; i++) { var short = 1 - fit[i].Leff / W; s += Math.pow(Math.max(0, short) * 100, 2); }
    if (n > 1 && fit[n - 1].L / W < 0.25) s += 400;
    return s / Math.max(1, n - 1);
  }
  function optimize(el, S) {
    S = norm(S);
    var html = el.innerHTML;
    load(el);
    var text = el.textContent, f = fontFor(el, S.width > 0 ? 0 : el.__grHand);
    AR.calibrate(el, f, text);
    el.innerHTML = html;
    for (var i = 0; i < LEVELS.length; i++) {
      var T = norm({ level: LEVELS[i], softBreaks: S.softBreaks, wordSpacing: S.wordSpacing, hyph: S.hyph, hand: S.hand });
      if (score(plan(el, T, f, text, 1)) < 9 || i === LEVELS.length - 1) return T;
    }
    return S;
  }

  // how uneven a paragraph would look at width w: short lines, plus tracking that jumps line to line
  function unevenness(el, S, f, text, w) {
    var g = {}; for (var k in f) g[k] = f[k];
    g.width = w;
    var p = plan(el, S, g, text, 1);
    if (!p || p.r.fit.length < 3) return null;
    return rough(p.r, p.tk.whole, w, p.em);
  }
  // the best-ragging width within 5% of w (only when it is clearly better)
  function settle(el, S, w, max) {
    var html = el.innerHTML;
    load(el);
    var text = el.textContent, f = fontFor(el, S.width > 0 ? 0 : el.__grHand);
    AR.calibrate(el, f, text);
    el.innerHTML = html;
    return settleAt(el, norm(S), f, text, w, max);
  }
  function settleAt(el, S, f, text, w, max) {
    var now = unevenness(el, S, f, text, w), best = now, bw = w, reach = Math.round(w * 0.05);
    if (now === null) return w;
    for (var d = 1; d <= reach; d++) for (var s = -1; s <= 1; s += 2) {
      var x = w + d * s; if (x > max || x < 80) continue;
      var q = unevenness(el, S, f, text, x); if (q === null) continue;
      q += d / reach * 2;                       // a nearer width wins a near tie
      if (q < best) { best = q; bw = x; }
    }
    return best < now * 0.8 ? bw : w;
  }

  // exports
  function exportHTML(el) {
    var c = el.cloneNode(true);
    c.querySelectorAll('.ar-fit, .ar-hand').forEach(function (s) { s.removeAttribute('class'); });
    return c.innerHTML.replace(/ class="ar-br"/g, '').replace(/<span class="ar-hy">-<\/span>/g, '-');
  }
  function exportCSS(S) { return '/* Good Rag settings */\n' + JSON.stringify(norm(S), null, 2); }

  // the allowance is lopsided: lines may tighten by all of it but open up by only a share
  function openShare(level, k) { var L = RAG.levels[level] || RAG.levels.natural; return (k === 'space' ? L.words[1] / -L.words[0] : 1) * L.loosen; }

  return { ragsLeft: function (el) { return AR._ragsLeft(getComputedStyle(el)); }, isList: isList, holdsList: holdsList, wordCount: wordCount, lastWord: function (s, el) { var p = tokens(s, {}, langOf(el)).pieces; return p[p.length - 1] || ''; }, openShare: openShare, defaults: DEFAULTS, levels: LEVELS, defaultsFor: defaultsFor, levelTrack: levelTrack, levelSpace: levelSpace,
    ragWith: ragWith, restore: restore, release: release, offsetOf: offsetOf, selectRange: selectRange, plan: plan, optimize: optimize, settle: settle, settleAt: settleAt, before: before, lineBoxes: lineBoxes,
    measureLines: measureLines, exportHTML: exportHTML, exportCSS: exportCSS, norm: norm, original: original, handLines: handLines, handWidth: handWidth, fontFor: fontFor, textOf: textOf, flowText: flowText, flow: flow };
})();
