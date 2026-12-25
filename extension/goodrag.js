/* Good Rag | Auto Rag engine + panel | built 2026-12-28 | jeanxcrj */
(function(){if(typeof window==='undefined'||window.GoodRag)return;
// Auto Rag core: whole-paragraph line breaking for ragged (non-justified) text.
// Plain ES3 so it runs in InDesign ExtendScript and in node for tests.
// ASCII only: ExtendScript reads files as MacRoman.

var RAG = {};

// ---- tunables -------------------------------------------------------------
RAG.opts = {
  safety: 0.4,          // pt kept free at the end of every line
  shortPower: 3,        // how steeply short lines are punished
  shortScale: 0.4,      // cost = (pct short)^power * scale ; 10% short = 400
  stairPenalty: 250,    // 3 lines stepping the same way (wedge / staircase)
  stairStep: 0.03,      // a "step" is a change of more than 3% of the measure
  lastMin: 0.25,        // last line shorter than 25% of the measure is a runt
  runtPenalty: 1500,
  lonelyWordPenalty: 2000000, // last line holds a single word (a widow): effectively never
  bondStrong: 200000,   // never split: "a | party", "Mr. | Smith", "12 | pt"
  bondPrep: 20000,      // "from | the", "of | records"
  bondMedium: 900,      // avoid: "of | the", "and | then", "I | am"
  bondName: 1500,       // two Capitalised words mid-sentence
  goodBreakSentence: -150, // breaking after . ! ? is good
  goodBreakClause: -60,    // breaking after , ; :
  ragBand: 0,              // % short of the edge that costs nothing (a visible, natural rag)
  trackAbs: [-20, 20],     // InDesign letter tracking (1/1000 em) always stays inside this range
  trackSlack: 4,           // ...give or take this much when the measured correction needs it
  hyphenPenalty: 30000,    // breaking a word at a hyphenation point (adj.hy): only to close a real hole
  hyphenLadder: 1000000,   // two hyphenated lines in a row: never
  spacingContrast: 0       // per % of the measure the spacing change swings between neighbouring lines (0 = off)
};

// words after which a break splits a phrase
RAG.strongAfter = ' a an the my your his her its our their this these those every each no mr mrs ms dr st mt vs p pp no. fig ';
RAG.prepAfter = ' of to in on at by for with from into onto upon about over under than via per like ';
RAG.mediumAfter = ' and or but nor as if so i we you he she it they is am are was were be been not very more most such ';

RAG.clean = function (w) {
  // lower-case, strip surrounding quotes and brackets
  var s = w.toLowerCase();
  s = s.replace(/^[\(\[\"\'\u2018\u201C]+/, '');
  s = s.replace(/[\)\]\"\'\u2019\u201D]+$/, '');
  return s;
};

RAG.isNumber = function (w) { return /^[\(\$\u00A3\u20AC]?[0-9][0-9.,:\/%]*$/.test(w); };
RAG.isCap = function (w) { return /^[\"\'\u2018\u201C\(]?[A-Z]/.test(w); };
RAG.endsSentence = function (w) { return /[.!?][\"\'\u2019\u201D\)]?$/.test(w); };
RAG.endsClause = function (w) { return /[,;:][\"\'\u2019\u201D\)]?$/.test(w); };
RAG.isDash = function (w) { return /^[\u2013\u2014\-]/.test(w); };

// penalty for breaking the line after token i (between words[i] and words[i+1])
RAG.breakPenalty = function (words, i) {
  var o = RAG.opts, w = words[i], nx = words[i + 1];
  if (nx === undefined) return 0;
  var c = RAG.clean(w);
  var hasPunct = /[,;:.!?]$/.test(c);
  if (RAG.isDash(nx)) return o.bondStrong;                  // never start a line with a dash
  if (!hasPunct && RAG.strongAfter.indexOf(' ' + c + ' ') >= 0) return o.bondStrong;
  if (/^(mr|mrs|ms|dr|st|mt|no|p|pp|fig)\.$/.test(c)) return o.bondStrong;
  if (RAG.isNumber(w) && !hasPunct) return o.bondStrong;     // "12 pt", "1839 painting"
  if (w.length === 1 && /[A-Za-z&]/.test(w)) return o.bondStrong; // any lone letter / ampersand
  if (!hasPunct && RAG.prepAfter.indexOf(' ' + c + ' ') >= 0) return o.bondPrep;
  if (!hasPunct && RAG.mediumAfter.indexOf(' ' + c + ' ') >= 0) return o.bondMedium;
  if (RAG.endsSentence(w)) return o.goodBreakSentence;
  if (RAG.endsClause(w)) return o.goodBreakClause;
  if (i > 0 && RAG.isCap(w) && RAG.isCap(nx) && !RAG.endsSentence(words[i - 1])) return o.bondName;
  return 0;
};

// words:   array of strings
// widths:  width of each word (pt)
// spaces:  width of the space after each word (pt)
// hard:    hard[i] true = user forced line break after word i (must break)
// nobreak: nobreak[i] true = the space after word i is No Break (never break)
// measure: available line width (pt); firstIndent: extra indent on line 1
// adj (optional): per-line fitting, so every line can be nudged toward the edge
//   { intensity: 0..1, em: font size, chars: [chars per word],
//     words: true/false (word spacing), letters: true/false (tracking) }
// returns { breaks: [word index after which to break], lines: [[start,end)...], cost,
//           fit: [{ L, Leff, ws, ls }] per line: ws = extra px per space, ls = extra px per char }
RAG.fit = {
  // word gaps barely move at any intensity: uneven gaps are what make rivers
  wordMin: -0.1, wordMax: 0.06,     // fraction of a normal space
  // tracking spreads evenly over every letter, so it carries the fitting
  trackMin: -0.02, trackMax: 0.008,  // em per character at intensity 0.7
  perfectTrackMin: -0.022,           // at intensity 1
  perfectTrackMax: 0.018,
  target: 0.995,                    // widest rectangle tried: 99.5% of the measure
  tightenCost: 1,                   // cost per % a line is tightened (reads calm)
  loosenCost: 12,                   // loosening shows: much dearer, so it tightens first
  narrowCost: 4000,                 // per line, per % the rectangle sits inside the column: fill the column
  minRect: 0.93,                    // never make the rectangle narrower than 93% of the box (keep the column)
  missCost: 6000,                   // at intensity 1: per % a line still falls short of the edge (a hole in the rectangle)
  prepYield: 0.9,                   // at intensity 1: "for | a" bonds cost 90% less, so the rectangle beats them (articles never yield)
  // strong: the near-rectangle look (word gaps -25%..+60%, tracking -0.035..+0.02em), used whatever the intensity
  strong: false,
  strongCaps: { wMin: -0.25, wMax: 0.6, tMin: -0.035, tMax: 0.02 },
  // book: a natural rag kept close to the edge (use with opts.ragBand ~3): never stretched all the way, so it never reads justified
  book: false,
  bookCaps: { wMin: -0.1, wMax: 0.08, tMin: -0.025, tMax: 0.015 }
};
// spacing budget at intensity I: 0..0.7 scales up to the subtle limits,
// 0.7..1 lets tracking go a little further (never word gaps: no justified look, no rivers)
RAG.caps = function (I) {
  if (RAG.capsOverride) return RAG.capsOverride;
  if (RAG.fit.book) return RAG.fit.bookCaps;
  if (RAG.fit.strong) return RAG.fit.strongCaps;
  var F = RAG.fit, base = Math.min(I, 0.7) / 0.7, extra = Math.max(0, I - 0.7) / 0.3;
  return {
    wMin: F.wordMin * base, wMax: F.wordMax * base,
    tMin: F.trackMin * base + (F.perfectTrackMin - F.trackMin) * extra,
    tMax: F.trackMax * base + (F.perfectTrackMax - F.trackMax) * extra
  };
};
RAG.solve = function (words, widths, spaces, hard, nobreak, measure, firstIndent, adj) {
  var o = RAG.opts, F = RAG.fit, n = words.length, i, j, k;
  var I = adj && adj.intensity > 0 ? adj.intensity : 0;
  var pc = [0];
  for (i = 0; i < n; i++) pc.push(pc[i] + (adj && adj.chars ? adj.chars[i] : words[i].length));
  if (n === 0) return { breaks: [], lines: [], cost: 0 };
  // prefix sums: len(a,b) = words a..b-1 with spaces between
  var pw = [0], ps = [0], hy = (adj && adj.hy) || [], hyW = (adj && adj.hyW) || 0, pg = [0];
  for (i = 0; i < n; i++) { pw.push(pw[i] + widths[i]); ps.push(ps[i] + spaces[i]); pg.push(pg[i] + (hy[i] ? 0 : 1)); }
  // hy[i]: the joint after token i is inside a word (no space); ending a line there adds a hyphen
  function len(a, b) { return pw[b] - pw[a] + (ps[b - 1] - ps[a]) + (b < n && hy[b - 1] ? hyW : 0); }
  function gapsIn(a, b) { return b - a > 1 ? pg[b - 1] - pg[a] : 0; }  // real word spaces on the line
  var pen = [];
  for (i = 0; i < n; i++) pen.push(hy[i] ? o.hyphenPenalty : RAG.breakPenalty(words, i));
  // nextHard[a] = first index h >= a with hard[h]
  var nextHard = [];
  nextHard[n] = n;
  for (i = n - 1; i >= 0; i--) nextHard[i] = hard[i] ? i : nextHard[i + 1];

  function lineW(a) { return a === 0 ? measure - (firstIndent || 0) : measure; }
  // how far a line may shrink / stretch, and where it lands
  function range(a, b) {
    if (!I) return [0, 0];
    var sp = ps[b - 1] - ps[a], ch = pc[b] - pc[a] + gapsIn(a, b), em = adj.em || 0;
    var useW = adj.words !== false, useL = adj.letters !== false;
    var C = RAG.caps(I);
    var shrink = (useW ? sp * -C.wMin : 0) + (useL ? ch * em * -C.tMin : 0);
    var grow = (useW ? sp * C.wMax : 0) + (useL ? ch * em * C.tMax : 0);
    return [shrink, grow];
  }
  // the rectangle every line is pulled toward (long lines tighten, short ones loosen)
  var rect = (adj && adj.target) ? adj.target : F.target;
  // a line lands at the rectangle edge if it can: long lines tighten down to it,
  // short lines loosen a little toward it. Nothing may cross the edge.
  function edgeOf(a) { var W = lineW(a); return I ? Math.min(W - o.safety, W * rect) : W - o.safety; }
  function landed(a, b, isLast) {
    var L = len(a, b), r = range(a, b), T = edgeOf(a);
    if (L > T) return Math.max(L - r[0], T);
    if (isLast) return L;
    // inside the free band a line keeps its natural spacing; below it, loosen only up to the band
    var Tb = T - (RAG.opts.ragBand || 0) / 100 * lineW(a);
    return L >= Tb ? L : Math.min(Tb, L + r[1]);
  }
  function lineCost(a, b) {
    // line holds words a..b-1, b == n or b-1 is a hard break => last-line rules
    var W = lineW(a), L = len(a, b), T = edgeOf(a);
    var isLast = (b === n) || hard[b - 1];
    var Le = landed(a, b, isLast);
    if (Le > T + 0.01 && b - a > 1) return null;              // crosses the edge even when tightened
    var c = 0;
    if (isLast) {
      // a one-word last line; in rectangle mode it must still lose to a short line
      if (b === n && n > 3 && gapsIn(a, b) === 0) c += o.lonelyWordPenalty * (I > 0.7 ? 1 + 5 * (I - 0.7) / 0.3 : 1);
      if (b === n && n > 6 && L < o.lastMin * W) c += o.runtPenalty * (1 - L / (o.lastMin * W));
    } else {
      var pct = Math.max(0, (T - Le) / W * 100 - (o.ragBand || 0)); // the rag: how far short of the edge, past the free band
      c += Math.pow(pct, o.shortPower) * o.shortScale;
      var bp = pen[b - 1];
      if (I > 0.7 && bp === o.bondPrep) bp *= 1 - F.prepYield * (I - 0.7) / 0.3;
      c += nobreak[b - 1] ? 1e9 : bp;
      if (I) c += Math.pow((1 - rect) * 100, 2) * F.narrowCost;
      // above 70% the rectangle must be whole: a line that cannot reach the edge is a hole
      if (I > 0.7 && pct > 0.05) c += pct * F.missCost * (I - 0.7) / 0.3;
    }
    var moved = (Le - L) / W * 100;
    c += moved < 0 ? -moved * F.tightenCost : moved * F.loosenCost;
    return c;
  }

  // DP over states (a,b): the line most recently set is words a..b-1
  // best[b][a] = { cost, prev: a' (start of the line before), L }
  var best = [];
  for (i = 0; i <= n; i++) best.push({});
  // first lines
  var lim = nextHard[0];
  for (b = 1; b <= n; b++) {
    if (b - 1 > lim) break;
    var c0 = lineCost(0, b);
    if (c0 === null) { if (b > 1) break; else continue; }
    var L0 = landed(0, b, b === n || hard[b - 1]);
    best[b][0] = { cost: c0, prev: -1, L: L0, m: (L0 - len(0, b)) / measure * 100 };
  }
  var b, a, key;
  for (b = 1; b < n; b++) {
    for (key in best[b]) {
      a = +key;
      var st = best[b][a];
      var lim2 = nextHard[b];
      for (k = b + 1; k <= n; k++) {
        if (k - 1 > lim2) break;
        var lc = lineCost(b, k);
        if (lc === null) { if (k > b + 1) break; else continue; }
        var Lk = landed(b, k, k === n || hard[k - 1]), total = st.cost + lc;
        // staircase / wedge: three non-final lines stepping the same direction
        var isLastK = (k === n) || hard[k - 1];
        if (st.prev >= 0 && !isLastK && !hard[b - 1]) {
          var Lp = best[a][st.prev].L, W = measure;
          var d1 = (st.L - Lp) / W, d2 = (Lk - st.L) / W;
          if ((d1 > o.stairStep && d2 > o.stairStep) || (d1 < -o.stairStep && d2 < -o.stairStep)) total += o.stairPenalty;
        }
        if (hy[b - 1] && hy[k - 1] && k < n) total += o.hyphenLadder;
        var mk = (Lk - len(b, k)) / measure * 100;
        if (o.spacingContrast && !isLastK && st.m * mk < 0) total += Math.abs(mk - st.m) * o.spacingContrast;
        var cur = best[k][b];
        if (!cur || total < cur.cost) best[k][b] = { cost: total, prev: a, L: Lk, m: mk };
      }
    }
  }
  // pick the best final state
  var bestA = -1, bestC = Infinity;
  for (key in best[n]) { if (best[n][key].cost < bestC) { bestC = best[n][key].cost; bestA = +key; } }
  if (bestA < 0) return null;
  var lines = [], end = n, start = bestA;
  while (start >= 0) {
    lines.unshift([start, end]);
    var p = best[end][start].prev;
    end = start; start = p;
  }
  var breaks = [];
  for (i = 0; i < lines.length - 1; i++) {
    var e = lines[i][1] - 1;
    if (!hard[e]) breaks.push(e);
  }
  // per-line spacing that realises each landed length: word spacing first, then tracking
  var fit = [];
  for (i = 0; i < lines.length; i++) {
    var la = lines[i][0], lb = lines[i][1], isL = (lb === n) || hard[lb - 1];
    var Ln = len(la, lb), Le2 = landed(la, lb, isL), d = Le2 - Ln, ws = 0, ls = 0;
    if (I && Math.abs(d) > 0.01) {
      // split the change between word gaps and letters in proportion to what each can give
      var gaps = gapsIn(la, lb), sp2 = ps[lb - 1] - ps[la], ch2 = pc[lb] - pc[la] + gaps, C2 = RAG.caps(I);
      var wCap = adj.words !== false && gaps > 0 ? sp2 * (d > 0 ? C2.wMax : -C2.wMin) : 0;
      var lCap = adj.letters !== false && ch2 > 0 ? ch2 * (adj.em || 0) * (d > 0 ? C2.tMax : -C2.tMin) : 0;
      var share = (wCap + lCap) > 0 ? wCap / (wCap + lCap) : 0;
      var dw = d * share;
      ws = gaps > 0 ? dw / gaps : 0;
      ls = ch2 > 0 && lCap > 0 ? (d - dw) / ch2 : 0;
    }
    fit.push({ L: Ln, Leff: Ln + ws * gapsIn(la, lb) + ls * (pc[lb] - pc[la] + gapsIn(la, lb)), ws: ws, ls: ls, hy: lb < n && !!hy[lb - 1] });
  }
  return { breaks: breaks, lines: lines, cost: bestC, fit: fit };
};

// try rectangle widths from minRect to target and keep the cheapest paragraph
RAG.solveFit = function (words, widths, spaces, hard, nobreak, measure, firstIndent, adj) {
  if (!adj || !(adj.intensity > 0)) return RAG.solve(words, widths, spaces, hard, nobreak, measure, firstIndent, adj);
  var best = null, F = RAG.fit;
  for (var t = F.target; t >= F.minRect - 1e-9; t -= 0.01) {
    var a2 = {}; for (var k in adj) a2[k] = adj[k];
    a2.target = t;
    var r = RAG.solve(words, widths, spaces, hard, nobreak, measure, firstIndent, a2);
    if (r && (!best || r.cost < best.cost)) { best = r; best.rect = t; }
  }
  return best;
};

// ---- word swaps: same meaning, different length ----------------------------
RAG.swapPairs = [
  ['do not', "don't"], ['does not', "doesn't"], ['did not', "didn't"], ['is not', "isn't"],
  ['are not', "aren't"], ['was not', "wasn't"], ['were not', "weren't"], ['cannot', "can't"],
  ['will not', "won't"], ['would not', "wouldn't"], ['could not', "couldn't"], ['should not', "shouldn't"],
  ['has not', "hasn't"], ['have not', "haven't"], ['it is', "it's"], ['that is', "that's"],
  ['there is', "there's"], ['we are', "we're"], ['they are', "they're"], ['you are', "you're"],
  ['I am', "I'm"], ['I will', "I'll"], ['we will', "we'll"], ['let us', "let's"],
  ['toward', 'towards'], ['among', 'amongst'], ['per cent', 'percent'], ['and so on', 'etc.']
];
RAG.swapCost = 400; // a change must buy at least this much rag improvement

// all single swaps available in a word list: [{at, len, repl: [words], from, to}]
RAG.swapOptions = function (words) {
  var out = [], i, p, dir;
  function norm(w) { return w.toLowerCase().replace(/[\u2018\u2019]/g, "'"); }
  for (i = 0; i < words.length; i++) {
    for (p = 0; p < RAG.swapPairs.length; p++) {
      for (dir = 0; dir < 2; dir++) {
        var from = RAG.swapPairs[p][dir].split(' '), to = RAG.swapPairs[p][1 - dir];
        if (i + from.length > words.length) continue;
        var ok = true, tail = '';
        for (var k = 0; k < from.length && ok; k++) {
          var w = words[i + k], last = k === from.length - 1;
          var m = last ? /^(.*?)([,.;:!?\u2019\u201D\"\)]*)$/.exec(w) : null;
          var core = last ? m[1] : w;
          if (norm(core) !== norm(from[k])) ok = false;
          if (last) tail = m[2];
        }
        if (!ok) continue;
        var repl = to.split(' ');
        if (/^[A-Z]/.test(words[i]) && !/^I\b/.test(to)) repl[0] = repl[0].charAt(0).toUpperCase() + repl[0].substring(1);
        if (/\u2019/.test(words.slice(i, i + from.length).join(' ')) || /\u2019/.test(words.join(' '))) {
          for (var r2 = 0; r2 < repl.length; r2++) repl[r2] = repl[r2].replace(/'/g, '\u2019');
        }
        repl[repl.length - 1] += tail;
        out.push({ at: i, len: from.length, repl: repl, from: words.slice(i, i + from.length).join(' '), to: repl.join(' ') });
      }
    }
  }
  return out;
};

// greedy: apply the swap that lowers the cost most, up to maxSwaps.
// score(words) must return a cost (lower is better) or null.
RAG.improveWords = function (words, score, maxSwaps, skip) {
  var cur = words.slice(0), base = score(cur), changes = [];
  if (base === null) return { words: cur, changes: changes };
  for (var round = 0; round < (maxSwaps || 3); round++) {
    var opts = RAG.swapOptions(cur), best = null, bestC = base - RAG.swapCost;
    for (var i = 0; i < opts.length; i++) {
      if (skip && skip[opts[i].from + '>' + opts[i].to]) continue;
      var w = cur.slice(0, opts[i].at).concat(opts[i].repl, cur.slice(opts[i].at + opts[i].len));
      var c = score(w);
      if (c !== null && c < bestC) { bestC = c; best = { o: opts[i], w: w }; }
    }
    if (!best) break;
    changes.push({ from: best.o.from, to: best.o.to, gain: Math.round(base - bestC) });
    cur = best.w; base = bestC;
  }
  return { words: cur, changes: changes };
};

// ---- levels of refinement ---------------------------------------------------
// Shared by the InDesign script, the browser (good rag) and the agent skill.
// Starting points, not rules. Each one changes the optimisation itself:
//   track:  how far tracking may move from the text's own, +- (InDesign units, 1/1000 em)
//   words:  word space budget when word spacing is allowed (fraction of a normal space)
//   band:   % short of the edge a line may sit at no cost (how much natural rag is kept)
//   shortScale: how hard a short line is punished; intensity: > 0.7 asks for a whole rectangle
//   loosen: share of the allowance a short line may open up by (designers mostly tighten to pull a word up)
//   loosenCost: what opening a line up costs; contrast: cost of neighbouring lines swinging tight / loose
// Least intervention: lines inside the band keep their natural spacing, tightening is cheap
// and loosening is dear (RAG.fit.tightenCost / loosenCost), and nothing goes past the allowance.
RAG.levels = {
  natural:    { track: 5,  words: [-0.03, 0.02], band: 6, shortScale: 0.15, intensity: 0.5, loosen: 0,   loosenCost: 12, contrast: 0 },
  refined:    { track: 10, words: [-0.06, 0.04], band: 3, shortScale: 0.4,  intensity: 0.7, loosen: 0.3, loosenCost: 40, contrast: 150 },
  meticulous: { track: 20, words: [-0.1, 0.06],  band: 1, shortScale: 0.6,  intensity: 1,   loosen: 0.6, loosenCost: 12, contrast: 150 }
};
// set the core up for a level. o: { track: +-units, wordSpacing: true/false }.
// returns the adj fields for RAG.solve / solveFit plus restore(), which puts the core back.
RAG.useLevel = function (name, o) {
  var L = RAG.levels[name] || RAG.levels.refined, k, saved = {};
  o = o || {};
  var track = o.track !== undefined && o.track !== null ? Math.max(0, +o.track) : L.track;
  var words = o.wordSpacing !== false;
  var space = o.space !== undefined && o.space !== null ? Math.max(0, +o.space) / 100 : -L.words[0];
  if (!(space > 0)) words = false;
  for (k in RAG.opts) saved[k] = RAG.opts[k];
  var savedCaps = RAG.capsOverride, savedLoosen = RAG.fit.loosenCost;
  RAG.fit.loosenCost = L.loosenCost;
  RAG.opts.spacingContrast = L.contrast;
  RAG.opts.ragBand = L.band;
  RAG.opts.lastMin = 0.3;           // a final line under 30% of the measure reads as a runt
  RAG.opts.runtPenalty = 5000;
  RAG.opts.shortScale = L.shortScale;
  RAG.opts.trackAbs = [-track, Math.round(track * L.loosen)];
  RAG.opts.trackSlack = 0;
  RAG.capsOverride = { wMin: words ? -space : 0, wMax: words ? space * (L.words[1] / -L.words[0]) * L.loosen : 0, tMin: -track / 1000, tMax: track / 1000 * L.loosen };
  return {
    level: L, track: track,
    intensity: (track > 0 || words) ? L.intensity : 0,
    words: words, letters: track > 0,
    restore: function () { for (var k2 in saved) RAG.opts[k2] = saved[k2]; RAG.capsOverride = savedCaps; RAG.fit.loosenCost = savedLoosen; }
  };
};

if (typeof module !== 'undefined') module.exports = RAG;

/* Auto Rag runtime for websites.
   <p data-autorag>...</p>  or  <p data-autorag="tight|balanced|phrases">
   Measures words in the element's real font, picks whole-paragraph breaks
   (tight right edge, phrases kept together) and ends lines with <span class="ar-br">, which adds no text.
   Re-runs on resize and when fonts load. Inline markup (links, em) is kept. */
function createAutoRag(auto) {
  var PRESETS = {
    balanced: { bond: 1, tight: 1 },
    phrases: { bond: 1.5, tight: 0.5 },
    tight: { bond: 0.6, tight: 1.5 }
  };
  var BASE = {};
  for (var k in RAG.opts) BASE[k] = RAG.opts[k];

  function setPreset(name) {
    var p = PRESETS[name] || PRESETS.balanced;
    RAG.opts.bondStrong = BASE.bondStrong * p.bond;
    RAG.opts.bondPrep = BASE.bondPrep * p.bond;
    RAG.opts.bondMedium = BASE.bondMedium * p.bond;
    RAG.opts.bondName = BASE.bondName * p.bond;
    RAG.opts.shortScale = BASE.shortScale * p.tight;
  }

  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d');
  var originals = new WeakMap();

  function fontOf(el) {
    var cs = getComputedStyle(el);
    return {
      font: cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily,
      size: cs.fontSize,
      letter: cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing,
      word: cs.wordSpacing === 'normal' || cs.wordSpacing === '0px' ? 0 : parseFloat(cs.wordSpacing),
      width: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      k: 1,
      indent: parseFloat(cs.textIndent) || 0
    };
  }

  // canvas and the page do not always agree (variable fonts, optical size, hinting):
  // set the whole text on one line in the real element and scale canvas widths to match
  function calibrate(el, f, text) {
    var words = text.replace(/\s+/g, ' ').trim();
    if (!words) return 1;
    var probe = document.createElement('span');
    probe.style.cssText = 'white-space:nowrap;position:absolute;visibility:hidden;left:0;top:0;';
    probe.textContent = words;
    el.appendChild(probe);
    var dom = probe.getBoundingClientRect().width;
    el.removeChild(probe);
    f.k = 1;
    var me = measureWords(words.split(' '), f), model = 0;
    for (var i = 0; i < me.widths.length; i++) model += me.widths[i] + (i < me.widths.length - 1 ? me.space : 0);
    f.k = model > 0 && dom > 0 ? dom / model : 1;
    return f.k;
  }

  // text set against the right edge (Arabic, Hebrew, right-aligned captions) has its rag on the left
  function ragsLeft(cs) { var a = cs.textAlign; return /right$/.test(a) || (cs.direction === 'rtl' ? /^(start|justify|-webkit-auto)$/.test(a) : a === 'end'); }

  // letters as tracking counts them: a Thai vowel or an accent sits on its letter and takes no space of its own
  function letters(s) { return Array.from(s.replace(/[\p{M}\p{Cf}]/gu, '')).length; }

  function measureWords(words, f) {
    ctx.font = f.font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = f.letter;
    var ls = ('letterSpacing' in ctx) ? 0 : parseFloat(f.letter) || 0;
    var k = f.k || 1;
    var widths = [], space = (ctx.measureText(' ').width + f.word + ls) * k;
    for (var i = 0; i < words.length; i++) widths.push((ctx.measureText(words[i]).width + ls * letters(words[i])) * k);
    return { widths: widths, space: space };
  }

  // plain text -> words, remembering the text offset of each word's following space
  function tokenize(text) {
    var words = [], after = [], re = /\S+/g, m;
    while ((m = re.exec(text))) { words.push(m[0]); after.push(m.index + m[0].length); }
    return { words: words, after: after };
  }

  /* A line end is generated content, so copying and textContent read the words as written, the space included.
     A page may also carry its own rag breaks (.rag-br), which would double the lines. */
  var GUARD = '.ar-br,.ar-hy{display:inline!important;white-space:normal!important}.ar-br{margin:0!important;border:0!important;padding:0!important}' +
    '.ar-br::after{content:"\\A"!important;white-space:pre!important}.ar-hy::after{content:"-"!important}' +
    ':is(p,li,blockquote,figcaption,dd,dt,h1,h2,h3,h4,h5,h6):has(.ar-br, .ar-fit) .rag-br{display:none!important}';
  function guardStyle(el) {
    var doc = el.ownerDocument, root = el.getRootNode(), own = root.nodeType === 11 ? root : doc, to = own === doc ? doc.head || doc.documentElement : root;
    if (to.querySelector('#ar-ends')) return;
    var st = doc.createElement('style'); st.id = 'ar-ends'; st.textContent = GUARD;
    to.appendChild(st);
    if (st.sheet) return;
    var sheet = new doc.defaultView.CSSStyleSheet();     // a content security policy refused the <style>
    sheet.replaceSync(GUARD);
    own.adoptedStyleSheets = own.adoptedStyleSheets.concat(sheet);
  }

  function lineEnd(el) {
    guardStyle(el);
    var br = document.createElement('span'); br.className = 'ar-br';
    return br;
  }

  // end the line at the whitespace character at text offset `off`, which stays in the text
  function breakAt(el, off) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, pos = 0;
    while ((n = walker.nextNode())) {
      var len = n.data.length;
      if (off < pos + len) {
        var space = n.splitText(off - pos), br = lineEnd(el);
        space.splitText(1);
        if (!/[ \t\n\r\f]/.test(space.data)) space.data = ' ';     // a no-break space would not collapse at the line's end
        n.parentNode.insertBefore(br, space);
        br.appendChild(space);
        return;
      }
      pos += len;
    }
  }

  /* which visual line each rect sits on. A rect is as tall as its font's ascent + descent, so an italic
     from another face, code or a footnote mark has a different top on the same line: go by overlap, not by top.
     Rects far taller than the text (a drop cap, a box around several lines) never define a line. */
  function groupLines(rects) {
    var hs = [], lines = [], at = [], i, j;
    for (i = 0; i < rects.length; i++) if (rects[i].width > 0 && rects[i].height > 0) hs.push(rects[i].height);
    hs.sort(function (a, b) { return a - b; });
    var tall = hs.length ? hs[hs.length >> 1] * 1.9 : 0;
    for (i = 0; i < rects.length; i++) {
      var q = rects[i], hit = -1; at.push(-1);
      if (!(q.width > 0 && q.height > 0) || q.height > tall) continue;
      for (j = lines.length - 1; j >= 0 && hit < 0; j--) {
        var l = lines[j], over = Math.min(l.bottom, q.bottom) - Math.max(l.top, q.top);
        if (over >= Math.min(l.bottom - l.top, q.height) * 0.5) hit = j;
      }
      if (hit < 0) { hit = lines.length; lines.push({ top: q.top, bottom: q.bottom }); }
      else if (q.height > lines[hit].bottom - lines[hit].top) lines[hit] = { top: q.top, bottom: q.bottom };
      at[i] = hit;
    }
    for (i = 0; i < rects.length; i++) if (rects[i].height > tall && rects[i].width > 0) {
      var best = Infinity;
      for (j = 0; j < lines.length; j++) { var d = Math.abs(lines[j].top - rects[i].top); if (d < best) { best = d; at[i] = j; } }
    }
    return { count: lines.length, at: at };
  }

  // words and icons only: the box of an element around several lines is not a line
  function lineCount(el) {
    var r = document.createRange(), rects = [], n;
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) { if (!/\S/.test(n.data)) continue; r.selectNodeContents(n); rects.push.apply(rects, [].slice.call(r.getClientRects())); }
      else if (!n.firstChild) rects.push.apply(rects, [].slice.call(n.getClientRects()));
    }
    return groupLines(rects).count;
  }

  // fit: { intensity 0..1, words: bool, letters: bool }
  function solveWords(words, f, preset, shrink, fit) {
    setPreset(preset);
    var me = measureWords(words, f);
    var n = words.length, spaces = [], hard = [], nb = [], chars = [];
    for (var i = 0; i < n; i++) { spaces.push(i < n - 1 ? me.space : 0); hard.push(false); nb.push(false); chars.push(words[i].length); }
    var adj = fit && fit.intensity > 0 ? { intensity: fit.intensity, em: parseFloat(f.size), chars: chars, words: fit.words !== false, letters: fit.letters !== false } : null;
    return RAG.solveFit(words, me.widths, spaces, hard, nb, f.width - (shrink || 0), f.indent, adj);
  }
  function solveText(text, f, preset, shrink, fit) {
    var tk = tokenize(text);
    return { tk: tk, r: solveWords(tk.words, f, preset, shrink, fit) };
  }
  function fitOf(el) {
    var v = el.getAttribute('data-autorag-fit');
    if (v === null) return null;
    var sp = (el.getAttribute('data-autorag-spacing') || 'words letters');
    return { intensity: Math.max(0, Math.min(1, parseFloat(v) || 0)), words: sp.indexOf('words') >= 0, letters: sp.indexOf('letters') >= 0 };
  }
  // wrap every text run in a span carrying its line's word / letter spacing
  function applyFit(el, fit) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT), n, line = 0, runs = [];
    while ((n = walker.nextNode())) {
      if (n.nodeType === 1 && n.classList.contains('ar-br')) { line++; continue; }
      if (n.nodeType === 3 ? /\S/.test(n.data) : n.classList.contains('ar-hy')) runs.push([n, line]);      // the hyphen is set like the letters
    }
    var perLine = [];
    for (var i = 0; i < runs.length; i++) {
      var f = fit[runs[i][1]]; if (!f) continue;
      var t = runs[i][0], cs = getComputedStyle(t.parentNode);
      var baseL = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing);
      var baseW = cs.wordSpacing === 'normal' ? 0 : parseFloat(cs.wordSpacing);
      var span = document.createElement('span');
      span.className = 'ar-fit'; guardStyle(el);
      span.style.letterSpacing = (baseL + f.ls).toFixed(3) + 'px';
      span.style.wordSpacing = (baseW + f.ws).toFixed(3) + 'px';
      span.__ls = baseL + f.ls; span.__base = baseL;
      t.parentNode.insertBefore(span, t); span.appendChild(t);
      (perLine[runs[i][1]] = perLine[runs[i][1]] || []).push(span);
    }
    return perLine;
  }

  // measure every finished line on the page and nudge its tracking until it
  // lands where the plan said (the right edge of the rectangle)
  // lim (optional): [min, max] px of tracking change allowed per character, from the text's own
  function correctLines(el, perLine, plan, f, lim) {
    var box = el.getBoundingClientRect(), cs = getComputedStyle(el);
    var left = box.left + parseFloat(cs.paddingLeft), right = box.right - parseFloat(cs.paddingRight);
    var rightAlign = ragsLeft(cs);
    var em = parseFloat(f.size);
    for (var pass = 0; pass < 3; pass++) {
      var worst = 0;
      for (var i = 0; i < plan.length - 1; i++) {
        var spans = perLine[i]; if (!spans || !spans.length) continue;
        var lo = Infinity, hi = -Infinity, chars = 0;
        for (var j = 0; j < spans.length; j++) {
          var rs = spans[j].getClientRects();
          for (var q = 0; q < rs.length; q++) { lo = Math.min(lo, rs[q].left); hi = Math.max(hi, rs[q].right); }
          chars += spans[j].firstChild.className === 'ar-hy' ? 1 : letters(spans[j].textContent);
        }
        if (!isFinite(hi) || !chars) continue;
        var actual = rightAlign ? right - lo : hi - left;
        var err = actual - plan[i].Leff;
        worst = Math.max(worst, Math.abs(err));
        if (Math.abs(err) < 0.3) continue;
        for (var j2 = 0; j2 < spans.length; j2++) {
          var nl = spans[j2].__ls - err / chars;
          nl = lim ? Math.max(spans[j2].__base + lim[0], Math.min(spans[j2].__base + lim[1], nl)) : Math.max(-0.05 * em, Math.min(0.03 * em, nl));
          spans[j2].__ls = nl;
          spans[j2].style.letterSpacing = nl.toFixed(3) + 'px';
        }
      }
      if (worst < 0.3) break;
    }
  }

  function rag(el) {
    if (!originals.has(el)) originals.set(el, el.innerHTML);
    el.innerHTML = originals.get(el);
    var text = el.textContent;
    if (!/\S\s+\S/.test(text)) return;
    var f = fontOf(el);
    if (f.width <= 0) return;
    var preset = el.getAttribute('data-autorag') || 'balanced';
    var fit = fitOf(el);
    calibrate(el, f, text);
    for (var attempt = 0; attempt < 4; attempt++) {
      var s = solveText(text, f, preset, 1 + attempt * 2, fit);
      if (!s.r) return;
      for (var b = s.r.breaks.length - 1; b >= 0; b--) breakAt(el, s.tk.after[s.r.breaks[b]]);
      if (fit && fit.intensity > 0) correctLines(el, applyFit(el, s.r.fit), s.r.fit, f);
      s.k = f.k;
      if (lineCount(el) <= s.r.lines.length) { el.__autorag = s; return; }
      el.innerHTML = originals.get(el);
    }
  }

  function ragAll(root) {
    var els = (root || document).querySelectorAll('[data-autorag]');
    for (var i = 0; i < els.length; i++) rag(els[i]);
  }

  var widths = new WeakMap();
  var ro = auto && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var el = entries[i].target, w = el.clientWidth;
      if (widths.get(el) === w) continue;   // our own line ends don't change the width
      widths.set(el, w);
      rag(el);
    }
  }) : null;
  function watch(root) {
    if (!ro) return;
    var els = (root || document).querySelectorAll('[data-autorag]');
    for (var i = 0; i < els.length; i++) ro.observe(els[i]);
  }

  // phrase-safe HTML: glue bonded words with &nbsp; so ANY width keeps phrases
  function phraseSafe(text, preset) {
    setPreset(preset || 'balanced');
    var tk = tokenize(text), out = '';
    for (var i = 0; i < tk.words.length; i++) {
      out += escapeHtml(tk.words[i]);
      if (i < tk.words.length - 1) out += RAG.breakPenalty(tk.words, i) >= RAG.opts.bondPrep ? '&nbsp;' : ' ';
    }
    return out;
  }
  function escapeHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function init() {
    var go = function () { ragAll(); watch(); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
  }
  if (auto) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }

  return { _measure: measureWords, _breakAt: breakAt, _lineEnd: lineEnd, _lineCount: lineCount, _groupLines: groupLines, _letters: letters, _ragsLeft: ragsLeft, _applyFit: applyFit, _correctLines: correctLines, _originals: originals, calibrate: calibrate, solveWords: solveWords, tokenize: tokenize, reset: function (el) { originals.delete(el); widths.delete(el); }, watch: watch, rag: rag, ragAll: ragAll, solveText: solveText, phraseSafe: phraseSafe, fontOf: fontOf, presets: PRESETS };
}

var AutoRag = createAutoRag(true);
// en-US hyphenation patterns: Liang/TeX hyph-en-us (freely redistributable), packed by length as in the hyphenation.en-us package. Lookup in hyph.js.
var GR_HYPH = {"l":2,"r":3,"p":{"3":"x1qei2e1je1f1to2tlou2w3c1tue1q4tvtw41tyo1q4tz4tcd2yd1wd1v1du1ta4eu1pas4y1droo2d1psw24sv1dod1m1fad1j1su4fdo2n4fh1fi4fm4fn1fopd42ft3fu1fy1ga2sss1ru5jd5cd1bg3bgd44uk2ok1cyo5jgl2g1m4pf4pg1gog3p1gr1soc1qgs2oi2g3w1gysk21coc5nh1bck1h1fh1h4hk1zo1ci4zms2hh1w2ch5zl2idc3c2us2igi3hi3j4ik1cab1vsa22btr1w4bp2io2ipu3u4irbk4b1j1va2ze2bf4oar1p4nz4zbi1u2iv4iy5ja1jeza1y1wk1bk3fkh4k1ikk4k1lk1mk5tk1w2ldr1mn1t2lfr1lr3j4ljl1l2lm2lp4ltn1rrh4v4yn1q1ly1maw1brg2r1fwi24ao2mhw4kr1cw5p4mkm1m1mo4wtwy4x1ar1ba2nn5mx1ex1h4mtx3i1muqu2p3wx3o4mwa1jx3p1naai2x1ua2fxx4y1ba2dn1jy1cn3fpr2y1dy1i","4":"4dryn2itni4on1inn1im_up3nik4ni4dy5giye4tyes4_ye44ab_nhe4nha4abe2n2gyn1guy1ery5eep2pe4abry3lay3lone4wne4v1nesy3chn1erne2q3neo1nenp2seps4hy2cey5lu2nedne2cyme44nk2y5at2adine2b2ne_y5ac2p1tp2ten1den1cun1cryn5dp2th4adup4twpub3ae4rxu3ayn5gaff4pue4n2au4p1ppuf4n2atag1ipu4mag1na2gon4asx3tix1t2pu2na4gya3haa3heah4la3ho_ti2a5ian2an5puspu2tnak4_th2n1kl_te4_ta4mu4u4mupmun23mum2alex4ob_sy25ynxal1i_st4y1o4xi5cxi5a4alm_si2_sh2m5sixhu4m4sh4m3r4amam2py2rabm2pixhi2yo5dr2ai4m1pmo2vmos2x2edmo2r4n1la2mor2asx3c2xas5yom4x4apxam3nme44mokrbi2nne44andy4osp4ot3noemn4omn4a4m1n4nog4m1l2angws4l1posw3shwri4wra4yp3iwom11wo2m2izrb4ow4nopo4pr2cem2isrd2iano4mig4y3pomi3awiz55mi_no4n4m1fme4v2re_wir42mes1menme2mme2gre1o2med4me_4nop4m5c4m1bwil21noureu2whi4w3ev4maprev2w1era2plpo4crfu4r4fyy5pu2maha3pu2mab2a2rn1p4npi44lyb4lya2p3nwam42l1w1lut4luplu3or1glluf4lu5a2wacltu2y3rol1tr4vv4r3guyr4rl1te4rh_nru4ar1il2sel4sc4l1rl5prl4plys4c4lovri3ar4ib4lof3lo_ar2par3q_os3ll4oll2i4as_ri1o3vokl2levoi44p1mlka35vo_ns4cas4ll1izr4iqr2is3vivl1it3lika2tan2sen2slrle42l3hlgo3l5gal5frns3mvi4p3ley_od2r2meles24athr4myle2al3drv1inldi4l2de2vilnt2il3civik4lce42l1b4lavv3ifrno4r3nua1trr2ocnt4sy4sok4syks4la2tuk4sck3ouko5ryss4a2tyau4b4klyys1tnu1akis4au3rki4pro4ek4ima2va5ki_nu4dn4umn3uokes4k1erav1irok2ke4g1keek2ed_me2aw3ikal4aws4k5agk3ab3ka_aye4ays4veg3jo4p5ba_4vedjew3n1v24ve_ja4pzar23vatizi4n1w41batba4z2b1bb2beix4o4i5w4b1d4be_rox5nym4nyp4n3za4ittr3por1r4i1ti1bel2ith2itei2su4rs2r1sars4cr2seis1p3betvag4i2sor1shbe3wr1sioad34b3hbi2bbi4d3bie3isf4ise2is_1bilr1sp5va_r5sw_le2uz4eir1ibi2tuxu3r1tiu1v2i1raze4nze4pb2l2uu4mo1biip3iz1eripe4b4louts44b1m4b3no3br3bodi4osbo4eru3aio4mi1ol4io_3booo1ce4inyin1u2insru2n2inn4inl4inkrv4e2inioch42iner3vo4indpi2np4idbt4lb4tob3trry4cry3t2in_o4elbu4ni2muim1i5saiil3v4ilnil1iil5fs1apo3er4b5w5by_bys4_in1sau4i1lazet4u2suo3ev2z1ii2go4igius1p5saw4s5bo2fi4ifti3fl4if_i3etsch2usc22ie4i2dui4dri2diid5dpi3au3ruz4ils1cuz4is4s5d4se_se4a2ce_2ici4ich3ceii1bri5bo1ceni1blse2g5seiibe43cepi2aniam4ur2li2al2i1acet4hy2scew41phy4ch_5phuhu4thu4gche2h4tyh4shur1durc44hr44h5p5sev5sexu1ra4s3fup3p2s3gph3t2sh_ho4g2h1n_he23ciau3pl4h1mci5ch2lozo4m4ciihi2vhi4p2cim2cin4phsu1peu1ouo1geu5osheu4sho4he4th1es4shwun5zun5ysi1bunu45cizo4glck3ihep5he2nh4ed1sioph2l5hazsi2rcly4zte4_ge21siscoe22cog5siu1siv5siz_ga24skes1l2s2leha4m2s1ms3ma1ogyo1h2u1ni3gus3gun2guegu4acov1gth3_eu3g4ros1n4_es3u2nez4zyum2pu1mi3som_ev2oig4cri2gov15goos4opgon2ul5v5goeu3lugob53go_2c1t4ph_g1nog1nic2te4sov4ulsgn4ag4myc4twcud5c4ufc4uipe2t3glo1gleul2igla4_eg23giz3cun5givgi4u3gir5gio1cusul4e2spagil4g1ic5gi__eb4cze41d2a5da_u1laggo44daf2dagg2gege4v1geo1gen2ged3dato1la2ge_ol2dol2i5daypek4p4eed1d42de_4gazol2tuiv3ol2vo2lys1sa2gamgaf4o2meui4n2ui2pe2cd4em4fugi4jku3fl3ufaf2tyf4to1denu4du4pe_2f3sfri2de1ps1si4f5pfos5d3eqs4sls4snfo2rss2tdes25fon4p1b_ci23payss5w2st_de1tf4l2de1v2fin4dey4d1fd4gast2idg1id2gyd1h25di_ud5dfi3au4cy_ch4pav43didu3cud1iff2fyu3crd1inst4r4f1ffev4fer11dio2fedfe4bdir2s2ty4fe_dis1on1au3ca4f5bon1c2ondd5k25far4fagpa1peys45eyc1exps4ul2dlyp4ale3whon3s3do_e1wa5doee5vud4oge1visu2msu2nub4euav4su2rp4ai6rk_d4or3dosu1atdo4v3doxp4adoo4k4swoo2padre4eus4e3upe5un2ophet5z4syc3syl4y3hoy1ads4pd4swd4syd2tho4wo3ta_du2c4etn2tabta2luac4es4wdu4g2ess4uabdu4n4duptav4st5bow1io1pr5dyn2tawe1sp2t1bop1uead1tz4et4chopy5ea4l4t1d4te_2tyle1si4esh1tee4tyat1cr4twoteg4es2c4eru1teoer1s2eroea2tte4po1rat1wh3tusea2v3teu3texer1i2e1ber1h4tey2t1f4t1ge3br2th_th2e4thle1ce3tumec2i2ths2erb1tia4tueer1aou5vtud2tif22tige1potu1aou4lttu41timt5toos4le1cre2pat4swe5owe1cue4ottsh4eos4e1ort4sce3ol4edieo2ge5of1tio4eno4enn5tiq4edoti4u1tive3my1tiz4othee2ct5laee2ft5lo4t1mee2mtme4e1meem5bcoi4to3be5exo1ry2tof1effel2iel2ftos24t1pe1la1traos2ceig2ei5de5ico2soe1h45egyeg5n","5":"_ach4e4go_e4goseg1ule5gurtre5feg4iceher4eg5ibeger44egaltre4mei5gle3imbe3infe1ingtra3beir4deit3eei3the5ity5triae4jud3efiteki4nek4la2trime4la_e4lactri4v4toute4law5toure3leaefil45elece4ledto2rae5len4tonye1lestro3ve4fic4tonoto3mytom4bto2mato5ice5limto2gre3lioe2listru5i4todo4ellaee4tyello4e5locel5ogeest4el2shel4tae5ludel5uge4mace4mage5man2t1n2ee2s4ee4p1e2mele4metee4naemi4eee4lyeel3i3tled3tle_e4mistlan4eed3iem3iztrus4emo4gti3zaem3pie4mule4dulemu3ne4dritiv4aedon2e4dolti3tle5neae5neeen3emtis4pti5sotis4m3tisee3newti3sae5niee5nile3nioedi5zen3ite5niu5enized1ited3imeno4ge4nosen3oven4swti5oc4t1s2en3uaen5ufe3ny_4en3zed3ibe3diae4oi4ede4s3tini4ed3deo3ret2ina2e2dae4culeo4toe5outec4te4t3t2t4tes2t1ine5pel4timpe2corephe4e4plie2col5tigutu3arti5fytu4bie3pro3tienep4sh5tidie4putt4icoeci4t4tick2ti2bec3imera4bti4aber3ar4tuf45tu3ier4bler3che4cib2ere_4thooecca54thil3thet4thea3turethan4e4cade4bitere4qe4ben5turieret4tur5oeav5oeav5itu5ry4tess4tes_ter5ve1rio4eriter4iueri4v1terier3m4ter3cte5pe4t1waer3noeast3er5obe5rocero4rer1oue3assea5sp1tent4ertler3twtwis4eru4t3tende1s4a3tenc5telsear2te2scateli4e3scres5cue1s2ee2sec3tel_te5giear5kear4cte5diear3ae3sha2t1ede5ande2sice2sid5tecttece44teattype3ty5phesi4uea4gees4mie2sole3acte2sone1a4bdys5pdy4sedu4petaun4d3uleta5sytas4e4tare4tarctar4ata5pl2estrta5mo4talke2surtal3idu5eleta4bta5lae3teoua5naet1ic4taf4etin4ta5doe5tir4taciuan4id1ucad1u1ae3trae3tre2d1s2syn5ouar2d4drowet3uaet5ymdro4pdril4dri4b5dreneu3rouar3ieute44draieu5truar3te2vasdop4pe5veadoo3ddoni4u4belsum3iev1erdoli4do4laev3idevi4le4vinevi4ve5voc2d5ofdo5dee4wage5wee4d1n4ewil54d5lue3wit2d3lou3ber5eye_u1b4i3dledfa3blfab3rfa4ce3dle_fain4suit3su5issu2g34d5lasu4b3fa3tasu1al4fato1di1vd2iti5disiuci4bfeas4di1redi4pl4feca5fectdio5gfe3life4mofen2d4st3wuc4it5ferr5diniucle3f4fesf4fie4stry1dinaf4flydi3ge3dictd4icedia5bs4tops1tle5stirs3tifs4ties1ticfic4is5tias4ti_4ficsfi3cuud3ers3thefil5iste2w4filyudev45finas4tedfi2nes2talfin4ns2tagde2tode4suflin4u1dicf2ly5ud5isu5ditde1scd2es_der5sfon4tu4don5dermss4lid4erhfor4is4siede2pudepi4fra4tf5reade3pade3nufril4frol5ud4side3nou4eneuens4ug5infu5el5dem_s5setfu5nefu3rifusi4fus4s4futade5lode5if4dee_5gal_3galiga3lo2d1eds3selg5amos2s5cssas3u1ing4ganouir4mgass4gath3uita4deaf5dav5e5dav44dato4darygeez44spotspor4s4pon4gelydark5s4ply4spio4geno4genydard5ge3omg4ery5gesigeth54getoge4tydan3g4g1g2da2m2g3gergglu5dach4gh3inspil4gh4to4cutr1gi4agia5rula5bspho5g4icogien5s2pheulch42sperspa4n5spai3c4utu1lenul4gigir4lg3islcu5pycu3picu4mic3umecu2maso5vi5glasu5liagli4bg3lig5culiglo3r4ul3mctu4ru1l4og4na_c3terul1tig2ning4nio4ultug4noncta4b4c3s2cru4dul5ulsor5dgo3isum5absor5ccris4go3nic4rinson4gsona45gos_cri5fcre4vum4bi5credg4raigran25solvsoft3so4ceunat44graygre4nco5zi4gritcoz5egruf4cow5ag5stecove4cos4es5menun4ersmel44corbco4pl4gu4tco3pacon5tsman3gy5racon3ghach4hae4mhae4th5aguha3lac4onecon4aun4ims3latu2ninhan4gs3ket5colocol5ihan4kuni3vhap3lhap5ttras4co4grhar2dco5agsir5aclim45sionhas5shaun44clichaz3acle4m1head3hearun3s4s3ingun4sws2ina2s1in4silysil4eh5elohem4p4clarhena45sidiheo5r1c4l4h4eras5icc2c1itu4orsh3ernshor4h3eryci3phshon34cipecion45cinoc1ingc4inahi5anhi4cohigh5h4il2shiv5h4ina3ship3cilihir4lhi3rohir4phir4rsh3iohis4ssh1inci4lau5pia4h1l4hlan44cier5shevcia5rhmet4ch4tish1erh5ods3cho2hoge4chi2z3chitho4mahome3hon4aho5ny3hoodhoon45chiouptu44ura_ho5ruhos4esew4ihos1p1housu4ragses5tu4rasur4behree5se5shs1e4s4h1s24chedh4tarht1enht5esur4fru3rifser4os4erlhun4tsen5gur1inu3riosen4dhy3pehy3phu1ritces5tur3iz4cesa4sencur4no4iancian3i4semeia5peiass45selv5selfi4atu3centse1le4ceniib5iaib3inseg3ruros43cencib3li3cell5cel_s5edli5bun4icam5icap4icar4s4ed3secticas5i4cayiccu44iceour4pe4ced_i5cidsea5wi2cipseas4i4clyur4pi4i1cr5icrai4cryic4teictu2ccon4urti4ic4umic5uoi3curcci4ai4daiccha5ca4thscof4ide4s4casys4cliscle5i5dieid3ios4choid1itid5iui3dlei4domid3owu5sadu5sanid5uous4apied4ecany4ield3s4cesien4ei5enn4sceii1er_i3esci1estus3ciuse5as4cedscav5if4frsca4pi3fieu5siau3siccan4eiga5bcan5d4calous5sli3gibig3ilig3inig3iti4g4lus1trig3orig5oti5greigu5iig1ur2c5ah4i5i44cag4cach4ca1blusur4sat3usa5tab5utoi3legil1erilev4uta4b4butail3iail2ibil3io3sanc2ilitil2izsal4t5bustil3oqil4tyil5uru3tati4magsa5losal4m4ute_4imetbu3res3act5sack2s1ab4imitim4nii3mon4utelbumi4bu3libu4ga4inav4utenbsor42b5s2u4tis4briti3neervi4vr3vic4inga4inger3vey4ingir3ven4ingo4inguu4t1li5ni_i4niain3ioin1isbo4tor5uscrunk5both5b5ota5bos42i1no5boriino4si4not5borein3seru3in2int_ru4glbor5di5nusut5of5bor_uto5gioge4io2grbon4au5tonru3enu4touion3iio5phior3ibod3iio5thi5otiio4toi4ourbne5gb3lisrt4shblen4ip4icr3triip3uli3quar4tivr3tigrti4db4le_b5itzira4bi4racird5ert5ibi4refbi3tri4resir5gibi5ourte5oir4isr3tebr4tagbin4diro4gvac3uir5ul2b3ifis5agis3arisas52is1cis3chbi4eris3erbi5enrson3be5yor5shais3ibisi4di5sisbe3tw4is4krs3es4ismsbe5trr3secva4geis2piis4py4is1sbe3sp4bes4be5nuval5ois1teis1tirrys4rros44be5mis5us4ita_rron4i4tagrri4vi3tani3tatbe3lorri4or4reoit4esbe1libe5gu4itiarre4frre4cbe3giit3igbe3dii2tim2itio4itisrp4h4r3pet4itonr4peait5rybe3debe3dai5tudit3ul4itz_4be2dbeat3beak4ro4varo4tyros4sro5roiv5ioiv1itror3i5root1roomval1ub3berva5mo4izarva5piron4eban3ijac4qban4ebal1ajer5srom4prom4iba4geazz5i5judgay5alax4idax4ickais4aw4ly3awaya1vorav5ocav3igke5liv3el_ve4lov4elyro1feke4tyv4erdv4e2sa5vanav3ag5k2ick4illkilo5au1thk4in_4ves_ro3crkin4gve4teaun5dk5ishau4l2au3gu4kleyaugh3ve4tyk5nes1k2noat3ulkosh4at5uekro5n4k1s2at5uaat4that5te5vianat4sk5vidil4abolaci4l4adela3dylag4nlam3o3landrob3la4tosr4noular4glar3ilas4ea4topr3nivr3nita2tomr5nica4toglbin44l1c2vi5gnat3ifat1ica5tiar3neyr5net4ati_ld5isat4hol4driv2incle4bileft55leg_5leggr4nerr3nel4len_3lencr4nar1lentle3phle4prvin5dler4e3lergr3mitl4eroat5evr4mio5lesq3lessr3menl3eva4vingrma5cvio3lvi1ou4leyevi5rovi3so4l1g4vi3sulgar3l4gesate5cat5apli4agli2amr3lo4li4asr4lisli5bir4ligr2led4lics4vitil4icul3icyl3idaat5ac3lidirk4lel4iffli4flr3ket3lighvit3r4vityriv3iri2tulim3ili4moris4pl4inar3ishris4clin3ir4is_li5og4l4iqlis4pas1trl2it_as4shas5phri2pla4socask3ia3sicl3kallka4ta3sibl4lawashi4l5leal3lecl3legl3lel5riphas4abar2shrin4grin4ear4sarin4dr2inal5lowarre4l5met3rimol4modlmon42l1n2a3roorim5ilo4civo4la5rigil5ogo3loguri5et5longlon4iri1erlood5r4icolop3il3opmlora44ricir4icerib3a5los_v5oleri4agria4blos4tlo4taar2mi2loutar2izar3iolpa5bl3phal5phi4rhall3pit5voltar4im3volv2l1s2vom5ivori4l4siear4fllt5agar4fivo4rylten4vo4talth3ia3reeltis4ar4drw5ablrgo4naraw4lu3brluch4lu3cilu3enwag5olu5idlu4ma5lumia5raur5gitwait5luo3rw5al_luss4r5gisar4atl5venrgi4nara3pwar4tar3alwas4tly5mely3no2lys4l5ysewa1teaque5ma2car3gicma4clr3get5magnwed4nmaid54maldrg3erweet3wee5vwel4lapoc5re4whwest3ap3in4aphires2tr4es_mar3vre5rumas4emas1t5matemath3rero4r4eriap5atr1er4m5bilre1pumbi4vapar4a5nuran3ul4med_an3uare5lure1lian4twre5itmel4tan2trre4fy4antomen4are3fire2fe4menemen4imens4re1de3ment2r2edme5onre4awwin4g5reavme4tare3anme1tere1alm4etr3wiserdin4rdi4aan4stwith3an2span4snan2samid4amid4gan5otwl4esr4dalm4illmin4a3mindrcum3rc4itr3charcen4min4tm4inumiot4wl3ina3niumis5lan3ita3nip4mithan3ioan1gla3neuws4per2bina3nena5neem4ninw5s4tan1dl4mocrrbi4fmo2d1mo4gomois2xac5ex4agor4bagmo3mer4baba3narrau4ta5monrare4rar5cra5nor4aniam1inr2amiam5ifra4lomo3spmoth3m5ouf3mousam3icxer4ixe5roraf4tr5aclm3petra3bixhil5mpi4aam3ag3quetm5pirmp5is3quer2que_qua5vmpov5mp4tram5ab3alyz4m1s25alyt4alysa4ly_ali4exi5di5multx4ime4aldia4laral3adal5abak1enain5opu3trn4abu4nac_na4can5act5putexpe3dna4lia4i4n4naltai5lya3ic_pur4rag5ulnank4nar3c4narenar3inar4ln5arm3agognas4c4ag4l4ageupul3cage4oaga4na4gab3nautnav4e4n1b4ncar5ad5umn3chaa3ducptu4rpti3mnc1innc4itad4suad3owad4len4dain5dana5diua3ditndi4ba3dion1ditn3dizn5ducndu4rnd2we3yar4n3eara3dianeb3uac4um5neckac3ulp4siba3cio5negene4laac1inne5mine4moa3cie4nene4a2cine4poyc5erac1er2p1s2pro1tn2erepro3lner4rych4e2nes_4nesp2nest4neswpri4sycom4n5evea4carab3uln4gabn3gelpre3vpre3rycot4ng5han3gibng1inn5gitn4glangov4ng5shabi5an4gumy4erf4n1h4a5bannhab3a5bal3n4iani3anni4apni3bani4bl_us5ani5dini4erni2fip3petn5igr_ure3_un3up3per_un5op3pennin4g_un5k5nis_p5pel_un1en4ithp4ped_un1ani3tr_to4pympa3_til4n3ketnk3inyn5ic_se2ny4o5gy4onsnmet44n1n2_ru4d5pounnni4vnob4lpo4tan5ocly4ped_ro4qyper5noge4pos1s_ri4gpo4ry1p4or_res2no4mono3my_ree2po4ninon5ipoin2y4poc5po4gpo5em5pod_4noscnos4enos5tno5tayp2ta3noun_ra4cnowl3_pi2tyra5m_pi4eyr5ia_out3_oth32n1s2ns5ab_or3t_or1d_or3cplu4mnsid1nsig4y3s2eys3ion4socns4pen5spiploi4_odd5nta4bpli4n_ni4cn5tib4plignti2fpli3a3plannti4p1p2l23ysis2p3k2ys3ta_mis1nu5enpi2tun3uinp3ithysur4nu1men5umi3nu4nyt3icnu3trz5a2b_li4t_li3o_li2n_li4g_lev1_lep5_len4pion4oard3oas4e3pi1ooat5ip4inoo5barobe4l_la4mo2binpind4_ju3rob3ul_is4i_ir5rp4in_ocif3o4cil_in3so4codpi3lopi3enocre33piec5pidipi3dep5ida_in2kod3icodi3oo2do4odor3pi4cypian4_ine2o5engze3rooe4ta_im3m_id4l_hov5_hi3b_het3_hes3_go4r_gi4bpho4ro5geoo4gero3gie3phobog3it_gi5azo5ol3phizo4groogu5i4z1z22ogyn_fes3ohab5_eye55phieph1icoiff4_en3sph4ero3ing_en3go5ism_to2qans3v_el5d_eer4bbi4to3kenok5iebio5mo4lanper1v4chs_old1eol3erpe5ruo3letol4fi_du4co3liaper3op4ernp4erio5lilpe5ono5liop4encpe4la_do4tpee4do5livcin2q3pediolo4rol5pld3tabol3ub3pedeol3uno5lusedg1le1loaom5ahoma5l2p2edom2beom4bl_de3o3fich3pe4ao4met_co4ro3mia_co3ek3shao5midom1inll1fll3teapa2teo4monom3pi3pare_ca4tlue1pon4aco3nanm2an_pa4pum2en_on5doo3nenng1hoon4guon1ico3nioon1iso5niupa3nypan4ao3nou_bri2pain4ra1oronsu4rk1hopac4tpa4ceon5umonva5_ber4ood5eood5i6rks_oop3io3ordoost5rz1scope5dop1erpa4ca_ba4g_awn4_av4i_au1down5io3pito5pon1sync_as1s_as1p_as3ctch1c_ar5so5ra_ow3elo3visov4enore5auea1mor3eioun2d_ant4orew4or4guou5etou3blo5rilor1ino1rio_ang4o3riuor2miorn2eo5rofoto5sor5pe3orrhor4seo3tisorst4o3tif_an5cor4tyo5rum_al3tos3al_af1tos4ceo4teso4tano5scros2taos4poos4paz2z3wosi4ue3pai","6":"os3ityos3itoz3ian_os4i4ey1stroos5tilos5titxquis3_am5atot3er_ot5erso3scopor3thyweek1noth3i4ot3ic_ot5icao3ticeor3thiors5enor3ougor3ityor3icaouch5i4o5ria_ani5mv1ativore5sho5realus2er__an3teover3sov4erttot3icoviti4o5v4olow3dero4r3agow5esto4posiop3ingo5phero5phanthy3sc3operaontif5on3t4ionten45paganp3agattele2gonspi4on3omyon4odipan3elpan4tyon3keyon5est3oncil_ar4tyswimm6par5diompro5par5elp4a4ripar4isomo4gepa5terst5scrpa5thy_atom5sta1tio5miniom3icaom3ic_ss3hatsky1scpear4lom3ena_ba5naol3umer1veilpedia4ped4icolli4er1treuo5liteol3ishpeli4epe4nano5lis_pen4thol3ingp4era_r1thoup4erago3li4f_bas4er1krauperme5ol5id_o3liceper3tio3lescolass4oi3terpe5tenpe5tiz_be5raoi5son_be3smphar5iphe3nooi5letph4es_oi3deroic3esph5ingr3ial_3ognizo5g2ly1o1gis3phone5phonio5geneo4gatora3mour2amenofit4tof5itera3chupi4ciepoly1eod5dedo5cureoc3ula1pole_5ocritpee2v1param4oc3raco4clamo3chetob5ingob3a3boast5eoke1st3nu3itpi5thanuf4fentu3meoerst2o3chasplas5tn3tinepli5ernti4ernter3sntre1pn4s3esplum4bnsati4npre4cns4moonon1eqnor5abpo3et5n5lessn5oniz5pointpoly5tnon4agnk3rup3nomicng1sprno5l4inois5i4n3o2dno3blenni3aln5keroppa5ran3itor3nitionis4ta5nine_ni3miznd3thrmu2dron3geripray4e5precipre5copre3emm3ma1bpre4lan5gerep3rese3press_can5cmedi2c5pri4e_ce4la3neticpris3op3rocal3chain4er5ipros3en4erarnera5bnel5iz_cit5rne4gatn5d2ifpt5a4bjanu3aign4itn3chisn5chiln5cheon4ces_nau3seid4iosna3talnas5tinan4itnanci4na5mitna5liahnau3zput3er2n1a2bhex2a3hatch1multi3hair1sm4pousg1utanmpo3rim4p1inmp5iesmphas4rach4empar5iraf5figriev1mpara5mo5seyram3et4mora_rane5oran4gemo3ny_monol4rap3er3raphymo3nizgno5morar5ef4raril1g2nacg1leadmoni3ara5vairav3elra5ziemon5gemon5etght1wemoi5sege3o1dmma5ryr5bine3fluoren1dixmis4ti_de3ra_de3rie3chasrch4err4ci4bm4inglm5ineedu2al_3miliame3tryrdi4er_des4crd3ingdi2rerme5thimet3alre5arr3mestim5ersadi2rende2ticdes3icre4cremen4temensu5re3disred5itre4facmen4dede2mosmen5acmem1o3reg3ismel5onm5e5dyme3died2d5ibren4te5mediare5pindd5a5bdata1bmba4t5cle4arma3tisma5scemar4lyre4spichs3huma5riz_dumb5re3strre4terbrus4qre3tribio1rhre5utiman3izre4valrev3elbi1orbbe2vie_eas3ire5vilba1thyman5is5maniamal4tymal4lima5linma3ligmag5inav3ioul5vet4rg3inglus3teanti1dl5umn_ltur3a_el3emltera4ltane5lp5ingloun5dans5gra2cabllos5etlor5ouric5aslo5rie_enam35ricidri4cie5lope_rid5erri3encri3ent_semi5lom3errig5an3logicril3iz5rimanlob5allm3ingrim4pell5out5rina__er4ril5linal2lin4l3le4tl3le4nriph5eliv3er_ge5og_han5k_hi3er_hon3olin3ea1l4inel4im4p_idol3_in3ci_la4cy_lath5rit3iclim4blrit5urriv5elriv3et4l4i4lli4gra_leg5elif3errk4linlid5er4lict_li4cor5licioli4atorl5ish_lig5a_mal5o_man5a_mer3c5less_rm5ersrm3ingy3thinle5sco3l4erilera5b5lene__mon3ele4matld4erild4erela4v4ar1nis44lativ_mo3rola5tanlan4telan5etlan4dllab3ic_mu5takin4dek3est_ro5filk3en4dro5ker5role__of5te4jestyys3icaron4al5izont_os4tlron4tai4v3ot_pe5tero3pelrop3ici5voreiv5il__pio5n_pre3mro4the_ran4tiv3en_rov5eliv3ellit3uati4tramr5pentrp5er__rit5ui4tismrp3ingit5ill_ros5tit3ica4i2tici5terirre4stit3era4ita5mita4bi_row5dist4lyis4ta_is4sesrsa5tiissen4is4sal_sci3erse4crrs5er_islan4rse5v2yo5netish5opis3honr4si4bis5han5iron_ir4minrtach4_self5iri3turten4diri5dei4rel4ire4de_sell5r4tieriq3uidrtil3irtil4lr4tilyr4tistiq5uefip4re4_sing4_ting4yn3chrru3e4lion3at2in4th_tin5krum3pli4no4cin3ityrun4ty_ton4aruti5nymbol5rvel4i_top5irv5er_r5vestin5geni5ness_tou5s_un3cein3cerincel45ryngei4n3auim3ulai5miniimi5lesac3riim5ida_ve5rasalar4ima5ryim3ageill5abil4istsan4deila5rai2l5am_wil5ii4ladeil3a4bsa5voright3iig3eraab5erd4ific_iff5enif5eroi3entiien5a45ie5gaidi5ou3s4cieab5latidi4arid5ianide3al4scopyab5rogid5ancic3ulaac5ardi2c5ocic3ipaic5inase2c3oi4carai4car_se4d4ei2b5riib5iteib5it_ib5ertib3eraac5aroi4ativ4ian4tse4molsen5ata5ceouh4warts5enedhus3t4s5enin4sentd4sentlsep3a34s1er_hun5kehu4min4servohro3poa5chethov5el5se5umhouse3sev3enho5senhort3eho5rishor5at3hol4ehol5arh5odizhlo3riac5robhis3elhion4ehimer4het4edsh5oldhe2s5ph5eroushort5here5aher4bahera3p3side_5sideshen5atsi5diz4signahel4lyact5ifhe3l4ihe5do55sine_h5ecathe4canad4dinsion5aad5er_har4lehard3e3sitioha5rasha3ranhan4tead3icahang5oadi4ersk5inesk5ing5hand_han4cyhan4cislith5hala3mh3ab4lsmall32g5y3n5gui5t3guard5smithad5ranaeri4eag5ellag3onia5guerso4labsol3d2so3licain5in4grada3s4on_gor5ougo5rizgondo5xpan4dait5ens5ophyal3end3g4o4ggnet4tglad5i5g4insgin5ge3g4in_spen4d2s5peog3imen5gies_3spher5giciagh5outsp5ingge5nizge4natge5lizge5lisgel4inxi5miz4gativgar5n4a5le5oga3nizgan5isga5mets5sengs4ses_fu4minfres5cfort5assi4erss5ilyfore5tfor5ayfo5ratal4ia_fon4dessur5aflo3ref5lessfis4tif1in3gstam4i5stands4ta4p5stat_fin2d5al5levs5tero4allicstew5afight5fi5del5ficie5ficiafi3cer5stickf3icena5log_st3ingf3icanama5ra5stockstom3a5stone2f3ic_3storef2f5iss4tradam5ascs4trays4tridf5fin_fend5efeath3fault5fa3thefar5thfam5is4fa4mafall5eew3inge5verbeven4ie5vengevel3oev3ellev5asteva2p5euti5let5roset3roget5rifsy5rinet3ricet5onaam5eraam5ilyami4noamor5ieti4noe5tidetai5loethod3eten4dtal5enes5urramp5enan3ageta5loge5strotan4detanta3ta5pere3ston4es2toes5times3tigta3rizestan43analy4taticta4tures4prean3arces3pertax4ises5onaes3olue5skintch5etanar4ies4i4ntead4ie2s5ima3natiande4sesh5enan3disan4dowang5iete5geres5ences5ecres5cana4n1icte2ma2tem3at3tenanwrita45erwau4tenesert3era3nieser3set5erniz4erniter4nis5ter3de4rivaan3i3fter3isan4imewo5vener3ineeri4ere3rient3ess_teth5e5ericke1ria4er3ester5esser3ent4erenea5nimier5enaer3emoth3easthe5atthe3iser5el_th5ic_th5icaere3in5thinkere5coth5odea5ninee3realan3ishan4klier4che5anniz4erandti4atoanoth5equi3lep5utat4ic1uan4scoe4probep3rehe4predans3poe4precan4surantal4e3penttim5ulep5anceo5rol3tine_eop3aran4tiewin4deap5eroen3ishen5icsen3etren5esten5esien5eroa3pheren3dicap3itae4nanten5amoem5ulaa3pituti3zen5emnize5missem5ishap5olaem5ine3tles_t5let_em1in2apor5iem3icaem5anael3op_el4labapos3te3liv3el5ishaps5esweath3e3lierel3icaar3actwa5verto3nate3libee4l1erel3egato3rietor5iza5radeelaxa4aran4gto3warelan4dej5udie5insttra5chtraci4ar5av4wa5gere5git5arbal4ar5easeg5ing4voteetrem5iar3enta5ressar5ial4tricsvor5abe3finetro5mitron5i4tronyar3iantro3sp5eficia3rieted5uloed3icae4d1erec3ulaec4tane4cremeco5roec3orae4concar5o5de4comme4cluse4clame5citeec5ifya5ronias3anta5sia_tu4nis2t3up_ecan5ce4belstur3ise4bel_eav3ene4a3tue5atifeath3ieat5eneart3eear4ilear4icear5eseam3ereal3oueal5erea5geread5iedum4be4ducts4duct_duc5eras3tenasur5adrea5rat3abl4d5outdo3natdom5izdo5lor4dlessu4bero3dles_at3alou3ble_d4is3tdirt5idi5niz3dine_at5ech5di3endi4cam1d4i3ad3ge4tud5estdev3ilde3strud3iedud3iesdes3tide2s5oat3egovis3itde4nardemor5at3en_uen4teuer4ilde5milat3eraugh3en3demicater5nuil5izdeli4ede5comde4cildecan4de4bonv3io4rdeb5it4dativ2d3a4bat3estu5laticu4tie5ulcheul3dercuss4icu5riaath5em3cultua5thenul3ingul5ishul4lar4vi4naul4liscu5ityctim3ic4ticuuls5esc5tantultra3ct5angcros4ecrop5ocro4pl5critiath5omum4blycre3at5vilitumor5oat5i5b5crat_cras5tcoro3ncop3iccom5ercol3orun5ishco3inc5clareat3ituunt3abat5ropun4tescit3iz4cisti4cista4cipicc5ing_cin3em3cinatuper5s5videsup3ingci2a5b5chini5videdupt5ib5vide_at4tag4ch1inch3ersch3er_ch5ene3chemiche5loure5atur4fercheap3vi5aliat3uravet3er4ch3abc5e4taau5sib3cessives4tece5ram2cen4e4cedenccou3turs5erur5tesur3theaut5enur4tiecav5al4cativave4nover3thcar5omca5percan4tycan3izcan5iscan4icus4lin3versecal4laver3ieca3latca5dencab3in3butiobuss4ebus5iebunt4iv4eresuten4i4u1t2iv3erenu3tineut3ingv4erelbroth35u5tizbound34b1orabon5at5vere_bom4bibol3icblun4t5blespblath5av3erav5enuebi3ogrbi5netven3om2v1a4bvac5ilbi3lizbet5izbe5strva5liebe5nigbbi4nabas4siva5nizbari4aav5ernbarbi5av5eryvel3liazi4eravi4er","7":"_dri5v4ban5dagvar5iedbina5r43bi3tio3bit5ua_ad4derution5auti5lizver5encbuf4ferus5terevermi4ncall5incast5ercas5tigccompa5z3o1phros5itiv5chanicuri4fico5stati5chine_y5che3dupport54v3iden5cific_un4ter_at5omiz4oscopiotele4g5craticu4m3ingv3i3liz4c3retaul4li4bcul4tiscur5a4b4c5utiva5ternauiv4er_del5i5qdem5ic_de4monsdenti5fdern5izdi4latou4b5ingdrag5on5drupliuar5ant5a5si4tec5essawo4k1enec5ifiee4compear5inate4f3eretro5phewide5sp5triciatri5cesefor5ese4fuse_oth5esiar5dinear4chantra5ventrac4tetrac4itar5ativa5ratioel5ativor5est_ar5adisel5ebraton4alie4l5ic_wea5rieel5igibe4l3ingto5cratem5igraem3i3niemoni5oench4erwave1g4a4pillavoice1ption5eewill5inent5age4enthesvaude3vtill5inep5recaep5ti5bva6guer4erati_tho5rizthor5it5thodicer5ence5ternitteri5zater5iesten4tage4sage_e4sagese4sert_an5est_e4sertse4servaes5idenes5ignaesis4tees5piraes4si4btal4lisestruc5e5titioounc5erxe4cutota5bleset5itiva4m5atoa4matis5stratu4f3ical5a5lyst4ficatefill5instern5isspend4gani5zasqual4la4lenti4g3o3nas5ophiz5sophicxpecto55graph_or5angeuri4al_4graphy4gress_smol5d4hang5erh5a5nizharp5enhar5terhel4lishith5erhro5niziam5eteia4tricic4t3uascour5au2r1al_5scin4dover4nescan4t55sa3tiou5do3ny_ven4de_under5ty2p5al_anti5sylla5bliner4arturn3ari5nite_5initioinsur5aion4eryiphras4_tim5o5_ten5an_sta5blrtroph4_se5rieiq3ui3t5i5r2izis5itiviso5mer4istral5i5ticki2t5o5mtsch3ie_re5mittro3fiti4v3er_i4vers_ros5per_pe5titiv3o3ro_ped5alro5n4is_or5ato4jestierom5ete_muta5bk5iness4latelitr4ial__mist5i_me5terr4ming_lev4er__mar5tilev4eralev4ers_mag5a5liar5iz5ligaterit5ers_lat5errit5er_r5ited__im5pinri3ta3blink5er_hon5ey5litica_hero5ior5aliz_hand5irip5lic_gen3t4tolo2gylloqui5_con5grt1li2erbad5ger4operag_eu4lertho3donter2ic__ar4tie_ge4ome_ge5ot1_he3mo1_he3p6a_he3roe_in5u2tpara5bl5tar2rht1a1mintalk1a5ta3gon_par5age_aster5_ne6o3f_noe1thstyl1is_poly1s5pathic_pre1ampa4tricl3o3niz_sem4ic_semid6_semip4_semir45ommend_semiv4lea4s1a_spin1oom5etryspher1o_to6poglo4ratospe3cio3s2paceso2lute_we2b1l_re1e4ca5bolicom5erseaf6fishside5swanal6ysano5a2cside5stl5ties_5lumniasid2ed_anti1reshoe1stscy4th1s4chitzsales5wsales3cat6tes_augh4tlau5li5fom5atizol5ogizo5litiorev5olure5vertre5versbi5d2ifbil2lab_earth5pera5blro1tronro3meshblan2d1blin2d1blon2d2bor1no5ro1bot1re4ti4zr5le5quperi5stper4malbut2ed_but4tedcad5e1moist5enre5stalress5ibchie5vocig3a3roint5er4matizariv1o1lcous2ticri3tie5phisti_be5stoog5ativo2g5a5rr3a3digm4b3ingre4posir4en4tade4als_od5uctsquasis6quasir6re5fer_p5trol3rec5olldic1aiddif5fra3pseu2dr5ebrat5metric2d1lead2d1li2epro2g1epre1neuod5uct_octor5apoin3came5triem5i5liepli5narpara3memin5glim5inglypi4grappal6matmis4er_m5istryeo3graporth1riop1ism__but4tio3normaonom1icfeb1ruafermi1o_de4moio5a5lesodit1icodel3lirb5ing_gen2cy_n4t3ingmo5lestration4get2ic_4g1lishobli2g1mon4ismnsta5blmon4istg2n1or_nov3el3ns5ceivno1vembmpa5rabno4rarymula5r4nom1a6lput4tinput4tedn5o5miz_cam4penag5er_nge5nesh2t1eoun1dieck2ne1skiifac1etncour5ane3backmono1s6mono3chmol1e5cpref5ac3militapre5tenith5i2lnge4n4end5est__capa5bje1re1mma1la1ply5styr1kovian_car5olprin4t3lo2ges_l2l3ishprof5it1s2tamp","8":"lead6er_url5ing_ces5si5bch5a5nis1le1noidlith1o5g_chill5ilar5ce1nym5e5trych5inessation5arload4ed_load6er_la4c3i5elth5i2lyneg5ativ1lunk3erwrit6er_wrap3arotrav5es51ke6linga5rameteman3u1scmar1gin1ap5illar5tisticamedio6c1me3gran3i1tesima3mi3da5bves1titemil2l1agv1er1eigmi6n3is_1verely_e4q3ui3s5tabolizg5rapher5graphicmo5e2lasinfra1s2mon4ey1lim3ped3amo4no1enab5o5liz_cor5nermoth4et2m1ou3sinm5shack2ppo5sitemul2ti5uab5it5abimenta5rignit1ernato5mizhypo1thani5ficatuad1ratu4n5i4an_ho6r1ic_ua3drati5nologishite3sidin5dling_trib5utin5glingnom5e1non1o1mistmpos5itenon1i4so_re5stattro1p2istrof4ic_g2norespgnet1ism5glo5binlem5aticflow2er_fla1g6elntrol5lifit5ted_treach1etra1versl5i5ticso3mecha6_for5mer_de5rivati2n3o1me3spac6i2t3i4an_thy4l1antho1k2er_eq5ui5to4s3phertha4l1amt3ess2es3ter1geiou3ba3dotele1r6ooxi6d1iceli2t1isonspir5apar4a1leed1ulingea4n3iesoc5ratiztch3i1er_kil2n3ipi2c1a3dpli2c1abt6ap6athdrom3e5d_le6icesdrif2t1a_me4ga1l1prema3cdren1a5lpres2plipro2cess_met4ala3do5word1syth3i2_non1e2m_post1ampto3mat4rec5ompepu5bes5cstrib5utqu6a3si31stor1ab_sem6is4star3tliqui3v4arr1abolic_sph6in1de5clar12d3aloneradi1o6gs3qui3tosports3wsports3cra5n2hascro5e2cor3bin1gespokes5wspi2c1il_te3legrcroc1o1d_un3at5t_dictio5cat1a1s2buss4ingbus6i2esbus6i2erbo2t1u1lro5e2las1s2pacinb1i3tivema5rine_r3pau5li_un5err5r5ev5er__vi2c3arback2er_ma5chinesi5resid5losophyan3ti1n2sca6p1ersca2t1olar2rangesep3temb1sci2uttse3mes1tar3che5tsem1a1ph","9":"re4t1ribuuto5maticl3chil6d1a4pe5able1lec3ta6bas5ymptotyes5ter1yl5mo3nell5losophizlo1bot1o1c5laratioba6r1onierse1rad1iro5epide1co6ph1o3nscrap4er_rec5t6angre2c3i1prlai6n3ess1lum5bia_3lyg1a1miec5ificatef5i5nites2s3i4an_1ki5neticjapan1e2smed3i3cinirre6v3ocde2c5linao3les3termil5li5listrat1a1gquain2t1eep5etitiostu1pi4d1v1oir5du1su2per1e6_mi1s4ers3di1methy_mim5i2c1i5nitely_5maph1ro15moc1ra1tmoro6n5isdu1op1o1l_ko6r1te1n3ar4chs_phi2l3ant_ga4s1om1teach4er_parag6ra4o6v3i4an_oth3e1o1sn3ch2es1to5tes3toro5test1eror5tively5nop5o5liha2p3ar5rttrib1ut1_eth1y6l1e2r3i4an_5nop1oly_graph5er_5eu2clid1o1lo3n4omtrai3tor1_ratio5na5mocratiz_rav5en1o","10":"se1mi6t5ic3tro1le1um5sa3par5iloli3gop1o1am1en3ta5bath3er1o1s3slova1kia3s2og1a1myo3no2t1o3nc2tro3me6c1cu2r1ance5noc3er1osth1o5gen1ih3i5pel1a4nfi6n3ites_ever5si5bs2s1a3chu1d1ri3pleg5_ta5pes1trproc3i3ty_s5sign5a3b3rab1o1loiitin5er5arwaste3w6a2mi1n2ut1erde3fin3itiquin5tes5svi1vip3a3r","11":"pseu3d6o3f2s2t1ant5shimi1n2ut1estpseu3d6o3d25tab1o1lismpo3lyph1onophi5lat1e3ltravers3a3bschro1ding12g1o4n3i1zat1ro1pol3it3trop1o5lis3trop1o5lesle3g6en2dreeth1y6l1eneor4tho3ni4t","12":"3ra4m5e1triz1e6p3i3neph1"},"x":""};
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
/* Good Rag engine for the browser: the Auto Rag core (rag-core) driven by a level of refinement,
   the same RAG.levels the InDesign script uses. Uses the runtime's canvas measuring, DOM
   calibration, <span class="ar-br"> line ends and per-line tracking correction.

   settings (all optional):
     level        'natural' | 'meticulous'   (default meticulous)
     track        0..20   tracking allowance, +- InDesign units (1/1000 em). Default: the level's
     softBreaks   true    may move a word down with a soft line break
     wordSpacing  true    may adjust word spacing subtly
     hyph         false   may hyphenate (only to close a real hole, never capitalised words)

   The designer's process, as the solver runs it: it looks at every possible line break in the
   paragraph at once (dynamic programming over the whole paragraph, so every change is judged by
   its effect on all the lines after it), and for each line asks whether tightening inside the
   allowance pulls the next word up, whether a soft break pushing a word down reads better, and
   how far a short line may loosen. Lines inside the level's free band keep their natural spacing.
*/
var GoodRagEngine = (function () {
  var AR = AutoRag;
  var DEFAULTS = { level: 'meticulous', track: 20, softBreaks: true, wordSpacing: true, hyph: false, hand: [] };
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
     pick (optional): the edge to use, 0 to EDGES, when the whole column has agreed on one. */
  var STEP = 0.4, FLUSH = 150, REACH = 4, DEEP = 1200, PAIR = 400, SWING = 600, EASY = 0.5, FINE = 2, COMPOUND = 200, INWORD = 400, PARTED = 1500, EDGES = 16;                                    // the step is in ems: enough to see, too little to look ragged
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
      for (var g = 0; g <= EDGES; g++) { ends[g] = Object.assign({}, falls, { e: g }); costs[g] = g * g * 1.5; }      // its column may agree on any edge: its lines stay
      return { best: ends[0], ends: ends, costs: costs };
    }
    for (var e = 0; e <= EDGES; e++) {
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
      var adj = { intensity: lv.intensity, em: parseFloat(f.size), chars: chars, words: lv.words, letters: lv.letters, hy: tk.hy, hyW: hyW };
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
        if (!bare) { var hy = document.createElement('span'); hy.className = 'ar-hy'; n.parentNode.insertBefore(hy, rest); }
        n.parentNode.insertBefore(AR._lineEnd(el), rest);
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
        else if (n.nodeName === 'BR') out += '\n';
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
    var brs = [].slice.call(el.querySelectorAll('br')); if (!brs.length) return null;
    var parts = ['']; (function walk(n) { for (n = n.firstChild; n; n = n.nextSibling) { if (n.nodeName === 'BR') parts.push(''); else if (n.nodeType === 3) parts[parts.length - 1] += n.data; else walk(n); } })(el);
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
        if (n.nodeType !== 1) continue;
        if (n.nodeName === 'BR') { o.ends.push(n); continue; }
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
    for (var e = 0; e <= EDGES; e++) {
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
    c.querySelectorAll('.ar-br').forEach(function (b) { b.parentNode.replaceChild(document.createElement('br'), b); });
    c.querySelectorAll('.ar-hy').forEach(function (h) { h.parentNode.replaceChild(document.createTextNode('-'), h); });
    return c.innerHTML;
  }
  function exportCSS(S) { return '/* Good Rag settings */\n' + JSON.stringify(norm(S), null, 2); }

  // the allowance is lopsided: lines may tighten by all of it but open up by only a share
  function openShare(level, k) { var L = RAG.levels[level] || RAG.levels.natural; return (k === 'space' ? L.words[1] / -L.words[0] : 1) * L.loosen; }

  return { ragsLeft: function (el) { return AR._ragsLeft(getComputedStyle(el)); }, isList: isList, holdsList: holdsList, wordCount: wordCount, lastWord: function (s, el) { var p = tokens(s, {}, langOf(el)).pieces; return p[p.length - 1] || ''; }, openShare: openShare, defaults: DEFAULTS, levels: LEVELS, defaultsFor: defaultsFor, levelTrack: levelTrack, levelSpace: levelSpace,
    ragWith: ragWith, restore: restore, release: release, offsetOf: offsetOf, selectRange: selectRange, plan: plan, optimize: optimize, settle: settle, settleAt: settleAt, before: before, lineBoxes: lineBoxes,
    measureLines: measureLines, exportHTML: exportHTML, exportCSS: exportCSS, norm: norm, original: original, handLines: handLines, handWidth: handWidth, fontFor: fontFor, textOf: textOf, flowText: flowText, flow: flow };
})();
window.AutoRag = AutoRag;
/* Good Rag on a page: what goodrag.js does for readers. Elements with data-good-rag='{...}' are registered, set once
   the fonts are in, and set again when their column changes. The panel (goodrag-panel.js) is not part of it: it is
   loaded when asked for, builds on this registry, and takes over the paragraphs already here instead of setting them again. */
(function () {
  var E = GoodRagEngine, REG = [], me = document.currentScript;      // read now: it is null once this script has run
  function entryOf(el) { for (var i = 0; i < REG.length; i++) if (REG[i].el === el) return REG[i]; return null; }
  // filled in by the panel when it loads: hold (showing the original page), set (the paragraph it is editing),
  // adopt (tuning saved in dev mode), changed and gone (to keep its list up to date)
  var panel = {};

  /* Every paragraph Good Rag has set is set again when its column changes: a new width, a new type size at a
     breakpoint, a font that arrives late. It happens before the page is painted, so old breaks never show in a new column. */
  var lastW = new WeakMap(), watched = [];
  function shape(el) { var c = getComputedStyle(el), p = el.parentElement; return [el.clientWidth, p && el.__goodrag && el.__goodrag.S.width ? p.clientWidth + '/' + (innerWidth > 820) : '', c.fontSize, c.fontFamily, c.fontWeight, c.letterSpacing, c.textAlign].join('|'); }
  function reset(el, force) {
    if (panel.hold && panel.hold()) return;
    if (!el.isConnected || !el.clientWidth) return;
    var k = shape(el); if (!force && lastW.get(el) === k) return;
    var en = entryOf(el);
    if (!el.__grOff && !(panel.set && panel.set(el))) {
      if (en) E.ragWith(el, en.S);
      else if (el.__goodrag) E.ragWith(el, el.__goodrag.S);
    }
    lastW.set(el, shape(el));
  }
  var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (en) { en.forEach(function (x) { reset(x.target); }); }) : null;
  function watch(el) { if (watched.indexOf(el) < 0) watched.push(el); if (ro) ro.observe(el); }
  function all(force) { watched = watched.filter(function (el) { return el.isConnected; }); watched.forEach(function (el) { reset(el, force); }); }
  addEventListener('resize', function () { all(); });
  addEventListener('beforeprint', function () { all(); });
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', function () { all(true); });

  function whenReady(fn) { (document.fonts ? document.fonts.ready : Promise.resolve()).then(fn); }
  function attrSettings(el) { try { return JSON.parse(el.getAttribute('data-good-rag') || '{}'); } catch (e) { return {}; } }

  // Declare a paragraph in code. In dev, values tuned in the panel override the code values
  // (kept in localStorage per name) until you copy them back. Returns an unregister function.
  function register(el, name, code, kind) {
    var en = entryOf(el);
    name = name || el.getAttribute('data-good-rag-name') || el.id || el.textContent.replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ').slice(0, 40);
    code = E.norm(code || {});
    if (!en) { en = { el: el, name: name, code: code, kind: kind || 'js', S: code }; REG.push(en); }
    else { en.name = name; en.code = code; en.kind = kind || en.kind; en.S = code; }
    if (panel.adopt) panel.adopt(en);
    lastW.set(el, shape(el));                                    // not before the fonts are in, and then once
    whenReady(function () { if (entryOf(el)) { if (el.clientWidth) reset(el, true); else lastW.delete(el); } });
    watch(el);
    if (panel.changed) panel.changed();
    return function () {
      var i = REG.indexOf(en); if (i >= 0) REG.splice(i, 1);
      if (ro) ro.unobserve(el); watched = watched.filter(function (x) { return x !== el; });
      if (panel.gone) panel.gone(el);
    };
  }

  // data-dev on the script tag, or ?goodrag in the address, opens the panel: goodrag-panel.js, from beside this file
  var want = !!(me && me.hasAttribute('data-dev')) || /[?&]goodrag\b/.test(location.search);
  function auto() {
    var els = document.querySelectorAll('[data-good-rag]');
    for (var i = 0; i < els.length; i++) if (!entryOf(els[i])) register(els[i], null, attrSettings(els[i]), 'html');
    if (!want) return;
    if (api.dev) { api.dev(); return; }
    page.pending = true;                                         // the panel opens itself when it arrives
    // beside this file: data-dev is on its own tag; ?goodrag only when this is goodrag.js, not a bundle it was built into
    var src = me && me.src && (me.hasAttribute('data-dev') || /goodrag[^\/]*\.js([?#]|$)/i.test(me.src)) ? me.src : '';
    Promise.resolve().then(function () {                         // unless it came in the same file (the extension)
      if (!page.pending || api.dev || !src) return;
      var s = document.createElement('script'); s.src = new URL('goodrag-panel.js', src).href;
      document.head.appendChild(s);
    });
  }
  var api = { register: register, list: function () { return REG.map(function (en) { return { name: en.name, el: en.el, settings: en.S, code: en.code }; }); },
    apply: function (el, s) { var r = E.ragWith(el, s || {}); if (r) { el.__grOff = false; watch(el); } return r; }, restore: E.restore, engine: E };
  // for the panel only
  var page = { REG: REG, entryOf: entryOf, watch: watch, watched: function () { return watched; }, panel: panel, pending: false };
  Object.defineProperty(api, '_page', { value: page });
  window.GoodRag = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
  else auto();
})();
})();
if(typeof module==='object'&&module.exports)module.exports=typeof window!=='undefined'?window.GoodRag:{};
(function(){var G=typeof window!=='undefined'&&window.GoodRag;if(!G||!G._page||G.open)return;
var GoodRagEngine=G.engine,AutoRag=window.AutoRag;
/* Red Pen Notes (by Jean), only the letters the marks use */
var PEN_FONT = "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";
/* Good Rag page check: reads every paragraph on the page (never changes it), keeps the ones Good Rag can
   clearly improve, and marks them in red pen: a line down a poor rag, a note beside a widow (a last line of one word). */
var GoodRagCheck = (function () {
  var E = GoodRagEngine, AR = AutoRag, NS = 'http://www.w3.org/2000/svg';
  var SKIP = 'nav,pre,code,kbd,textarea,input,select,button,svg,math,[contenteditable=""],[contenteditable=true],[data-good-rag-ui],[data-good-rag-check=off]';
  var MAX_ITEMS = 300, MAX_WORDS = 600;
  /* a rag is poor when its lines end over more than 8% of the measure, or 2 letters' height in a wide column, where
     the eye sees the gap and not the share. Worth a mark only when Good Rag would clearly bring that down */
  var SPREAD = 8, EMS = 2, GAIN = 0.75;
  function limit(em, W) { return Math.min(SPREAD, EMS * em / W * 100); }

  function rms(ws, W) {
    var hi = Math.max.apply(null, ws), s = 0;
    ws.forEach(function (w) { s += Math.pow((hi - w) / W * 100, 2); });
    return { rms: Math.sqrt(s / ws.length), spread: (hi - Math.min.apply(null, ws)) / W * 100 };
  }
  function lastWordWidth(el) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, last = null;
    while ((n = w.nextNode())) if (/\S/.test(n.data)) last = n;
    if (!last) return 0;
    var word = E.lastWord(last.data, el), at = last.data.lastIndexOf(word), r = document.createRange();
    r.setStart(last, at); r.setEnd(last, at + word.length);
    return r.getBoundingClientRect().width;
  }
  function eligible(el) {
    if (E.isList(el) || el.closest(SKIP) || el.querySelector('video,canvas,input,select,textarea,iframe')) return false;
    var cs = getComputedStyle(el), a = cs.textAlign;
    if (!AR._ragsLeft(cs) && !(cs.direction === 'rtl' ? /left$|^end$/ : /left$|^start$|^-webkit-auto$/).test(a)) return false;
    if ((cs.whiteSpace.indexOf('normal') < 0 && (/nowrap|^pre$/.test(cs.whiteSpace) || /\n/.test(el.textContent.trim()))) || cs.visibility === 'hidden') return false;
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 2) return false;     // cut short: its last line is not the last
    if (cs.writingMode && cs.writingMode !== 'horizontal-tb') return false;
    if (parseFloat(cs.columnCount) > 1) return false;
    return true;
  }
  // the best Good Rag can do for a paragraph someone has already set: its own level and width, nothing set by hand
  function best(G) { var T = E.norm({ level: G.S.level }); if (G.S.width) { T.width = G.S.width; T.past = G.S.past; } return T; }
  // what is wrong with one paragraph, or null. G: how Good Rag has set it, when it has. Then the lines are judged as they
  // stand, so a paragraph made worse by hand is marked too, unless it is already as good as it gets
  function inspect(el, S, G) {
    if (G) { S = best(G); if (!G.plan || JSON.stringify(E.norm(G.S)) === JSON.stringify(S)) return null; }
    var fl = G ? { text: E.flowText(el).text, icons: E.flow(el).icons, ends: el.__grEnds || [] } : E.handLines(el) ? { text: E.textOf(el), icons: [], ends: [] } : E.flowText(el), text = fl.text, words = E.wordCount(text);
    if (words < 8 || words > MAX_WORDS || !eligible(el)) return null;
    var f = E.fontFor(el, G ? (G.S.width > 0 ? 0 : el.__grHand) : E.handWidth(el, E.handLines(el))), W = f.width; if (!(W > 80)) return null;
    f.icons = fl.icons; f.ends = fl.ends;
    var L = E.lineBoxes(el); if (L.length < 2) return null;
    // a line that stops at a set line break is a last line too: its length says nothing about the rag
    var stops = fl.ends.length && !G ? E.flow(el).ends.map(function (b) { var r = b.getBoundingClientRect(); return (r.top + r.bottom) / 2; }) : [];
    var body = L.slice(0, -1).filter(function (l, i) { if (G) { var gl = G.plan.r.lines[i]; return !gl || G.plan.hardIdx.indexOf(gl[1] - 1) < 0; } return !stops.some(function (y) { return y > l.top && y < l.bottom; }); }).map(function (l) { return l.width; }), last = L[L.length - 1];
    var lone = last.width - f.indent <= lastWordWidth(el) + 1.5, now = body.length > 1 ? rms(body, W) : { rms: 0, spread: 0 }, poor = now.spread >= limit(parseFloat(f.size), W);
    if (!lone && !poor) return null;
    var p = E.plan(el, S, f, text, 1); if (!p || p.r.fit.length < 2) return null;
    var set = p.r.fit.filter(function (x, i) { return i < p.r.fit.length - 1 && p.hardIdx.indexOf(p.r.lines[i][1] - 1) < 0; }).map(function (x) { return x.Leff; });
    var then = set.length ? rms(set, W) : { rms: 0 }, lr = p.r.lines[p.r.lines.length - 1];
    poor = poor && then.rms <= now.rms * GAIN;
    lone = lone && lr[1] - lr[0] > 1;
    if (!poor && !lone) return null;
    var b = el.getBoundingClientRect();
    return { el: el, set: !!G, gr: G || null, w: el.clientWidth, poor: poor, widow: lone, left: E.ragsLeft(el), em: parseFloat(f.size), ink: light(getComputedStyle(el).color) ? '#ff7466' : '#b20707',
      lines: L.map(function (l) { return { l: l.left - b.left, r: l.right - b.left, t: l.top - b.top, b: l.bottom - b.top }; }) };
  }
  function light(c) { var m = c.match(/[\d.]+/g); return !!m && m.length > 2 && m[0] * 0.3 + m[1] * 0.59 + m[2] * 0.11 > 150; }

  // the hero's rag line: straight beside each line, an S-curve where one line gives way to the next
  function ragPath(it) {
    var o = it.em * 0.42, L = it.lines.slice(0, -1), x = function (i) { return (it.left ? L[i].l - o : L[i].r + o).toFixed(1); };       // a left rag is drawn down the left
    var d = 'M' + x(0) + ' ' + (L[0].t + (L[0].b - L[0].t) * 0.2).toFixed(1);
    for (var i = 1; i < L.length; i++) {
      var y = (L[i - 1].b + L[i].t) / 2, k = (L[i].b - L[i - 1].b) * 0.34;
      d += 'L' + x(i - 1) + ' ' + (y - k).toFixed(1) + 'C' + x(i - 1) + ' ' + y.toFixed(1) + ' ' + x(i) + ' ' + y.toFixed(1) + ' ' + x(i) + ' ' + (y + k).toFixed(1);
    }
    var e = L[L.length - 1];
    return d + 'L' + x(L.length - 1) + ' ' + (e.b - (e.b - e.t) * 0.15).toFixed(1);
  }
  function svg(tag, at) { var n = document.createElementNS(NS, tag); for (var k in at) n.setAttribute(k, at[k]); return n; }
  function note(it, x, y, word) {
    var fs = Math.max(12, Math.min(20, it.em * 1.02)), g = svg('g', { transform: 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(-4)', 'class': 'nt' });
    var t = svg('text', { 'font-size': fs.toFixed(1), fill: it.ink }); t.textContent = '← ' + word; g.appendChild(t);
    if (it.left) {                                           // the same arrow turned round, after the word
      var ar = svg('text', { 'font-size': fs.toFixed(1), fill: it.ink, transform: 'scale(-1 1)' }); ar.textContent = '←'; g.appendChild(ar);
      t.textContent = word; t.setAttribute('text-anchor', 'end'); t.setAttribute('x', (-fs * 1.15).toFixed(1));
    }
    return g;
  }
  function draw(it, room) {
    var s = svg('svg', { 'class': 'mk', width: 1, height: 1 });
    if (it.poor) s.appendChild(svg('path', { d: ragPath(it), pathLength: 1, fill: 'none', stroke: it.ink, 'stroke-width': Math.max(1.2, it.em * 0.095).toFixed(2), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    var last = it.lines[it.lines.length - 1];
    if (it.widow) s.appendChild(note(it, it.left ? last.l - it.em * 0.55 : last.r + it.em * 0.55, last.b - (last.b - last.t) * 0.2, 'Widow'));
    else if (room >= it.em * 6.5) {                          // only where nothing sits beside it
      var body = it.lines.slice(0, -1), top = body.reduce(function (a, l) { return (it.left ? l.l < a.l : l.r > a.r) ? l : a; });
      s.appendChild(note(it, it.left ? top.l - it.em * 1.4 : top.r + it.em * 1.4, (top.t + top.b) / 2 + it.em * 0.3, 'Poor rag'));
    }
    return s;
  }

  /* o: root (shadow root for the marks), candidate(el), room(el), seen(el), fixed(el), settings(), change() */
  function start(o) {
    var items = [], known = new WeakMap(), sets = new WeakMap(), layer = document.createElement('div'), dead = false, busy = false, again = false, frame = 0, timer = 0;
    layer.className = 'marks'; o.root.insertBefore(layer, o.root.firstChild);
    // anything that moves a line end: edited copy, a new typeface or size, another width
    var key = function (el) { var c = getComputedStyle(el); return [el.clientWidth, c.fontFamily, c.fontSize, c.fontWeight, c.letterSpacing, c.wordSpacing, c.lineHeight, c.textAlign, c.color, el.textContent].join('|'); };
    var drop = function (it) { if (it.svg) it.svg.remove(); var i = items.indexOf(it); if (i >= 0) items.splice(i, 1); };

    var live = function (it) { return it.el.isConnected && it.set === o.fixed(it.el); };      // an item speaks for one state: the original, or as set

    function consider(el) {
      var G = el.__goodrag && !el.__grOff ? el.__goodrag : null;
      if (G && !o.fixed(el)) return;                         // showing the original for a moment
      /* once a paragraph is set it re-sets itself at every width, so it is never marked again */
      if (G) { items.filter(function (x) { return x.el === el; }).forEach(drop); return; }
      else { var k = key(el); if (known.get(el) === k) return; known.set(el, k); }
      items.filter(function (x) { return x.el === el && x.set === !!G; }).forEach(drop);      // the mark for the original waits for "before" and reset
      if (items.length >= MAX_ITEMS) return;
      var it = null; try { it = inspect(el, o.settings(), G); } catch (e) {}
      if (!it) return;
      if (G || !el.closest('[data-good-rag-marks=own]')) {      // a page that draws its own marks only has them for its original lines
        it.svg = draw(it, o.room(el, it.left)); layer.appendChild(it.svg); }
      items.push(it);
    }
    // in slices of a few ms, so a long article never stutters
    function scan() {
      if (dead) return; if (busy) { again = true; return; }
      busy = true;
      var tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), els = new Set();
      (function slice() {
        if (dead) return;
        var t0 = performance.now(), n;
        while (performance.now() - t0 < 8) {
          n = tw.nextNode();
          if (!n) {
            items.slice().forEach(function (it) { if (it.el.isConnected) consider(it.el); else drop(it); });   // also the ones now too short to be found above
            items.sort(function (a, b) { return a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1; });
            busy = false; o.change(); if (again) { again = false; later(); } return;
          }
          if (n.data.length < 12 || !n.parentElement) continue;
          var c = o.candidate(n.parentElement); if (c && !els.has(c)) { els.add(c); consider(c); }
        }
        setTimeout(slice, 0);
      })();
    }
    function later() { if (!timer) timer = setTimeout(function () { timer = 0; scan(); }, 600); }   // at most every 600 ms, however busy the page
    var mo = new MutationObserver(later); mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });   // hot reload edits text, classes and stylesheets in place
    // and what only shows later: a section scrolled to, a tab or accordion opened, an entrance that has finished
    var EV = ['resize', 'transitionend', 'animationend', 'toggle', 'click'], calm = 0, scrolled = function () { clearTimeout(calm); calm = setTimeout(later, 250); };
    EV.forEach(function (e) { addEventListener(e, later, true); }); addEventListener('scroll', scrolled, true);
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(scan);

    return {
      pending: function () { return items.filter(live); },
      has: function (el) { return items.some(function (it) { return it.el === el && live(it); }); },
      wrong: function (el) { return items.some(function (it) { return it.el === el && it.set && live(it); }); },      // set, and still bad
      busy: function () { return busy; },
      forget: function (el, set) { items.filter(function (x) { return x.el === el && (!set || x.set); }).forEach(drop); },
      // marks live in page coordinates, so they scroll with the page; this only corrects them when something moves
      tick: function () {
        frame++;
        var base = layer.getBoundingClientRect(), stale = false;
        items.forEach(function (it, i) {
          if (!it.svg) return;
          var r = it.el.getBoundingClientRect(), hide = !r.width || !live(it) || (it.set && it.el.__goodrag !== it.gr);      // set again since: the scan redraws it
          if (!hide && (frame + i) % 20 === 0) it.off = r.bottom > 0 && r.top < innerHeight && !o.seen(it.el);
          if (!hide && Math.abs(it.el.clientWidth - it.w) > 1) { hide = true; stale = true; }
          var at = hide || it.off ? '' : (r.left - base.left).toFixed(1) + 'px,' + (r.top - base.top).toFixed(1) + 'px';
          if (at === it.at) return; it.at = at;
          it.svg.style.display = at ? '' : 'none'; if (at) it.svg.style.transform = 'translate(' + at + ')';
        });
        if (stale && frame % 30 === 0) later();
      },
      stop: function () { dead = true; mo.disconnect(); clearTimeout(timer); clearTimeout(calm); EV.forEach(function (e) { removeEventListener(e, later, true); }); removeEventListener('scroll', scrolled, true); layer.remove(); }
    };
  }
  return { start: start, inspect: inspect, best: best };
})();
/* Good Rag floating panel. Lives in a Shadow DOM so the host page's CSS never reaches it,
   and it never styles the host page (except the paragraph being ragged).
   GoodRag.open() / close() / dev(). Loaded after goodrag.js (page.js), whose registry and resizing it builds on:
   the paragraphs page.js has registered are taken over, not set again. */
(function () {
  var E = GoodRagEngine;
  var host = null, root = null, overlay = null, current = null, picking = false, S = E.norm({}), touched = [], group = [], groupOv = [];
  var showing = 'after', raf = 0, lastStats = null, orig = null;
  // the eye: every paragraph Good Rag set on this page goes back to how it was, then all come back
  function pageOriginal(on) {
    if (on) {
      var els = P.watched().concat(touched, group, current ? [current] : []).filter(function (el, i, a) { return a.indexOf(el) === i && el.isConnected && el.__goodrag && !el.__grOff; });
      if (!els.length) { toast('Nothing changed on this page yet'); return; }
      orig = els; showing = 'before';
      els.forEach(function (el) { E.restore(el); });
    } else if (orig) {
      var back = orig; orig = null; showing = 'after';
      back.forEach(function (el) { if (el === current) return; var en = entryOf(el); E.ragWith(el, en ? en.S : el.__goodrag.S); });
      if (current) run();
    }
    sync();
  }
  // registry: paragraphs declared in code (data-good-rag, useGoodRag, GoodRag.register), like DialKit's panels
  var api = window.GoodRag, P = api._page, REG = P.REG, entryOf = P.entryOf, watch = P.watch, devMode = false;
  var store = { get: function (k) { try { return JSON.parse(localStorage.getItem('good-rag:' + k)); } catch (e) { return null; } },
    set: function (k, v) { try { v ? localStorage.setItem('good-rag:' + k, JSON.stringify(v)) : localStorage.removeItem('good-rag:' + k); } catch (e) {} } };
  // only what differs from the level's own defaults (the level itself when it is not the default)
  function diff(S) {
    var d = E.defaultsFor(S.level), o = {};
    if (S.level !== E.defaults.level) o.level = S.level;
    for (var k in d) if (k !== 'level' && JSON.stringify(S[k]) !== JSON.stringify(d[k])) o[k] = S[k];
    ['width', 'past', 'at'].forEach(function (k) { if (S[k]) o[k] = S[k]; });
    return o;
  }
  function same(a, b) { return JSON.stringify(E.norm(a)) === JSON.stringify(E.norm(b)); }

  var CSS = '\
:host{all:initial;--k:1}\
@supports (corner-shape:squircle){:host{--k:1.6}*,*::before,*::after{corner-shape:squircle}.panel.mini,.sw,.sw::after,.item b,.sym i,.pin span::before{corner-shape:round!important}}\
button:focus-visible{outline:1.5px solid #8b8b88;outline-offset:1px}\
*{box-sizing:border-box;margin:0;padding:0}\
.panel{position:fixed;z-index:2147483646;width:min(276px,calc(100vw - 16px));background:#fff;color:#0e0e0e;border-radius:calc(14px*var(--k));\
 box-shadow:0 0 0 1px rgba(14,14,14,.08),0 12px 36px rgba(0,0,0,.14);font:12px/1.3 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",Helvetica,Arial,sans-serif;\
 -webkit-font-smoothing:antialiased;user-select:none;overflow:hidden}\
.head{display:flex;align-items:center;gap:8px;height:40px;padding:0 8px 0 14px;cursor:grab;border-bottom:1px solid #f0f0f0}\
.head:active{cursor:grabbing}\
.title{flex:1;font-weight:600;letter-spacing:-.01em;font-size:13px}\
.ib{width:26px;height:26px;border:0;border-radius:calc(7px*var(--k));background:none;color:#8b8b88;cursor:pointer;display:grid;place-items:center;font:inherit;font-size:15px}\
.ib:hover{background:#f3f3f3;color:#0e0e0e}\
.ib.txt{width:auto;padding:0 6px;font:inherit;font-size:12px;color:#8b8b88}.ib.txt:hover{color:#0e0e0e}\
.ib{position:relative;outline:0;flex:none}.ib:focus-visible{box-shadow:0 0 0 2px #e6e6e6}\
.fhrow{display:flex;align-items:center;gap:2px;margin:-4px -6px -4px 0}.fhrow .fh{flex:1}\
.ib.on{background:#e6e6e6;color:#0e0e0e}\
#ba.on{background:none;color:#0e0e0e}#ba:hover{background:#f3f3f3}#ba .off{display:none}#ba.on .on{display:none}#ba.on .off{display:block}\
.ib[data-tip]:hover::after{content:attr(data-tip);position:absolute;top:calc(100% + 6px);right:0;background:#0e0e0e;color:#fff;font-size:11px;font-weight:400;line-height:1;padding:5px 7px;border-radius:calc(5px*var(--k));white-space:nowrap;pointer-events:none;z-index:2}\
.head{overflow:visible}.panel{overflow:visible}.body{border-radius:0 0 calc(14px*var(--k)) calc(14px*var(--k))}\
.body{padding:12px 14px 14px;display:grid;grid-template-columns:minmax(0,1fr);gap:12px;max-height:calc(100vh - 80px);overflow:auto;scrollbar-width:none;overscroll-behavior:contain}.body::-webkit-scrollbar{display:none}\
.target{display:flex;align-items:center;gap:8px}\
.tinfo{flex:1;min-width:0;color:#8b8b88;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\
.tinfo b{color:#0e0e0e;font-weight:500}\
.btn{height:28px;padding:0 8px;min-width:0;overflow:hidden;text-overflow:ellipsis;border:0;border-radius:calc(7px*var(--k));background:#f1f1f1;color:#0e0e0e;font:inherit;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s}\
.btn:hover{background:#e2e2e2;color:#0e0e0e}\
.btn.dark{background:#0e0e0e;color:#fff}.btn.dark:hover{background:#3a3a3a;color:#fff}\
.btn.on{background:#0e0e0e;color:#fff}\
.row{display:grid;gap:6px}\
.lab{display:flex;justify-content:space-between;color:#555}\
.lab span:last-child{color:#0e0e0e;font-variant-numeric:tabular-nums}\
.row.sub{margin-top:-2px}\
.foot{display:flex;align-items:center;gap:2px}.foot .vsep{width:1px;height:16px;background:#e3e3e3;margin:0 5px}.foot .btn{flex:1;margin-left:6px}.foot .ib[data-tip]:hover::after{top:auto;bottom:calc(100% + 6px);left:0;right:auto}\
.scope{display:flex;justify-content:center;gap:14px;margin-bottom:-2px}\
.scope button{display:flex;align-items:center;gap:6px;border:0;background:none;padding:0;font:inherit;font-size:12px;color:#8b8b88;cursor:pointer}\
.scope button::before{content:"";width:12px;height:12px;border-radius:3px;border:1px solid #c9c9c6;background:#fff;box-sizing:border-box}\
.scope button[aria-pressed=true]{color:#0e0e0e}\
.scope button[aria-pressed=true]::before{border-color:#0e0e0e;background:#0e0e0e url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27white%27 stroke-width=%273.5%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M20 6 9 17l-5-5%27/%3E%3C/svg%3E") center/10px no-repeat}\
.sym{position:relative;height:20px;cursor:ew-resize;touch-action:none;--k:.5;--kr:.5}\
.sym::before,.sym::after{content:"";position:absolute;top:9px;height:2px;border-radius:1px}\
.sym::before{left:0;right:0;background:#e6e6e4}\
.sym::after{left:calc(50% - var(--k)*(50% - 3.5px));right:calc(50% - var(--kr)*(50% - 3.5px));background:#0e0e0e}\
.sym i{position:absolute;z-index:1;top:4px;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:#0e0e0e;box-shadow:0 0 0 2px #fff;transition:transform .15s}\
.sym i.a{left:calc(50% - var(--k)*(50% - 3.5px))}.sym i.b{left:calc(50% + var(--kr)*(50% - 3.5px))}\
.sym i.z{left:50%;width:2px;height:8px;margin-left:-1px;top:6px;border-radius:1px;box-shadow:none;background:#0e0e0e;z-index:0}\
.sym:not(.drag)::after{transition:left .2s cubic-bezier(.2,.9,.25,1),right .2s cubic-bezier(.2,.9,.25,1)}\
.sym:not(.drag) i{transition:left .2s cubic-bezier(.2,.9,.25,1),transform .15s}\
.sym:hover i.a,.sym:hover i.b,.sym.drag i.a,.sym.drag i.b{transform:scale(1.3)}\
.sym input{position:absolute;inset:0;opacity:0;pointer-events:none}\
.sym:has(input:focus-visible) i:not(.z){box-shadow:0 0 0 2px #fff,0 0 0 3.5px #8b8b88}\
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:22px;background:none;cursor:pointer;--p:50%}\
.tslide{position:relative;height:24px;cursor:ew-resize;touch-action:none}\
.tslide canvas{position:absolute;inset:0;width:100%;height:100%;display:block}\
.tslide input{position:absolute;inset:0;opacity:0;pointer-events:none}\
.tslide canvas{border-radius:3px}\
.tslide .pin{position:absolute;bottom:calc(50% + 4px);width:28px;margin-left:-14px;display:flex;flex-direction:column;align-items:center;pointer-events:none;opacity:0;transform:translateY(4px) scale(.6);transform-origin:50% 100%;transition:opacity .15s,transform .15s}\
.tslide .pin span{position:relative;display:grid;place-items:center;width:28px;height:28px;color:#fff;font-size:10px;font-weight:500;font-variant-numeric:tabular-nums;margin-bottom:6px}\
.tslide .pin span::before{content:"";position:absolute;inset:0;z-index:-1;background:#0e0e0e;border-radius:50% 50% 50% 0;transform:rotate(-45deg)}\
.tslide .pin{isolation:isolate}\
.tslide{overflow:visible}\
.tslide:hover .pin,.tslide.drag .pin,.tslide:has(input:focus-visible) .pin{opacity:1;transform:none}\
input[type=range]::-webkit-slider-runnable-track{corner-shape:squircle;height:22px;border-radius:calc(7px*var(--k));background:linear-gradient(90deg,#e2e2e2 var(--p),#f3f3f3 var(--p))}\
input[type=range]::-moz-range-track{corner-shape:squircle;height:22px;border-radius:calc(7px*var(--k));background:linear-gradient(90deg,#e2e2e2 var(--p),#f3f3f3 var(--p))}\
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:3px;height:14px;margin-top:4px;border-radius:2px;background:#0e0e0e}\
input[type=range]::-moz-range-thumb{width:3px;height:14px;border:0;border-radius:2px;background:#0e0e0e}\
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;background:#fafafa;border-radius:calc(9px*var(--k));padding:8px 10px}\
.stats div{display:grid;gap:2px}.stats small{color:#8b8b88;font-size:10.5px}.stats b{font-weight:500;font-variant-numeric:tabular-nums}\
.acts{display:grid;grid-template-columns:minmax(0,1fr) 28px;gap:6px}\
.exp{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}\
.sep{height:1px;background:#f0f0f0;margin:0 -14px}\
.hint{color:#8b8b88}\
.fold{display:grid}\
.fbw{overflow:visible}.fold.anim .fbw{overflow:hidden}\
.fbw>.fb{padding-top:10px}\
.fold.shut .fbw{display:none}\
.fh{display:flex;align-items:center;gap:6px;width:100%;border:0;background:none;padding:0;font:inherit;font-weight:500;color:#0e0e0e;cursor:pointer;text-align:left}\
.fh span{flex:1}.fh small{color:#8b8b88;font-weight:400}\
.fh i{font-style:normal;color:#555;transition:transform .2s;display:grid;place-items:center;width:16px;height:16px;margin-left:-2px}.fh:hover i{color:#0e0e0e}\
.fold.shut .fh i{transform:rotate(-90deg)}\
.fb{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}\
.tg small{display:none}\
.btn.icon{padding:0;display:grid;place-items:center}\
.btn.primary{background:#0e0e0e;color:#fff;height:32px;width:100%}.btn.primary:hover{background:#3a3a3a;color:#fff}\
.links{display:flex;gap:14px;justify-content:center}\
.lk{border:0;background:none;font:inherit;color:#8b8b88;cursor:pointer;padding:0}.lk:hover{color:#0e0e0e}\
.lk.agent{display:block;margin:8px auto 0;font-size:12px}\
.hand{display:flex;align-items:center;gap:8px;color:#555}.hand span{flex:1}\
.seltool{position:fixed;z-index:2147483646;display:flex;align-items:center;gap:2px;background:#0e0e0e;color:#fff;border-radius:calc(9px*var(--k));padding:3px;font:12px/1 -apple-system,BlinkMacSystemFont,Inter,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.18)}\
.seltool b{font-weight:400;color:#b9b9b6;padding:0 6px 0 7px}\
.seltool .mode{position:relative;display:flex;align-items:center}\
.seltool .mode::after{content:"";position:absolute;right:7px;top:50%;width:5px;height:5px;margin-top:-4px;border:solid #b9b9b6;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);pointer-events:none}\
.seltool select{appearance:none;-webkit-appearance:none;background:none;border:0;border-radius:calc(6px*var(--k));color:#b9b9b6;font:inherit;padding:5px 20px 5px 7px;cursor:pointer;outline:0}\
.seltool select:hover{background:#262626;color:#fff}\
.seltool select option{color:#0e0e0e}\
.seltool .brk,.seltool .hint{display:none}\
.seltool.mb [data-d],.seltool.mb output{display:none}\
.seltool.mb.one .brk{display:block;width:auto;padding:0 9px;font-size:12px}\
.seltool .brk.on{background:#fff;color:#0e0e0e}\
.seltool.nows [data-d],.seltool.nows output{display:none}\
.seltool.mb:not(.one) .hint,.seltool.nows .hint{display:block;font-style:normal;color:#8b8b88;padding:0 8px}\
.seltool output{min-width:30px;text-align:center;font-variant-numeric:tabular-nums}\
.seltool button{width:24px;height:24px;border:0;border-radius:calc(6px*var(--k));background:none;color:#fff;font:inherit;font-size:14px;cursor:pointer}\
.seltool button:hover{background:#3a3a3a;color:#fff}\
.seltool button.ok{display:grid;place-items:center;margin-left:4px;background:#e6e6e6;color:#0e0e0e}.seltool button.ok:hover{background:#d8d8d8;color:#0e0e0e}\
.note{color:#8b8b88;margin-top:-2px}\
.tg{display:flex;align-items:center;gap:10px;cursor:pointer}\
.tg div{flex:1;display:grid;gap:1px}.tg small{color:#8b8b88;font-size:10.5px}\
.sw{width:28px;height:16px;border-radius:8px;background:#e3e3e3;position:relative;transition:background .15s;flex:none}\
.sw::after{content:"";position:absolute;left:2px;top:2px;width:12px;height:12px;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s}\
.tg[aria-pressed=true] .sw{background:#0e0e0e}.tg[aria-pressed=true] .sw::after{transform:translateX(12px)}\
.lines{display:grid;gap:1px;max-height:180px;overflow:auto;margin:0 -6px}\
.ln{display:grid;grid-template-columns:14px 1fr 40px 40px;align-items:center;gap:6px;height:20px;padding:0 6px;border-radius:calc(5px*var(--k));font-variant-numeric:tabular-nums;color:#555;cursor:default}\
.ln:hover{background:#f3f3f3;color:#0e0e0e}\
.ln small{color:#b0b0ad;font-size:10px}\
.ln .bar{height:4px;border-radius:2px;background:#e3e3e3;position:relative}\
.ln .bar i{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:#0e0e0e}\
.ln span{text-align:center;font-size:11px}\
.ln.lh{height:16px;color:#8b8b88;font-size:10px;cursor:default}.ln.lh:hover{background:none;color:#8b8b88}.ln.lh span,.ln.lh small,.ln.lh b{font-size:10px;color:#8b8b88;font-weight:400}\
.legend{color:#8b8b88;font-size:10.5px;padding:0 6px}\
.ln b{font-weight:500;color:#0e0e0e;text-align:center}\
.ov.line{background:rgba(14,14,14,.07);outline:0}\
.list{display:grid;gap:2px;margin:-4px -6px 0}\
.item{display:flex;align-items:center;gap:8px;height:28px;padding:0 8px;border-radius:calc(7px*var(--k));cursor:pointer;color:#555}\
.item:hover{background:#f6f6f6;color:#0e0e0e}\
.item.on{background:#ededed;color:#0e0e0e}\
.item span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\
.item i{font-style:normal;color:#8b8b88;font-size:10.5px}\
.item b{width:6px;height:6px;border-radius:3px;background:#0e0e0e;visibility:hidden}\
.item.ed b{visibility:visible}\
.dis{opacity:.4;pointer-events:none}\
.panel.mini{width:44px;height:44px;border-radius:22px}\
.panel.mini .body,.panel.mini .head>*:not(.pill){display:none}\
.panel.mini .head{border:0;padding:0;justify-content:center;height:44px}\
/* circle to panel: an empty white shape does the growing, so nothing inside is ever laid out twice */\
.panel.morph{background:none!important;box-shadow:none!important;pointer-events:none}.skin{display:none}\
.morph .skin{display:block;position:absolute;right:0;top:0;z-index:-1;background:#fff;will-change:width,height;box-shadow:0 0 0 1px rgba(14,14,14,.07),0 1px 4px rgba(14,14,14,.05),inset 0 0 0 1.5px #fff;corner-shape:round!important}\
.skin .pill{display:flex;position:absolute;right:0;top:0}\
.pill{display:none;align-items:center;justify-content:center;width:44px;height:44px;flex:none}.pill svg{display:none;width:15px;height:15.8px;flex:none;fill:#9b9b9b}.pill i:empty+svg{display:block}\
/* something to fix: the count. Nothing to fix: the block, in quiet grey */\
.pill i{display:block;box-sizing:border-box;min-width:21px;height:21px;padding:0 4px;color:#b20707;font:400 13.5px/21px var(--title);font-style:normal;letter-spacing:-.02em;text-align:center;corner-shape:round!important}.pill i:empty{display:none}\
.pill{position:relative;isolation:isolate;overflow:hidden;border-radius:22px;corner-shape:round!important}\
.pill u{position:absolute;z-index:-1;inset:0;border-radius:22px;corner-shape:round!important;background:#f9e9e7;box-shadow:inset 0 0 0 1.5px #fff}.pill.none u{display:none}\
.title svg{display:block;height:.963em;width:auto;aspect-ratio:673.02/135.06;fill:#0e0e0e}.panel.mini .pill{display:flex}\
.toast{position:absolute;left:50%;top:calc(100% + 8px);transform:translate(-50%,-6px);background:#0e0e0e;color:#fff;border-radius:calc(7px*var(--k));padding:5px 9px;opacity:0;transition:.2s;pointer-events:none}\
.toast.show{opacity:1;transform:translate(-50%,0)}\
.toast.over{top:auto;bottom:calc(100% + 8px);transform:translate(-50%,6px)}.toast.over.show{transform:translate(-50%,0)}\
/* the hint sits just outside the panel, so it never covers a button */\
.toast.hint{bottom:auto;top:calc(100% + 8px);transform:translate(-50%,-6px);white-space:nowrap;padding:6px 11px;background:#fff;color:#6f6f6c;box-shadow:0 0 0 1px rgba(14,14,14,.06),0 1px 2px rgba(14,14,14,.03)}.toast.hint.over{top:auto;bottom:calc(100% + 8px);transform:translate(-50%,6px)}.toast.hint.show{transform:translate(-50%,0)}.panel.mini .toast,.panel.morph .toast{display:none}\
/* pointing at the round button says what it does */\
.tipo{display:none;position:absolute;right:calc(100% + 8px);top:50%;white-space:nowrap;pointer-events:none;font-size:13px;line-height:18px;letter-spacing:-.01em;padding:5px 10px;border-radius:calc(7px*var(--k));background:#fff;color:#0e0e0e;box-shadow:0 0 0 1px rgba(14,14,14,.06),0 1px 2px rgba(14,14,14,.03);opacity:0;transform:translate(5px,-50%);transition:opacity .18s,transform .28s cubic-bezier(.22,1,.36,1)}.tipo span{color:#b20707}.tipo.flip{right:auto;left:calc(100% + 8px);transform:translate(-5px,-50%)}\
.panel.mini:not(.morph) .tipo{display:block}.panel.mini .head,.panel.mini .head:active{cursor:pointer}@media (hover:hover){.panel.mini:hover .tipo{opacity:1;transform:translate(0,-50%)}.panel.mini:active .tipo{opacity:0}}\
.ov{position:fixed;z-index:2147483645;pointer-events:none;border-radius:3px;transition:all .08s ease-out}\
.hover{outline:1.5px solid rgba(14,14,14,.45);background:rgba(14,14,14,.035)}\
.sel{outline:1px dashed rgba(14,14,14,.35)}\
.grip{position:fixed;z-index:2147483646;width:8px;height:28px;border-radius:2px;background:#fff;border:1px solid #6f6f6c;cursor:ew-resize;pointer-events:auto;box-shadow:0 1px 3px rgba(0,0,0,.12)}\
.grip:hover,.grip.on{background:#0e0e0e}\
.edge{position:fixed;z-index:2147483645;pointer-events:none;width:0;border-left:1px solid rgba(14,14,14,.35)}\
.tag{position:fixed;z-index:2147483645;pointer-events:none;background:#0e0e0e;color:#fff;font:11px/1 -apple-system,BlinkMacSystemFont,sans-serif;padding:4px 6px;border-radius:calc(5px*var(--k));white-space:nowrap}\
/* the Good Rag look: PP Charlevoix throughout. One weight, so size and grey carry the hierarchy:\
   17 the panel, 15 what you are acting on, 13 controls, 12 quiet detail. One black button at a time. */\
.panel,.seltool,.tag{--title:"PP Charlevoix","Good Rag Title",-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;font-family:var(--title);font-synthesis:none;letter-spacing:-.01em;word-spacing:-.14em}\
.panel{font-size:13px;--dim:#969693}.panel,.panel.mini{border:0;box-shadow:0 0 0 1px rgba(14,14,14,.07),0 1px 4px rgba(14,14,14,.05)}.panel:not(.mini){border-radius:calc(8px*var(--k))}.panel .body{border-radius:0 0 calc(8px*var(--k)) calc(8px*var(--k))}\
.panel b,.panel button,.title,.fh{font-family:inherit;font-weight:400;letter-spacing:inherit;word-spacing:inherit}\
.head{height:46px;padding:4px 11px 0 16px;border:0;gap:4px}.title{font-size:17px;letter-spacing:-.03em}\
/* every icon: 14px drawing, 24px button, so the two rows share the same columns; the drawing ends on the 16px margin */\
.ib:not(.txt){width:24px;height:24px;border-radius:calc(6px*var(--k))}.ib svg{display:block;width:14px;height:14px}\
.body{padding:6px 16px 16px;gap:18px;align-content:start}.body.swell{overflow:hidden}.sep{margin:0 -16px}\
.ib:not(.txt){font-family:system-ui,sans-serif}.ib.txt{font-size:12px;color:var(--dim)}\
.btn{height:32px;border-radius:calc(5px*var(--k))}\
.tinfo b,.stats b,.ln b{font-weight:400}\
.target{display:flex;align-items:center;gap:16px;min-height:24px;margin:4px 0 2px}.tinfo{display:block;font-size:12px;color:var(--dim)}.tinfo b{font-size:15px;letter-spacing:-.02em;overflow:hidden;text-overflow:ellipsis}\
.tools{display:flex;align-items:center;gap:4px;margin-right:-5px}.rs{justify-self:start;margin-left:-6px}\
.fh{font-size:13px;gap:8px}.fh i{order:2;margin:0;color:#b4b4b1}.fbw>.fb{padding-top:12px}\
.lab,.lab span:last-child{font-size:12px;color:var(--dim)}.row{gap:4px}.tg{font-size:12px;color:var(--dim)}.tg[aria-pressed=true]{color:#0e0e0e}\
.sym::before,.sym::after{height:1px}.sym::before{background:#dededb}.sym i{width:7px;height:7px;margin-left:-3.5px;top:6px}.sym i.z{width:1px;height:5px;margin-left:-.5px;top:7px;background:#b4b4b1;border-radius:0;box-shadow:0 0 0 1px #fff;z-index:1}\
.lines{margin:0;max-height:none;overflow:visible;gap:0;background:#fafaf9;border-radius:calc(7px*var(--k));padding:8px 12px 10px}.ln{grid-template-columns:1fr 36px 40px;gap:8px;height:18px;padding:0;color:var(--dim)}.ln>small:first-child{display:none}.ln:hover{background:none}\
.ln.lh>small:nth-child(2){display:block}.ln .bar{height:2px;background:#e6e6e3}.ln span{text-align:right;font-size:11.5px}.ln span.o{color:#c9c9c6}.ln.lh{height:20px}.ln.lh span,.ln.lh small{font-size:11.5px;color:var(--dim)}\
.foot2{display:grid;gap:12px}.foot2 .btn{margin:0}.ends{display:grid;grid-template-columns:1fr 1fr;gap:6px}\
.scope{justify-content:center;margin:0}.toast{white-space:nowrap}.scope button{flex:none;white-space:nowrap;font-size:12px;color:var(--dim)}.scope button::before{flex:none}.seltool{font-size:13px}\
.bare .target,.bare .page .sep{display:none}.none .need{display:none!important}\
.hover{outline:0;background:rgba(14,14,14,.045);border-radius:calc(6px*var(--k))}\
/* the hover label: ink, not red pen, because it is something to do rather than something wrong */\
.tag{background:#fff;color:#0e0e0e;font:400 13px/1.2 var(--title);letter-spacing:-.01em;word-spacing:-.14em;padding:6px 9px;border-radius:calc(6px*var(--k));box-shadow:0 0 0 1px rgba(14,14,14,.06),0 1px 2px rgba(14,14,14,.03)}\
.tag{border:0;margin:0}.tag.act{pointer-events:auto;cursor:pointer}.tag.act:hover{background:#f4f4f2}.tag.act:active{background:#eaeae7}\
/* page check */\
.page{display:grid;gap:12px}.pgl{display:flex;align-items:center;gap:8px;min-height:20px;margin-right:-5px}.pgl>span{flex:1;font-size:15px;letter-spacing:-.02em}.pgl .n{color:#b20707}.page .sep{margin-top:6px}.page.ok{gap:8px;margin-top:-10px}.page.ok .pgl>span{font-size:12px;letter-spacing:-.01em;color:var(--dim)}\
.pgb{display:grid}.page.ok #pgNext{display:none}\
/* two at a time; the second fades while there are more below */\
.pgs.more{-webkit-mask-image:linear-gradient(#000 30px,rgba(0,0,0,.1) 64px);mask-image:linear-gradient(#000 30px,rgba(0,0,0,.1) 64px)}\
.pgs{margin:-4px -6px 0;max-height:64px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}.pgs::-webkit-scrollbar{display:none}.pgs:empty{display:none}\
.pgs button{display:flex;align-items:center;gap:10px;width:100%;height:32px;padding:0 6px;border:0;background:none;border-radius:calc(5px*var(--k));font:inherit;font-size:12px;color:var(--dim);text-align:left;cursor:pointer}\
.pgs button:hover,.pgs button:focus-visible{background:#f4f4f3;color:#0e0e0e;outline:0}\
.pgs svg{flex:none;width:26px;height:20px}.pgs span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.marks{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483644}\
.mk{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}\
.mk text{font-family:"Red Pen Notes","Good Rag Pen",cursive}\
.mk path{stroke-dasharray:1;animation:pen .6s cubic-bezier(.5,.1,.3,1) backwards}.mk .nt{animation:fade .25s .35s backwards}\
@keyframes pen{0%{stroke-dashoffset:1;opacity:0}3%{opacity:1}100%{stroke-dashoffset:0}}@keyframes fade{from{opacity:0}}\
@media (prefers-reduced-motion:reduce){.mk path,.mk .nt{animation:none}}';

  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) { if (k === 'text') el.textContent = attrs[k]; else el.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { el.appendChild(c); });
    return el;
  }

  /* key, label, min, max, step, format, the toggle it sits under (none = top of Adjustments) */
  var SLIDERS = [
    ['track', 'Tracking', 0, 20, 1, function (v, r) { return v ? '\u2212' + v + ' to +' + Math.round(v * r) : 'None'; }],
    ['space', 'Word spacing', 0, 20, 1, function (v, r) { return v ? '\u2212' + v + '% to +' + Math.round(v * r) + '%' : 'None'; }]
  ];
  var TOGGLES = [
    ['softBreaks', 'Line breaks', 'Move a word to the next line'],
    ['hyph', 'Hyphenation', 'Only to close a real gap']
  ];

  function build() {
    penFont();
    host = document.createElement('good-rag-panel');
    host.setAttribute('data-good-rag-ui', '');
    root = host.attachShadow({ mode: 'open' });
    root.appendChild(h('style', { text: CSS }));
    overlay = { line: h('div', { class: 'ov line' }), hover: h('div', { class: 'ov hover' }), sel: h('div', { class: 'ov sel' }), edge: h('div', { class: 'edge' }), grip: h('div', { class: 'grip', title: 'Drag to change the width (double-click to reset)' }), tag: h('button', { class: 'tag', type: 'button', tabindex: '-1' }) };
    for (var k in overlay) { overlay[k].style.display = 'none'; root.appendChild(overlay[k]); }
    initGrip();

    var panel = h('div', { class: 'panel', part: 'panel' });
    var head = h('div', { class: 'head' }, [
      h('span', { class: 'title' }),
      h('span', { class: 'pill none' }),
      h('button', { class: 'ib', id: 'x', 'data-tip': 'Close', 'aria-label': 'Close' })
    ]);
    /* the logo: the block, then the name in outlines, so it looks the same on every page */
    head.querySelector('.title').innerHTML = '<svg viewBox="0 0 673.02 135.06" aria-hidden="true"><path d="M0 5.19H95.45C82 18.31 73.75 36.06 73.75 55.61C73.75 75.16 82 92.91 95.45 106.03H0V5.19Z"/><path d="M458.16 105.61Q456.75 105.61 456.75 104.21V7.01Q456.75 5.61 458.16 5.61H496.02Q505.98 5.61 513.98 9.75Q521.97 13.88 526.46 21.46Q530.95 29.03 530.95 38.99Q530.95 49.37 526.04 56.8Q521.13 64.24 513.13 68.58Q512.57 68.72 512.5 69.35Q512.43 69.99 512.71 70.55L530.11 103.93L530.39 104.63Q530.39 105.05 530.04 105.33Q529.68 105.61 529.12 105.61H516.64Q515.38 105.61 514.96 104.63L498.97 73.49Q498.55 72.51 497.29 72.51H472.6Q471.2 72.51 471.2 73.91V104.21Q471.2 105.61 469.8 105.61ZM671.9 31.7Q673.02 31.7 673.02 32.82V100.98Q673.02 111.08 669.17 118.79Q665.31 126.51 658.09 130.79Q650.86 135.06 641.19 135.06Q632.07 135.06 624.78 132.75Q617.48 130.43 612.71 127.49Q611.87 126.93 612.15 125.95L613.7 119.07Q613.91 118.44 614.3 118.3Q614.68 118.16 615.24 118.51Q626.74 124.26 638.1 124.26Q647.92 124.26 653.81 118.79Q659.7 113.32 659.7 100.98V97.48Q659.7 96.77 659.35 96.63Q659 96.49 658.44 97.05Q654.93 100.84 649.39 103.44Q643.85 106.03 637.4 106.03Q626.88 106.03 619.45 100.7Q612.01 95.37 608.23 86.82Q604.44 78.26 604.44 68.58Q604.44 58.91 608.23 50.35Q612.01 41.8 619.45 36.54Q626.88 31.28 637.4 31.28Q643.85 31.28 649.39 33.87Q654.93 36.47 658.44 40.25Q659 40.81 659.35 40.6Q659.7 40.39 659.7 39.69V32.82Q659.7 31.7 660.82 31.7ZM427.67 0Q428.8 0 428.8 1.12V104.49Q428.8 105.61 427.67 105.61H416.59Q415.47 105.61 415.47 104.49V97.48Q415.47 96.77 415.12 96.63Q414.77 96.49 414.21 97.05Q410.7 100.84 405.16 103.44Q399.62 106.03 393.17 106.03Q382.93 106.03 375.43 100.84Q367.93 95.65 364.07 87.1Q360.21 78.54 360.21 68.58Q360.21 58.63 364.07 50.14Q367.93 41.65 375.43 36.47Q382.93 31.28 393.17 31.28Q399.62 31.28 405.16 33.87Q410.7 36.47 414.21 40.25Q414.77 40.81 415.12 40.6Q415.47 40.39 415.47 39.69V1.12Q415.47 0 416.59 0ZM198.08 68.58Q198.08 58.35 202.85 49.79Q207.62 41.23 216.31 36.26Q225.01 31.28 236.09 31.28Q247.31 31.28 256 36.26Q264.7 41.23 269.47 49.79Q274.24 58.35 274.24 68.58Q274.24 78.82 269.4 87.45Q264.56 96.07 255.93 101.05Q247.31 106.03 236.09 106.03Q225.01 106.03 216.31 101.05Q207.62 96.07 202.85 87.45Q198.08 78.82 198.08 68.58ZM278.45 68.58Q278.45 58.35 283.21 49.79Q287.98 41.23 296.68 36.26Q305.37 31.28 316.45 31.28Q327.67 31.28 336.37 36.26Q345.07 41.23 349.83 49.79Q354.6 58.35 354.6 68.58Q354.6 78.82 349.76 87.45Q344.92 96.07 336.3 101.05Q327.67 106.03 316.45 106.03Q305.37 106.03 296.68 101.05Q287.98 96.07 283.21 87.45Q278.45 78.82 278.45 68.58ZM192.47 49.65Q193.87 49.65 193.87 51.05V55.54Q193.87 69.57 187.98 81.14Q182.09 92.71 171.08 99.37Q160.07 106.03 145.49 106.03Q131.88 106.03 120.45 99.23Q109.02 92.43 102.43 80.86Q95.84 69.28 95.84 55.54Q95.84 41.94 102.64 30.36Q109.44 18.79 121.01 11.99Q132.58 5.19 146.33 5.19Q156.99 5.19 165.89 8.98Q174.8 12.76 181.67 19.5Q182.29 20.12 182.23 20.65Q182.17 21.08 181.67 21.46L174.1 29.03Q173.12 30.01 172.13 29.03Q161.47 18.09 146.33 18.09Q135.81 18.09 127.53 23.28Q119.26 28.47 114.77 37.1Q110.28 45.72 110.28 55.54Q110.28 65.5 114.63 74.05Q118.98 82.61 127.18 87.8Q135.39 92.99 146.19 92.99Q157.13 92.99 164.7 88.29Q172.27 83.59 175.92 76.72Q179.57 69.85 179.57 63.25Q179.57 61.85 178.3 61.85H150.11Q148.71 61.85 148.71 60.45V51.05Q148.71 49.65 150.11 49.65ZM595.32 64.38V104.49Q595.32 105.61 594.2 105.61H583.12Q582 105.61 582 104.49V97.9Q582 97.19 581.58 97.05Q581.16 96.91 580.74 97.34Q577.23 100.98 570.78 103.51Q564.33 106.03 558.16 106.03Q547.22 106.03 541.19 100.21Q535.15 94.39 535.15 85.41Q535.15 71.95 547.5 65.5Q559.84 59.05 580.88 58.77Q582 58.77 582 57.5Q582 48.53 577.72 45.3Q573.44 42.08 566.01 42.08Q561.38 42.08 554.86 43.83Q548.34 45.58 544.41 47.69Q543.94 47.95 543.61 47.84Q543.23 47.71 543.01 47.12L541.33 40.11Q541.19 39.97 541.19 39.69Q541.19 39.13 541.89 38.71Q546.23 35.76 554.09 33.52Q561.94 31.28 569.1 31.28Q580.88 31.28 586.63 36.19Q592.38 41.09 593.85 47.97Q595.32 54.84 595.32 64.38ZM211.4 68.58Q211.4 76.02 214.35 82.05Q217.3 88.08 222.91 91.58Q228.52 95.09 236.09 95.09Q243.66 95.09 249.27 91.58Q254.88 88.08 257.9 81.98Q260.91 75.88 260.91 68.58Q260.91 61.29 257.9 55.19Q254.88 49.09 249.27 45.58Q243.66 42.08 236.09 42.08Q228.52 42.08 222.91 45.58Q217.3 49.09 214.35 55.12Q211.4 61.15 211.4 68.58ZM291.77 68.58Q291.77 76.02 294.71 82.05Q297.66 88.08 303.27 91.58Q308.88 95.09 316.45 95.09Q324.03 95.09 329.64 91.58Q335.25 88.08 338.26 81.98Q341.28 75.88 341.28 68.58Q341.28 61.29 338.26 55.19Q335.25 49.09 329.64 45.58Q324.03 42.08 316.45 42.08Q308.88 42.08 303.27 45.58Q297.66 49.09 294.71 55.12Q291.77 61.15 291.77 68.58ZM659.28 85.41Q659.7 84.71 659.7 84.15V53.16Q659.7 52.59 659.28 51.75Q656.33 47.55 651.49 44.81Q646.66 42.08 640.76 42.08Q633.47 42.08 628.28 45.72Q623.09 49.37 620.43 55.4Q617.76 61.43 617.76 68.58Q617.76 75.74 620.43 81.77Q623.09 87.8 628.28 91.44Q633.47 95.09 640.76 95.09Q646.66 95.09 651.49 92.36Q656.33 89.62 659.28 85.41ZM415.05 85.41Q415.47 84.85 415.47 84.15V53.16Q415.47 52.59 415.05 51.75Q412.11 47.55 407.13 44.81Q402.15 42.08 396.26 42.08Q389.38 42.08 384.2 45.65Q379.01 49.23 376.27 55.26Q373.54 61.29 373.54 68.58Q373.54 75.88 376.27 81.91Q379.01 87.94 384.2 91.51Q389.38 95.09 396.26 95.09Q402.15 95.09 407.13 92.36Q412.11 89.62 415.05 85.41ZM496.73 59.47Q501.21 59.47 505.84 57.15Q510.47 54.84 513.56 50.21Q516.64 45.58 516.64 38.99Q516.64 28.89 510.33 23.7Q504.02 18.51 494.62 18.51H472.6Q471.2 18.51 471.2 19.92V58.06Q471.2 59.47 472.6 59.47ZM581.44 88.5Q582 88.08 582 87.24V69Q582 67.88 580.88 67.88Q567.83 67.88 558.51 71.95Q549.18 76.02 549.18 84.43Q549.18 89.48 552.83 92.64Q556.47 95.79 562.78 95.79Q566.99 95.79 572.11 94.04Q577.23 92.29 581.44 88.5Z"/></svg>'; head.querySelector('.title').setAttribute('role', 'img'); head.querySelector('.title').setAttribute('aria-label', 'Good Rag');
    head.querySelector('.pill').innerHTML = '<u></u><i></i><svg viewBox="0 0 95.45 100.84" aria-hidden="true"><path d="M0 0H95.45C82 13.12 73.75 30.87 73.75 50.42C73.75 69.97 82 87.72 95.45 100.84H0V0Z"/></svg>';
    /* Lucide eye + rotate-ccw (ISC) */
    var SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
    head.children[2].innerHTML = SVG + '<path d="m4.5 4.5 15 15m0-15-15 15"/></svg>';
    var baBtn = h('button', { class: 'ib', id: 'ba', 'data-tip': 'Show the original page', 'aria-label': 'Show the original page' }), rsBtn = h('button', { class: 'ib', id: 'reset', 'data-tip': 'Reset this paragraph', 'aria-label': 'Reset' });
    baBtn.innerHTML = SVG.replace('<svg ', '<svg class="on" ') + '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>' + SVG.replace('<svg ', '<svg class="off" ') + '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>';
    head.insertBefore(baBtn, head.querySelector('#x'));                 // the eye lives beside Close: before and after for the whole page
    var unBtn = h('button', { class: 'ib', id: 'undo', 'data-tip': 'Undo (\u2318Z)', 'aria-label': 'Undo' });
    unBtn.innerHTML = SVG + '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
    rsBtn.textContent = 'Reset'; rsBtn.className = 'btn'; rsBtn.removeAttribute('data-tip');
    var body = h('div', { class: 'body' });
    /* the page check: how many paragraphs could be better, and the buttons that fix them */
    var nextB = h('button', { class: 'ib', id: 'pgNext', 'data-tip': 'Fix next', 'aria-label': 'Fix next' }), allB = h('button', { class: 'btn', id: 'pgAll', text: 'Fix all' });
    var page = h('div', { class: 'page', id: 'page', style: 'display:none' }, [h('div', { class: 'pgl' }, [h('span', { id: 'pgTxt' }), nextB]), h('div', { class: 'pgs', id: 'pgList' }), h('div', { class: 'pgb', id: 'pgBtns' }, [allB]), h('div', { class: 'sep' })]);
    body.appendChild(page);
    nextB.innerHTML = SVG + '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
    nextB.onclick = fixNext; allB.onclick = fixAll;
    body.appendChild(h('div', { class: 'list', id: 'list' }));
    body.appendChild(h('div', { class: 'target' }, [h('div', { class: 'tinfo', id: 'tinfo' }), h('div', { class: 'tools need' }, [unBtn])]));
    var ctl = h('div', { id: 'ctl', style: 'display:grid;grid-template-columns:minmax(0,1fr);gap:18px' });
    var adj = TOGGLES.map(function (t) {
      var b = h('div', { class: 'tg', role: 'switch', title: t[2], 'data-k': t[0], 'aria-pressed': 'false' }, [h('div', {}, [h('span', { text: t[1] })]), h('i', { class: 'sw' })]);
      b.onclick = function () { checkpoint(); S[t[0]] = !S[t[0]]; sync(); edit(); };
      return b;
    });
    var srows = [];
    SLIDERS.forEach(function (s) {
      var inp = h('input', { type: 'range', min: s[2], max: s[3], step: s[4], 'data-k': s[0] });
      inp.addEventListener('keydown', function () { checkpoint(); });
      /* the allowance opens from 0 to both sides: drag away from the centre */
      var sym = h('div', { class: 'sym', 'data-sym': s[0] }, [h('i', { class: 'z' }), h('i', { class: 'a' }), h('i', { class: 'b' }), inp]);
      sym.addEventListener('pointerdown', function (e) {
        checkpoint(); e.preventDefault(); sym.setPointerCapture(e.pointerId); inp.focus();
        var r0 = sym.getBoundingClientRect(), side = e.clientX > r0.left + r0.width / 2 ? 1 : -1;   // which handle is held
        function at(ev) {
          var r = sym.getBoundingClientRect(), half = r.width / 2 - 3.5;
          var dx = ev.clientX - r.left - r.width / 2, share = side > 0 ? Math.max(0.05, E.openShare(S.level, s[0])) : 1;
          // the handles follow the pointer exactly; only the value moves in whole steps
          var k = Math.min(1, Math.max(0, dx * side) / half / share), v = Math.round(k * s[3]);
          setSym(sym, k, s[0]);
          if (+inp.value !== v) { inp.value = v; inp.dispatchEvent(new Event('input')); }
        }
        sym.classList.add('drag'); at(e); sym.onpointermove = at;
        sym.onpointerup = sym.onpointercancel = function () { sym.onpointermove = null; sym.classList.remove('drag'); sync(); };   // settles on the whole number
      });
      var row = h('div', { class: 'row' + (s[6] ? ' sub' : ''), 'data-under': s[6] || '' }, [h('div', { class: 'lab' }, [h('span', { text: s[1] }), h('span', { 'data-v': s[0] })]), sym]);
      if (!s[6]) srows.push(row);
      else { var at = -1; adj.forEach(function (n, k) { if (n.dataset && n.dataset.k === s[6]) at = k; }); adj.splice(at + 1, 0, row); }
    });
    adj = srows.concat(adj);
    adj.push(h('div', { class: 'hand', id: 'hand' }, [h('span', { id: 'handTxt' }), h('button', { class: 'lk', id: 'handClr', text: 'Clear' })]));
    var fa = fold('adj', 'Adjustments', true, adj); fa.classList.add('need'); ctl.appendChild(fa);
    var fl = fold('lines', 'Analysis', false, [h('div', { class: 'stats', id: 'stats', style: 'display:none' }), h('div', { class: 'lines', id: 'lines' })]); fl.classList.add('need'); ctl.appendChild(fl);
    ctl.appendChild(h('div', { class: 'sep', id: 'ftSep' }));
    var ft = h('div', { class: 'foot2', id: 'ft' }); ctl.appendChild(ft);
    ft.appendChild(h('div', { class: 'ends' }, [rsBtn, h('button', { class: 'btn dark', id: 'eLive', title: 'Paste it to Claude Code, Cursor or another agent, or use the settings in it yourself.', text: 'Copy changes' })]));
    ft.appendChild(h('div', { class: 'scope', id: 'scope' }, [h('button', { 'data-s': 'one', text: 'This paragraph' }), h('button', { 'data-s': 'all', id: 'eAll', title: 'Every paragraph you have changed on this page', text: 'Whole page' })]));
    body.appendChild(ctl); showUpdate(body);
    panel.appendChild(head); panel.appendChild(body);
    panel.appendChild(h('div', { class: 'toast', id: 'toast' })); panel.appendChild(h('div', { class: 'tipo', id: 'tipOpen', 'aria-hidden': 'true', text: 'Open Good Rag' }));
    panel.addEventListener('pointerenter', function () { $('tipOpen').classList.toggle('flip', panel.getBoundingClientRect().left < 200); });      // no room on its left: it sits on the right
    root.appendChild(panel);
    document.documentElement.appendChild(host); listed = [];

    var pos = null;
    try { pos = JSON.parse(localStorage.getItem('good-rag-pos')); } catch (e) {}
    place(panel, !pos ? 20 : pos.r !== undefined ? pos.r : innerWidth - 276 - pos.x, pos ? pos.y : 20);
    drag(panel, head);
    addEventListener('resize', function () { if (!host || !root.contains(panel)) return; if (perch && !panel.classList.contains('mini')) swell(); else { place(panel, panel.__r, panel.__y); settle(true); } });
    if (typeof ResizeObserver !== 'undefined') { var watchLen = new ResizeObserver(swell); [].forEach.call(body.children, function (c) { watchLen.observe(c); }); }

    panel.addEventListener('click', function () { if (panel.classList.contains('mini') && !panel.__dragged) { grow(); startPick(); hint(); } });
    $('x').onclick = function (e) { e.stopPropagation(); shrink(); };
    root.querySelectorAll('input[type=range]').forEach(function (inp) {
      inp.oninput = function () { S[inp.dataset.k] = +inp.value; sync(); edit(); };
    });
    $('ba').onclick = function () { pageOriginal(!orig); };
    // Reset follows the same choice as Copy changes: the paragraph you are on, or every paragraph changed on this page
    $('reset').onclick = function () {
      var all = copyScope === 'all' || !current, els = scoped(); if (!els.length) { toast('Nothing changed on this page yet'); return; }
      checkpoint(els);                                                     // so one Undo brings them all back
      els.forEach(function (el) {
        var en = entryOf(el);
        E.restore(el); el.__goodrag = null; el.__grOff = true;
        if (en) { en.S = E.norm(en.code); store.set(en.name, null); }
      });
      touched = touched.filter(function (t) { return els.indexOf(t) < 0; });
      if (current) { var cur = entryOf(current); S = E.norm(cur ? cur.code : {}); }
      if (orig) { orig = orig.filter(function (o) { return els.indexOf(o) < 0; }); if (!orig.length) orig = null; }   /* the original stays on screen for the rest */
      showing = orig ? 'before' : 'after'; lastStats = null;
      sync(); toast(!all ? 'Paragraph reset' : els.length === 1 ? '1 paragraph reset' : els.length + ' paragraphs reset');
    };
    $('undo').onclick = undo;
    $('scope').onclick = function (e) { var b = e.target.closest('button'); if (b) { copyScope = b.dataset.s; sync(); } };
    // what Copy changes takes: the paragraph you are on, or every paragraph changed on this page
    function scoped() { return copyScope === 'all' || !current ? changed() : [current]; }
    $('eLive').onclick = function () {
      var els = scoped();
      if (!els.length) { toast('Nothing changed on this page yet'); return; }
      copy(agentPrompt(els), els.length === 1 ? 'Copied. Paste it to your agent' : els.length + ' copied. Paste them to your agent');
    };
    /* a prompt a coding agent can act on: each paragraph located by its opening words, tag and class, with the exact setting */
    function agentPrompt(els) {
      var out = ['Apply these Good Rag settings in this codebase. Good Rag (npm package good-rag) sets paragraphs in a near-rectangle rag: tracking and word spacing per line, never justified.', '',
        'For each paragraph below, find the element in the source whose text starts with the quoted words. Put the setting on that element, replacing any Good Rag setting it already has. Change nothing else, and never the text.',
        '- React: import { useGoodRag } from \'good-rag/react\', then const ref = useGoodRag(name, settings) in that component and ref={ref} on the paragraph. Use the values below as the settings, in a client component.',
        '- Plain HTML: add the data-good-rag attribute exactly as given, and load the tool once per page: import \'good-rag\' in the main script, or <script src="/goodrag.js" defer></script> if there is no build step (the file is node_modules/good-rag/goodrag.js).',
        'If good-rag is not in package.json yet, run npm install good-rag.', '',
        'Page: ' + location.href.split('#')[0], ''];
      els.forEach(function (el, i) {
        var src = document.createElement('div'); src.innerHTML = E.original(el).replace(/<br\b[^>]*>|<\/span>(?=\s*<span)/gi, '$& ');       // the text as written: a set line break can stand in for a space
        var words = src.textContent.replace(/\s+/g, ' ').trim().split(' ');
        var cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter(function (c) { return c && !/^gr-|good-rag/.test(c); }).join('.');
        var start = words.slice(0, 9).join(' '), cut = words.length > 9; if (start.length > 90) { start = start.slice(0, 40); cut = true; }     // Chinese has no spaces to count by
        out.push((i + 1) + '. "' + start + (cut ? '…' : '') + '"  <' + el.tagName.toLowerCase() + (cls ? ' class "' + cls + '"' : '') + (el.id ? ' id "' + el.id + '"' : '') + '>');
        out.push('   ' + codeFor(el, el === current ? S : el.__goodrag.S));
      });
      return out.join('\n');
    }
    $('handClr').onclick = function () { checkpoint(); S.breaks = []; S.hand = []; sync(); edit(); toast('Hand tracking cleared'); };
    seltool = h('div', { class: 'seltool' }, [h('label', { class: 'mode' }, [h('select', { id: 'selMode', 'aria-label': 'Adjust' }, [h('option', { value: 't', text: 'Tracking' }), h('option', { value: 'w', text: 'Word spacing' })])]), h('button', { class: 'brk', 'data-brk': '1', title: 'Start a new line at this word' }), h('i', { class: 'hint', text: 'Select one word' }), h('button', { 'data-d': '-1', title: 'Tighter (\u2325\u2190, Shift for 5)', text: '\u2212' }), h('output', { id: 'selV' }), h('button', { 'data-d': '1', title: 'Looser (\u2325\u2192, Shift for 5)', text: '+' }), h('button', { class: 'ok', 'data-ok': '1', title: 'Done (Delete removes this tracking)' })]);
    /* Lucide check (ISC) */
    seltool.querySelector('.ok').innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    seltool.style.display = 'none';
    seltool.addEventListener('mousedown', function (e) { e.preventDefault(); });
    var selMode = seltool.querySelector('#selMode');
    selMode.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    selMode.onchange = function () { handMode = selMode.value; if (keepSel || selRange) { var k = selRange || keepSel; try { E.selectRange(current, k[0], k[1]); } catch (e2) {} } placeSeltool(); };
    seltool.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.brk) { toggleBreak(); return; } if (b.dataset.ok) { getSelection().removeAllRanges(); seltool.style.display = 'none'; return; } nudge(+b.dataset.d * (e.shiftKey ? 5 : 1)); });
    root.appendChild(seltool);
    sync();
    tick();
  }
  function $(id) { return root.getElementById(id); }

  // ---- page check: what could be better on this page (check.js finds and marks it) ----
  var chk = null, fixing = false;
  function isFixed(el) { return !!el.__goodrag && !el.__grOff && !(el === current && showing === 'before'); }
  function startCheck() {
    if (chk) return;
    penFont();
    chk = GoodRagCheck.start({ root: root, candidate: candidate, room: roomBeside, seen: seen, fixed: isFixed, settings: pageSettings, change: syncPage });
    syncPage();
  }
  // the settings a new paragraph starts from, and is judged by: the best ones. What was done by hand to one paragraph stays there
  function pageSettings() { return E.norm({ hyph: S.hyph }); }
  // a paragraph that was set badly starts over, at its own level and width
  function afresh(el) { var T = GoodRagCheck.best(el.__goodrag), en = entryOf(el); chk.forget(el, true); el.__goodrag.S = T; if (en) en.S = T; return T; }
  // nothing picked: the panel is only the list of what to fix. How to pick one is said once, in a toast
  var knows = false;
  function bare() { root.querySelector('.body').classList.toggle('bare', !current && !!chk); }
  function hint() {
    if (knows) return;
    setTimeout(function () {
      var p = host && root.querySelector('.panel'); if (!p || knows || current || p.classList.contains('mini')) return;
      toast('Click any paragraph to adjust it', 'hint' + (p.getBoundingClientRect().bottom + 44 > innerHeight ? ' over' : ''), 3200);
    }, 620);
  }
  function syncPage() {
    if (!host || !$('page')) return;
    bare();
    $('page').style.display = chk ? '' : 'none'; if (!chk) return;
    var list = chk.pending(), n = list.length, t = $('pgTxt'); syncList(list);
    $('page').classList.toggle('ok', !n);                   // good news is quiet
    if (!n) t.textContent = chk.busy() ? 'Checking this page\u2026' : 'Nothing to fix on this page';
    else t.innerHTML = '<span class="n">' + n + '</span> ' + (n === 1 ? 'paragraph' : 'paragraphs') + ' to improve';
    $('pgBtns').style.display = n ? '' : 'none';
    var pill = root.querySelector('.pill'); count(pill, n);                                // nothing left: just the block
    $('tipOpen').innerHTML = n ? '<span>' + n + '</span> ' + (n === 1 ? 'paragraph' : 'paragraphs') + ' to improve' : 'Open Good Rag';  /* the words the panel opens with */ pill.setAttribute('aria-label', (n ? n + (n === 1 ? ' paragraph' : ' paragraphs') + ' to improve. ' : '') + 'Open Good Rag');
  }
  // each marked paragraph, tiny: its own line lengths and its first words. A click goes there and fixes it
  function mini(it) {
    var L = it.lines.slice(0, 7), hi = Math.max.apply(null, it.lines.map(function (l) { return l.r; })), len = function (l) { return it.left ? hi - l.l : l.r; }, W = Math.max.apply(null, it.lines.map(len)) || 1, gap = Math.min(3.2, 18 / Math.max(1, L.length - 1)), y = 10 - gap * (L.length - 1) / 2;
    return SVG0 + L.map(function (l, i) { var x = Math.max(1, len(l) / W * 24); return '<path d="M' + (it.left ? 25 : 1) + ' ' + (y + i * gap).toFixed(1) + 'H' + (it.left ? 25 - x : 1 + x).toFixed(1) + '"/>'; }).join('') + '</svg>';
  }
  var SVG0 = '<svg viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">', listed = [];
  function syncList(list) {
    var box = $('pgList');
    if (list.length === listed.length && list.every(function (it, i) { return it === listed[i]; })) return;     // the same ones: leave the list, and where you scrolled it
    listed = list.slice(); listHover = null; box.textContent = '';
    list.forEach(function (it) {
      var words = E.textOf(it.el).replace(/\s+/g, ' ').trim(), b = h('button', { type: 'button', 'aria-label': 'Go to: ' + words.slice(0, 60) });
      b.innerHTML = mini(it); b.appendChild(h('span', { text: words.slice(0, 60) }));
      // pointing at one takes you to it once the pointer rests there a moment, so sweeping past doesn't scroll; a click fixes it
      b.onmouseenter = b.onfocus = function (e) { listHover = it.el; clearTimeout(dwell); dwell = setTimeout(function () { if (listHover === it.el && !seen(it.el)) go(it.el); }, e.type === 'focus' ? 0 : 220); };
      b.onmouseleave = b.onblur = function () { listHover = null; clearTimeout(dwell); };
      b.onclick = function () { listHover = null; clearTimeout(dwell); fix(it.el); };
      box.appendChild(b);
    });
    box.onscroll = more; box.scrollTop = 0; more();
  }
  var dwell;
  function seen(el) { var r = el.getBoundingClientRect(); return r.top >= 40 && r.bottom <= innerHeight - 40; }
  function more() { var b = $('pgList'); if (b) b.classList.toggle('more', listed.length > 2 && b.scrollTop < (listed.length - 2) * 32 - 4); }
  function fix(el) { checkpoint([el]); group = []; if (chk && chk.wrong(el)) { if (el === current) S = E.norm({}); afresh(el); } go(el); select(el); }
  function go(el) { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
  // the first one after the paragraph you are on (wrapping round): scroll to it and fix it
  function fixNext() {
    var list = chk ? chk.pending() : []; if (!list.length) return;
    var it = current && list.filter(function (x) { return current.compareDocumentPosition(x.el) & 4; })[0] || list[0];
    fix(it.el);
  }
  function fixAll() {
    if (orig) pageOriginal(false);
    var list = chk && !fixing ? chk.pending().map(function (x) { return x.el; }) : []; if (!list.length) return;
    checkpoint(list); fixing = true;
    var T = pageSettings(), done = 0, i = 0;
    (function some() {
      for (var k = 0; k < 8 && i < list.length; k++, i++) {
        var el = list[i]; if (!el.isConnected) continue;
        var own = chk && chk.wrong(el) ? afresh(el) : T, ent = entryOf(el);
        E.original(el); el.__grOff = false;
        if (E.ragWith(el, E.norm(own))) { done++; if (ent && own !== T) store.set(ent.name, same(own, ent.code) ? null : own); if (touched.indexOf(el) < 0) touched.push(el); watch(el); }
        else { el.__goodrag = null; chk && chk.forget(el); }
      }
      if (!host) { fixing = false; return; }
      if (i < list.length) { requestAnimationFrame(some); return; }
      fixing = false; if (list.indexOf(current) >= 0) select(current); else sync();
      toast(done + (done === 1 ? ' paragraph fixed' : ' paragraphs fixed'));
    })();
  }
  // the handwriting, from bytes rather than a URL, so a strict page (CSP) cannot block it
  function penFont() {
    if (penFont.done || typeof FontFace === 'undefined' || !document.fonts) return; penFont.done = true;
    var b = atob(PEN_FONT), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    try { new FontFace('Good Rag Pen', u.buffer).load().then(function (f) { document.fonts.add(f); }, function () {}); } catch (e) {}
  }
  // a section that folds away; remembers whether it was open
  function fold(key, title, open, kids, sumId, extra) {
    var saved = null; try { saved = localStorage.getItem('good-rag-fold-' + key); } catch (e) {}
    var isOpen = saved === null ? open : saved === '1';
    var f = h('div', { class: 'fold' + (isOpen ? '' : ' shut') });
    var hd = h('button', { class: 'fh', type: 'button' }, [h('i'), h('span', { text: title })].concat(sumId ? [h('small', { id: sumId })] : []));
    /* Lucide chevron-down (ISC) */
    hd.firstChild.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    hd.onclick = function () {
      /* measured height animation: same curve both ways, nothing reflows mid-way */
      var w = f.querySelector('.fbw'), opening = f.classList.contains('shut');
      if (f.__a) f.__a.cancel();
      f.classList.add('anim'); f.classList.remove('shut');
      var full = w.scrollHeight, from = opening ? 0 : w.offsetHeight, to = opening ? full : 0;
      f.__a = w.animate([{ height: from + 'px', opacity: opening ? 0 : 1 }, { height: to + 'px', opacity: opening ? 1 : 0 }],
        { duration: opening ? 240 : 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
      f.__a.onfinish = function () { f.__a = null; f.classList.remove('anim'); if (!opening) f.classList.add('shut'); };
      var shut = !opening; try { localStorage.setItem('good-rag-fold-' + key, shut ? '0' : '1'); } catch (e) {} };
    f.appendChild(extra ? h('div', { class: 'fhrow' }, [hd].concat(extra)) : hd); f.appendChild(h('div', { class: 'fbw' }, [h('div', { class: 'fb' }, kids)]));
    return f;
  }

  // held by its right edge, so collapsing folds it into the corner instead of leaving the button over the page
  function place(panel, r, y) {
    r = Math.max(8, Math.min(innerWidth - 52, r)); y = Math.max(8, Math.min(innerHeight - 52, y));
    panel.__r = r; panel.__y = y; panel.style.right = r + 'px'; panel.style.top = y + 'px';
  }
  /* open({ mini: true, beside: element }): the button sits in the margin left of that element's words, where they are with the page at the top,
     and stays there on screen however far the page is scrolled. The panel opens out of it, further left, when the margin has room.
     open({ beside: element }) starts with the panel open. Moving it by hand ends this */
  var perch = null, HOME = { r: 20, y: 20 };
  function spot() {
    if (!perch || !perch.isConnected) return HOME;
    var g = document.createRange(); g.selectNodeContents(perch); var q = g.getBoundingClientRect ? g.getBoundingClientRect() : null;
    if (!q || !q.width || q.left < 68) return HOME;
    var mid = q.top + q.height / 2;
    try {                                                                  // level with the capitals, not with the line box
      var cs = getComputedStyle(perch), c = document.createElement('canvas').getContext('2d'); c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      var m = c.measureText('H'), box = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
      if (box) mid = q.top + (q.height - box) / 2 + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent / 2;
    } catch (e) {}
    return { r: innerWidth - q.left + 15, y: mid + scrollY - 22, room: q.left - 15 };                // in the margin, left of the words
  }
  // where the panel opens: where the button is if the margin holds it, otherwise the corner, so it never covers the words
  function den() { var s = spot(); return s.room >= 284 ? s : HOME; }
  /* The panel changes length as things are picked, fixed and reset. Every such change is played, not jumped to: the foot glides, what stays
     moves with it, what is new fades in. Read from the page after each change, so nothing that changes the panel has to know about it */
  var lay = null, plays = [];
  function swell() {
    var p = host && !morphing && root.querySelector('.panel:not(.mini)'); if (!p) { lay = null; plays.forEach(function (a) { a.onfinish = null; a.cancel(); }); plays = []; if (host) root.querySelector('.body').classList.remove('swell'); return; }
    var b = p.querySelector('.body'), els = [].slice.call(b.querySelectorAll('.page>*,.list,.target,#ctl>*')), old = lay, live = plays.length;
    var top0 = p.getBoundingClientRect().top, from = live ? b.getBoundingClientRect().height : old && old.h;
    var off = live ? els.map(function (el) { return parseFloat((getComputedStyle(el).translate || '').split(' ')[1]) || 0; }) : [];
    plays.forEach(function (a) { a.onfinish = null; a.cancel(); }); plays = []; b.classList.remove('swell');
    if (perch) {                                                             // beside the words it keeps its place, and moves up only as far as a longer panel needs
      if (p.__glide) p.__glide.cancel();
      var s = den();
      place(p, s.r, Math.min(s.y, innerHeight - 8 - p.offsetHeight));
    }
    var box = b.getBoundingClientRect(), h1 = b.offsetHeight, dy = top0 - p.getBoundingClientRect().top;
    lay = { h: h1, els: els, at: els.map(function (el) { var q = el.getBoundingClientRect(); return q.height ? q.top - box.top + b.scrollTop : null; }) };
    if (!from || !b.animate || b.querySelector('.fold.anim') || Math.abs(from - h1) < 2 && Math.abs(dy) < 1 || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    var T = { duration: 460, easing: 'cubic-bezier(.32,.72,0,1)' };
    if (perch && Math.abs(dy) >= 1) p.__glide = p.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], T);
    b.classList.add('swell');
    plays.push(b.animate([{ height: from + 'px' }, { height: h1 + 'px' }], T));
    plays[0].onfinish = function () { plays = []; b.classList.remove('swell'); };
    els.forEach(function (el, i) {
      var now = lay.at[i], k = old ? old.els.indexOf(el) : -1, was = k < 0 ? null : old.at[k]; if (now === null) return;
      if (was === null) plays.push(el.animate([{ opacity: 0, translate: '0 -6px' }, { opacity: 1, translate: '0 0' }], { duration: 320, delay: 90, easing: 'ease-out', fill: 'backwards' }));
      else { var d = was + (off[i] || 0) - now; if (Math.abs(d) >= 1) plays.push(el.animate([{ translate: '0 ' + d + 'px' }, { translate: '0 0' }], T)); }
    });
  }
  function enter() {
    var p = root.querySelector('.panel');
    if (p.animate && !matchMedia('(prefers-reduced-motion:reduce)').matches) p.animate([{ opacity: 0, translate: '-28px 0' }, { opacity: 1, translate: '0 0' }], { duration: 900, easing: 'cubic-bezier(.16,1,.3,1)' });
  }
  function settle(now) {
    var p = perch && host && root.querySelector('.panel.mini'); if (!p || morphing) return;
    var s = spot(), r0 = p.__r, y0 = p.__y, a = p.getBoundingClientRect(); place(p, s.r, s.y);
    if (p.__r === r0 && p.__y === y0) return;
    if (p.__glide) p.__glide.cancel();
    if (now || !p.animate || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    var b = p.getBoundingClientRect();
    p.__glide = p.animate([{ transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px)' }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3,0,.1,1)' });
  }
  function drag(panel, handle) {
    var sx, sy, ox, oy, moving = false;
    handle.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.ib') && !panel.classList.contains('mini')) return;
      sx = e.clientX; sy = e.clientY; ox = panel.__r; oy = panel.__y; moving = false; panel.__dragged = false;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', function (e) {
      if (sx === undefined) return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moving && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!moving) { perch = null; if (panel.__glide) panel.__glide.cancel(); }          // moved by hand: it stays where it is put
      moving = true; panel.__dragged = true;
      place(panel, ox - dx, oy + dy);
    });
    handle.addEventListener('pointerup', function () {
      if (moving) try { localStorage.setItem('good-rag-pos', JSON.stringify({ r: panel.__r, y: panel.__y })); } catch (e) {}
      sx = undefined; setTimeout(function () { panel.__dragged = false; }, 0);
    });
  }

  /* tracking track: letter-like hairlines; the allowance opens symmetrically from 0,
     purple inside, then a halftone fade (a few units over is tolerated), grey beyond */
  function tween(cv, to, max) {
    if (!cv) return;
    if (cv.__v == null) cv.__v = to;
    cv.__to = to; cv.__max = max;
    if (cv.__raf) return;
    (function step() {
      cv.__v += (cv.__to - cv.__v) * 0.25;
      if (Math.abs(cv.__to - cv.__v) < 0.02) cv.__v = cv.__to;
      drawTrack(cv, cv.__v, cv.__max);
      cv.__raf = cv.__v !== cv.__to ? requestAnimationFrame(step) : 0;
    })();
  }
  /* material-style: a hairline, the allowance in purple, dot handles; a value pin shows while you hover or drag */
  function drawTrack(cv, v, max) {
    var dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    var c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    var cx = W / 2, half = W / 2 - 8, bw = v / max * half, my = H / 2;
    c.fillStyle = 'rgba(14,14,14,.16)'; c.fillRect(8, my - 1, W - 16, 2);
    [8, W - 8].forEach(function (x) { c.beginPath(); c.arc(x, my, 2, 0, 7); c.fill(); });
    if (bw > 0) { c.fillStyle = '#0e0e0e'; c.fillRect(cx - bw, my - 1, bw * 2, 2); }
    c.fillStyle = '#0e0e0e'; c.fillRect(cx - 0.5, my - 4, 1, 8);
    [cx - bw, cx + bw].forEach(function (x) { c.beginPath(); c.arc(x, my, 5, 0, 7); c.fill(); });
    var pin = cv.parentNode && cv.parentNode.querySelector('.pin');
    if (pin) { pin.style.left = (cx + bw) + 'px'; pin.firstChild.textContent = '±' + Math.round(v); }
  }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

  function setSym(sy, k, key) { sy.style.setProperty('--k', k.toFixed(4)); sy.style.setProperty('--kr', Math.min(1, k * E.openShare(S.level, key)).toFixed(4)); }
  function sync() {
    syncPage();
    SLIDERS.forEach(function (s) {
      var inp = root.querySelector('input[data-k=' + s[0] + ']');
      inp.value = S[s[0]];
      inp.style.setProperty('--p', ((S[s[0]] - s[2]) / (s[3] - s[2]) * 100) + '%');
      var sy = root.querySelector('[data-sym=' + s[0] + ']'); if (sy && !sy.classList.contains('drag')) setSym(sy, (S[s[0]] - s[2]) / (s[3] - s[2]), s[0]);
      root.querySelector('[data-v=' + s[0] + ']').textContent = s[5](S[s[0]], E.openShare(S.level, s[0]));
      if (s[6]) root.querySelector('[data-under=' + s[6] + ']').style.display = S[s[6]] ? '' : 'none';
    });
    root.querySelectorAll('.tg').forEach(function (b) { b.setAttribute('aria-pressed', String(!!S[b.dataset.k])); });
    var nAll = changed().length; $('ft').style.display = $('ftSep').style.display = current || nAll ? '' : 'none';
    $('scope').firstChild.style.display = current ? '' : 'none';
    $('reset').title = current && copyScope !== 'all' ? 'Put this paragraph back as it was' : 'Put every paragraph you changed back as it was'; $('reset').setAttribute('aria-label', current && copyScope !== 'all' ? 'Reset this paragraph' : 'Reset the whole page');
    $('scope').querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.s === (current ? copyScope : 'all'))); });
    var hn = (S.hand || []).length, bn = (S.breaks || []).length, parts = [];
    if (hn) parts.push(hn + (hn === 1 ? ' hand edit' : ' hand edits'));
    if (bn) parts.push(bn + (bn === 1 ? ' line break' : ' line breaks'));
    $('hand').style.display = hn || bn ? '' : 'none';
    $('handTxt').textContent = parts.join(', ');
    var list = $('list');
    list.innerHTML = '';
    REG.forEach(function (en) {
      var it = h('div', { class: 'item' + (en.el === current ? ' on' : '') + (same(en.S, en.code) ? '' : ' ed'), title: same(en.S, en.code) ? en.name : en.name + ': edited, copy the code to keep it' },
        [h('b'), h('span', { text: en.name }), h('i', { text: en.kind === 'react' ? 'useGoodRag' : en.kind === 'js' ? 'register' : 'data-good-rag' })]);
      it.onclick = function () { select(en.el); };
      it.onmouseenter = function () { listHover = en.el; };
      it.onmouseleave = function () { listHover = null; };
      list.appendChild(it);
    });
    list.style.display = REG.length ? '' : 'none';
    $('ba').setAttribute('data-tip', orig ? 'Back to Good Rag' : 'Show the original page');
    $('ba').classList.toggle('on', !!orig);
    var t = $('tinfo');
    if (current) {
      var cs = getComputedStyle(current), fam = cs.fontFamily.split(',')[0].replace(/["']/g, '');
      t.innerHTML = '<b>' + (group.length ? group.length + 1 + ' paragraphs' : 'This paragraph') + '</b>';
    } else t.innerHTML = '<span>Click any paragraph to adjust it</span>';
    root.querySelector('.body').classList.toggle('none', !current); bare(); $('ctl').style.display = current || nAll ? 'grid' : 'none';
    if (current) { knows = true; if ($('toast').classList.contains('hint')) $('toast').classList.remove('show'); }
    var st = $('stats'), ln = $('lines');
    ln.innerHTML = '';
    if (lastStats && current && showing === 'after') {
      var tr = lastStats.track;
      st.innerHTML = cell('Lines', lastStats.lines) + cell('Edge', Math.round(lastStats.edgeMin * 100) + '\u2013' + Math.round(lastStats.edgeMax * 100) + '%') +
        cell('Tracking', tr[0] === 0 && tr[1] === 0 ? '0' : signed(tr[0]) + ' / ' + signed(tr[1])) + cell('Breaks moved', lastStats.moved);
      ln.appendChild(h('div', { class: 'ln lh' }, [h('small', { text: '#' }), h('small', { text: 'Line length' }),
        h('span', { title: 'Tracking change, 1/1000 em (InDesign units)', text: 'Track' }), h('span', { title: 'Word spacing change, % of a normal space', text: 'Space' })]));
      lastStats.perLine.forEach(function (l, i) {
        var mark = l.kind === 'pulled' ? '\u2191' : l.kind === 'pushed' ? '\u21b5' : l.hyphen ? '-' : '';
        var row = h('div', { class: 'ln', title: describe(l) }, [h('small', { text: String(i + 1) }), h('div', { class: 'bar' }, [h('i', { style: 'width:' + Math.min(100, Math.round((l.width || 0) * 100)) + '%' })]),
          h('span', { class: l.tracking ? '' : 'o', text: l.tracking ? signed(l.tracking) : '0' }), h('span', { class: l.wordSpacing ? '' : 'o', text: l.wordSpacing ? signed(l.wordSpacing) + '%' : '0' })]);
        row.onmouseenter = function () { lineHover = i; };
        row.onmouseleave = function () { lineHover = -1; };
        ln.appendChild(row);
      });
    } else if (current) {
      var b0 = E.before(current);
      st.innerHTML = cell('Lines', b0.lines) + cell('Edge', Math.round(b0.edgeMin * 100) + '\u2013' + Math.round(b0.edgeMax * 100) + '%') + cell('Last line', Math.round(b0.last * 100) + '%') + cell('Showing', 'Original');
    } else st.innerHTML = cell('Lines', '\u2013') + cell('Edge', '\u2013') + cell('Tracking', '\u2013') + cell('Breaks moved', '\u2013');
  }
  function signed(v) { return v > 0 ? '+' + v : v < 0 ? '\u2212' + (-v) : '0'; }
  function quote(ws) { return '\u201c' + ws.join(' ') + '\u201d'; }
  // in words: what was done to one line
  function describe(l) {
    var out = [];
    if (l.kind === 'pulled') out.push('Pulled ' + quote(l.moved) + ' up from the next line');
    else if (l.kind === 'pushed') out.push('Soft break: ' + quote(l.moved) + ' moved to the next line');
    else out.push('Breaks where the text wraps by itself');
    if (l.hyphen) out.push('hyphenated');
    out.push(l.tracking ? 'tracking ' + signed(l.tracking) : 'tracking unchanged');
    if (l.wordSpacing) out.push('word spacing ' + signed(l.wordSpacing) + '%');
    return out.join(', ');
  }
  function cell(k, v) { return '<div><small>' + k + '</small><b>' + v + '</b></div>'; }
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }

  var pending = 0, copyScope = 'one';
  function edit() { if (orig) pageOriginal(false); else run(); }   /* changing a setting brings Good Rag back on screen */
  function run() {
    if (!current || showing === 'before') return;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(function () {
      current.__grOff = false;
      lastStats = E.ragWith(current, S);
      if (!lastStats && chk && !group.length) { chk.forget(current); syncPage(); }      // these words can't be set any better here: stop asking
      if (touched.indexOf(current) < 0) touched.push(current);
      var en = entryOf(current);
      if (en) { en.S = E.norm(S); store.set(en.name, same(en.S, en.code) ? null : en.S); }
      group.forEach(function (g) {
        var gs = E.norm(S); gs.hand = g.__goodrag && g.__goodrag.S ? g.__goodrag.S.hand || [] : []; gs.breaks = g.__goodrag && g.__goodrag.S ? g.__goodrag.S.breaks || [] : []; gs.at = g.__goodrag && g.__goodrag.S ? g.__goodrag.S.at : 0;
        E.ragWith(g, gs);
        if (touched.indexOf(g) < 0) touched.push(g);
        var ge = entryOf(g); if (ge) { ge.S = gs; store.set(ge.name, same(ge.S, ge.code) ? null : ge.S); }
      });
      if (keepSel) { var k = keepSel; keepSel = null; try { E.selectRange(current, k[0], k[1]); } catch (e2) {} }
      sync(); placeSeltool();
    });
  }

  // ---- picking ----
  function candidate(t) {
    if (t && t.closest && t.closest('[data-good-rag-check=off]')) return null;     // the page says: leave this alone
    if (t && t.checkVisibility && !t.checkVisibility()) return null;               // folded away (a closed section still has a size in some browsers)
    for (var el = t; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el === host) return null;
      var d = getComputedStyle(el).display;
      if (d === 'block' || d === 'list-item' || d === 'table-cell' || d === 'flow-root' || d === '-webkit-box' || (d === 'inline-block' && E.wordCount(el.textContent) > 7)) {
        var txt = el.textContent.replace(/\s+/g, ' ').trim();
        if (el.tagName === 'SPAN' && E.handLines(el.parentElement)) return el.parentElement;     // one line of a paragraph broken by hand
        if (E.wordCount(txt) < 4 || E.holdsList(el)) return null;     // a list item, or a typed list, can be picked; a whole list cannot
        // a row of cards can be laid out in ways that look like lines of one text: with whole paragraphs or list items inside, it is not a paragraph.
        // Set inline they are only parts of one ("Three-mic array." as a heading, then the sentence), and that is a paragraph
        if ([].some.call(el.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,table,article,section'), function (b) { return /\S/.test(b.textContent) && getComputedStyle(b).display !== 'inline'; })) return null;
        if (E.handLines(el)) return el;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
          var cd = getComputedStyle(c).display;
          if ((cd === 'block' || cd === 'list-item' || cd === 'flex' || cd === 'grid') && /\S/.test(c.textContent) && !/absolute|fixed/.test(getComputedStyle(c).position) && !c.classList.contains('ar-fit')) return null;
        }
        return el;
      }
    }
    return null;
  }
  var tagFor = null, tagRoom = 0, hoverEl = null, listHover = null, lineHover = -1;
  // while the panel is open, any paragraph is one click away: hover outlines it, click tunes it
  // the paragraph under the pointer. Many pages lay an empty layer over their text (a canvas, a link area, an animation):
  // then look beneath it, first at what the browser finds there, then at the paragraphs that are marked or already set
  function at(e) {
    var t = e.target, c = candidate(t), x = e.clientX, y = e.clientY;
    if (c || !t || !t.closest || t.closest('button,input,select,textarea,label,video[controls],[data-good-rag-check=off]')) return c;
    var pop = t.closest('dialog,[role=dialog],[aria-modal=true]'), ok = function (el) { return el && (!pop || pop.contains(el)) && seen(el); };
    var deep = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    for (var i = 0; i < deep.length; i++) { c = candidate(deep[i]); if (ok(c)) return c; }
    var all = (current ? [current] : []).concat(chk ? chk.pending().map(function (it) { return it.el; }) : [], touched), best = null, size = Infinity;
    all.forEach(function (el) {
      var r = el.getBoundingClientRect(), a = r.width * r.height;
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && a < size && ok(el)) { best = el; size = a; }
    });
    return best;
  }
  /* the label beside a paragraph is a button: it stays while the pointer is on it or crossing the gap to it,
     and for a moment after the pointer leaves the paragraph */
  var leaving = 0;
  function hover(el) { clearTimeout(leaving); leaving = 0; hoverEl = el; }
  function toTag(e) {
    if (!hoverEl || !overlay.tag.classList.contains('act')) return false;
    var t = overlay.tag.getBoundingClientRect(), r = hoverEl.getBoundingClientRect(), beside = t.left >= r.right;
    return e.clientX >= (beside ? r.right : t.left) - 4 && e.clientX <= t.right + 4 && e.clientY >= t.top - 4 && e.clientY <= (beside ? t.bottom : r.top) + 4;
  }
  function onMove(e) {
    if (toTag(e)) { hover(hoverEl); return; }
    if (e.composedPath && e.composedPath().indexOf(host) >= 0) { hover(null); return; }
    var c = at(e); if (c === current || group.indexOf(c) >= 0) c = null;
    if (c && c !== hoverEl && !isFixed(c) && E.lineBoxes(c).length < 2) c = null;      // one line has no rag to improve. A click still picks it
    if (c || !hoverEl) hover(c);
    else if (!leaving) leaving = setTimeout(function () { hover(null); }, 350);
  }
  function onClick(e) {
    if (e.composedPath && e.composedPath().indexOf(host) >= 0) return;
    var c = at(e);
    if (!c) {
      /* a click on empty page deselects; the rag stays applied */
      var gs = getSelection();
      if (current && !e.shiftKey && (!gs || gs.isCollapsed)) { current = null; group = []; lastStats = null; lineHover = -1; if (seltool) seltool.style.display = 'none'; sync(); }
      return;
    }
    pick(c, e);
  }
  function pick(c, e) {
    // shift-click adds or removes a paragraph; they all take the same settings
    if (e.shiftKey && current) {
      e.preventDefault(); e.stopPropagation(); hover(null);
      getSelection().removeAllRanges();
      if (c === current) { if (!group.length) return; select(group.shift(), true); return; }
      var gi = group.indexOf(c);
      if (gi >= 0) group.splice(gi, 1);
      else if (!c.contains(current) && !current.contains(c)) { group.push(c); E.original(c); watch(c); }
      run(); sync(); return;
    }
    if (c === current) return;
    e.preventDefault(); e.stopPropagation();
    hover(null);
    group = [];
    select(c);
  }
  function startPick() {
    if (picking) return;
    picking = true;
    overlay.tag.onmousedown = function (e) { e.preventDefault(); };          // keep the page's focus and selection
    overlay.tag.onclick = function (e) { if (hoverEl) pick(hoverEl, e); };
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    if (host) sync();
  }
  function stopPick() {
    picking = false; hover(null);
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    sync();
  }
  function select(el, keepS) {
    group = group.filter(function (g) { return g !== el; });
    current = el; showing = orig ? 'before' : 'after'; lastStats = null;   /* picking a paragraph while the original shows keeps it original */
    watch(el);
    var en = entryOf(el);
    // hand tracking belongs to one paragraph: a new paragraph keeps the settings but not the ranges
    if (keepS) { S = E.norm(S); S.hand = el.__goodrag && el.__goodrag.S ? el.__goodrag.S.hand || [] : []; S.breaks = el.__goodrag && el.__goodrag.S ? el.__goodrag.S.breaks || [] : []; S.at = el.__goodrag && el.__goodrag.S ? el.__goodrag.S.at : 0; }
    else if (en) S = E.norm(en.S); else if (el.__goodrag) S = E.norm(el.__goodrag.S);
    else { S = pageSettings(); S.hand = []; S.breaks = []; delete S.width; }   // so does a dragged width
    touched = touched.filter(function (t) {
      if (t !== el && (el.contains(t) || t.contains(el))) { E.restore(t); t.__goodrag = null; return false; }
      return true;
    });
    E.original(el);
    run(); sync();
  }

  // overlays follow the page (scroll, resize, reflow)
  function box(o, el, pad) {
    pad = pad || 0;
    if (!el) { o.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    o.style.display = 'block';
    o.style.left = r.left - pad + 'px'; o.style.top = r.top - pad * .25 + 'px'; o.style.width = r.width + pad * 2 + 'px'; o.style.height = r.height + pad * .5 + 'px';
  }
  /* is the element actually showing? pinned headings fade out or slide away while you scroll */
  function seen(el) {
    if (!el || !el.isConnected) return false;
    var r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || !r.width) return false;
    for (var a = el, op = 1; a && a.nodeType === 1; a = a.parentElement) {
      var cs = getComputedStyle(a);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      op *= parseFloat(cs.opacity); if (op < 0.08) return false;
    }
    return true;
  }
  function tick() {
    if (!host) return;
    if (chk) chk.tick();
    box(overlay.hover, hoverEl || listHover, 12);
    var lb = current && lineHover >= 0 ? E.lineBoxes(current)[lineHover] : null;
    if (lb) {
      overlay.line.style.display = 'block';
      overlay.line.style.left = lb.left - 3 + 'px'; overlay.line.style.top = lb.top + 'px';
      overlay.line.style.width = (lb.right - lb.left + 6) + 'px'; overlay.line.style.height = (lb.bottom - lb.top) + 'px';
    } else overlay.line.style.display = 'none';
    var vis = seen(current);
    box(overlay.sel, vis ? current : null);
    if (current && vis && showing === 'after' && !gripDrag && !current.closest('[data-good-rag-width=off]')) {   // a page can keep its columns fixed
      var gr = current.getBoundingClientRect();
      overlay.grip.style.display = 'block';
      overlay.grip.style.left = (gr.right - 4) + 'px'; overlay.grip.style.top = (gr.top + gr.height / 2 - 14) + 'px';
    } else if (!gripDrag) overlay.grip.style.display = 'none';
    while (groupOv.length < group.length) { var go = h('div', { class: 'ov sel' }); root.appendChild(go); groupOv.push(go); }
    groupOv.forEach(function (o, gi) { box(o, group[gi] && seen(group[gi]) ? group[gi] : null); });
    if (current) {
      var r = current.getBoundingClientRect(), cs = getComputedStyle(current);
      var x = E.ragsLeft(current) ? r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) : r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
      overlay.edge.style.display = 'block';
      overlay.edge.style.left = x + 'px'; overlay.edge.style.top = r.top + 'px'; overlay.edge.style.height = r.height + 'px';
    } else overlay.edge.style.display = 'none';
    if (hoverEl) {
      var hr = hoverEl.getBoundingClientRect();
      overlay.tag.style.display = 'block'; overlay.tag.classList.add('act');
      if (tagFor !== hoverEl) { tagFor = hoverEl; tagRoom = maxRight(hoverEl) - hr.right; }
      var beside = tagRoom >= 150;
      overlay.tag.textContent = isFixed(hoverEl) ? 'Adjust' : 'Improve rag';
      overlay.tag.style.left = (beside ? hr.right + 18 : hr.right - overlay.tag.offsetWidth) + 'px'; overlay.tag.style.top = Math.max(4, beside ? hr.top - 3 : hr.top - overlay.tag.offsetHeight - 6) + 'px';
    } else if (!gripDrag) { overlay.tag.style.display = 'none'; overlay.tag.classList.remove('act'); }
    raf = requestAnimationFrame(tick);
  }

  function copy(text, msg) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(msg, 0, 2600); }, function () {
      var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(msg, 0, 2600); } catch (e) { toast('Copy failed'); }
      ta.remove();
    });
  }
  // a newer Good Rag is out: one quiet line at the foot of the panel. A click copies the command that gets it
  var newer = null;
  function showUpdate(body) {
    if (!newer || !body || body.querySelector('#upd')) return;
    var b = h('button', { class: 'lk upd', id: 'upd', type: 'button', title: newer.command, text: 'Update available. Copy command' });
    b.onclick = function () { copy(newer.command, 'Copied. Run it in your terminal'); };
    body.appendChild(b);
  }
  function update(version, command) { newer = { version: version, command: command }; if (root) showUpdate(root.querySelector('.body')); }
  var tt = 0;
  function toast(msg, kind, ms) { var t = $('toast'); t.textContent = msg; t.className = 'toast ' + (kind || '') + (!kind && t.parentNode.getBoundingClientRect().bottom + 44 > innerHeight ? ' over' : '');   /* under the panel, never on it; above it when there is no room below */ void t.offsetWidth; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('show'); }, ms || 1300); }

  // ---- hand tracking: highlight words in the paragraph, then nudge their tracking ----
  var seltool = null, selRange = null, keepSel = null;
  function readSel() {
    selRange = null;
    var sel = getSelection();
    if (!current || !sel.rangeCount || sel.isCollapsed || showing !== 'after') return;
    var r = sel.getRangeAt(0);
    if (!current.contains(r.startContainer) || !current.contains(r.endContainer)) return;
    var a = E.offsetOf(current, r.startContainer, r.startOffset), b = E.offsetOf(current, r.endContainer, r.endOffset);
    if (b > a) selRange = [a, b, r];
  }
  var handMode = 't';
  function handAt(a, b, m) { m = m || handMode; var hd = S.hand || []; for (var i = 0; i < hd.length; i++) if (hd[i][0] === a && hd[i][1] === b && (hd[i][3] === 'w' ? 'w' : 't') === m) return hd[i]; return null; }
  // ---- undo: snapshots of every paragraph the panel has touched ----
  var hist = [];
  function clone(o) { return o ? JSON.parse(JSON.stringify(o)) : null; }
  function snap(more) {
    var els = touched.slice();
    (more || []).forEach(function (m) { if (els.indexOf(m) < 0) els.push(m); });
    if (current && els.indexOf(current) < 0) els.push(current);
    group.forEach(function (g) { if (els.indexOf(g) < 0) els.push(g); });
    return { current: current, group: group.slice(), S: clone(S),
      els: els.map(function (el) { return [el, el.__goodrag && !el.__grOff ? clone(el === current ? S : el.__goodrag.S) : null]; }) };
  }
  function checkpoint(more) {
    var sn = snap(more), last = hist[hist.length - 1];
    if (last && JSON.stringify(last.S) === JSON.stringify(sn.S) && last.current === sn.current && last.els.length === sn.els.length &&
        last.els.every(function (x, i) { return x[0] === sn.els[i][0] && JSON.stringify(x[1]) === JSON.stringify(sn.els[i][1]); })) return;
    hist.push(sn); if (hist.length > 100) hist.shift();
  }
  function undo() {
    var sn = hist.pop();
    if (!sn) { toast('Nothing to undo'); return; }
    sn.els.forEach(function (x) {
      var el = x[0], st = x[1], en = entryOf(el);
      if (!st) { E.restore(el); el.__goodrag = null; el.__grOff = true; touched = touched.filter(function (t) { return t !== el; }); if (en) store.set(en.name, null); }
      else { el.__grOff = false; E.restore(el); E.ragWith(el, E.norm(st)); if (touched.indexOf(el) < 0) touched.push(el); if (en) { en.S = E.norm(st); store.set(en.name, same(en.S, en.code) ? null : en.S); } }
    });
    current = sn.current; group = sn.group; S = E.norm(sn.S); showing = 'after';
    lastStats = null;
    if (current && !current.__grOff) run(); else sync();
  }

  /* tug the right edge of the selected paragraph to change its measure */
  var gripDrag = null;
  /* how far right a paragraph may grow: the screen, or whatever sits beside it (the next column, an image) */
  // the same on the other side, for text whose rag is on the left
  function maxLeft(el) {
    var r = el.getBoundingClientRect(), edge = 12, gap = Math.max(12, parseFloat(getComputedStyle(el).fontSize) || 0);
    for (var a = el; a && a !== document.body && a.parentElement; a = a.parentElement) {
      for (var s = a.parentElement.firstElementChild; s; s = s.nextElementSibling) {
        if (s === a || s === host) continue;
        var b = s.getBoundingClientRect(), cs = getComputedStyle(s), media = 'img,video,svg,canvas,iframe';
        if (!b.width || !b.height || b.right > r.right - 40 || b.bottom <= r.top || b.top >= r.bottom || cs.position === 'fixed' || cs.visibility === 'hidden') continue;
        if (/\S/.test(s.textContent) || s.matches(media) || s.querySelector(media)) edge = Math.max(edge, b.right + gap);
      }
    }
    return edge;
  }
  function roomBeside(el, left) { var r = el.getBoundingClientRect(); return left ? r.left - maxLeft(el) : maxRight(el) - r.right; }
  function maxRight(el) {
    var r = el.getBoundingClientRect(), edge = innerWidth - 32, gap = Math.max(12, parseFloat(getComputedStyle(el).fontSize) || 0);
    for (var a = el; a && a !== document.body && a.parentElement; a = a.parentElement) {
      for (var s = a.parentElement.firstElementChild; s; s = s.nextElementSibling) {
        if (s === a || s === host) continue;
        var b = s.getBoundingClientRect();
        if (!b.width || !b.height || b.left < r.left + 40 || b.bottom <= r.top || b.top >= r.bottom) continue;
        var cs = getComputedStyle(s);
        if (cs.position === 'fixed' || cs.visibility === 'hidden') continue;
        var media = 'img,video,svg,canvas,iframe';
        if (!/\S/.test(s.textContent) && !s.matches(media) && !s.querySelector(media)) continue;
        edge = Math.min(edge, b.left - gap);
      }
    }
    return edge;
  }
  function initGrip() {
    var g = overlay.grip;
    g.addEventListener('pointerdown', function (e) {
      if (!current) return;
      e.preventDefault(); e.stopPropagation(); g.setPointerCapture(e.pointerId); checkpoint();
      var r = current.getBoundingClientRect();
      gripDrag = { x: e.clientX, w: r.width, top: r.top + r.height / 2 - 14 }; g.classList.add('on');
      g.onpointermove = function (ev) {
        var lim = Math.floor(maxRight(current) - current.getBoundingClientRect().left);
        var w = Math.max(80, Math.min(lim, Math.round(gripDrag.w + ev.clientX - gripDrag.x)));
        S.width = w; S.past = !!current.parentElement && current.getBoundingClientRect().left + w > current.parentElement.getBoundingClientRect().right + 1; g.style.left = (current.getBoundingClientRect().left + w - 4) + 'px';
        overlay.tag.classList.remove('act'); overlay.tag.style.display = 'block'; overlay.tag.textContent = w + 'px';
        overlay.tag.style.left = (ev.clientX + 12) + 'px'; overlay.tag.style.top = (ev.clientY - 10) + 'px';
        sync(); edit();
      };
      g.onpointerup = g.onpointercancel = function (ev) {
        /* let go near a width that rags well and it settles there; hold Option to keep the exact width */
        if (ev.type === 'pointerup' && !ev.altKey && S.width && current) {
          var sw = E.settle(current, S, S.width, Math.floor(maxRight(current) - current.getBoundingClientRect().left));
          if (sw !== S.width) { S.width = sw; edit(); toast('Settled at ' + sw + 'px'); }
        }
        g.onpointermove = null; gripDrag = null; g.classList.remove('on'); overlay.tag.style.display = 'none'; };
    });
    g.addEventListener('dblclick', function (e) { e.preventDefault(); if (!current || !S.width) return; checkpoint(); delete S.width; S = E.norm(S); sync(); edit(); toast('Width reset'); });
  }
  function nudge(d, clear) {
    readSel();
    if (!selRange) return;
    checkpoint();
    if (handMode === 'w' && !clear && !/\S\s+\S/.test(getSelection().toString())) return;
    if (handMode === 'w') d *= 5;   /* a space is ~0.25em: 1% would be invisible, so word spacing moves in 5% steps */
    var a = selRange[0], b = selRange[1], hd = (S.hand || []).slice(), x = handAt(a, b);
    if (clear) hd = hd.filter(function (y) { return y !== x; });
    else if (x) { var v = Math.max(-100, Math.min(100, x[2] + d)); hd = hd.map(function (y) { return y === x ? (handMode === 'w' ? [a, b, v, 'w'] : [a, b, v]) : y; }).filter(function (y) { return y[2]; }); }
    else hd.push(handMode === 'w' ? [a, b, d, 'w'] : [a, b, d]);
    S.hand = hd; keepSel = [a, b];
    sync(); edit();
  }
  /* a line break goes before one whole word; it lives in the settings, so every width keeps it */
  function wordAt(a, b) {
    var sel = getSelection().toString();
    var lead = sel.length - sel.replace(/^\s+/, '').length, trail = sel.length - sel.replace(/\s+$/, '').length, core = sel.trim();
    if (!core || /\s/.test(core)) return -1;
    return a + lead;
  }
  function breakOn(off) { return (S.breaks || []).indexOf(off) >= 0; }
  function toggleBreak() {
    readSel(); if (!selRange) return;
    var off = wordAt(selRange[0], selRange[1]); if (off <= 0) return;
    checkpoint();
    var bs = (S.breaks || []).slice(), i = bs.indexOf(off);
    if (i >= 0) bs.splice(i, 1); else bs.push(off);
    S.breaks = bs; S.at = bs.length ? E.fontFor(current, S.width > 0 ? 0 : current.__grHand).width : 0; keepSel = [selRange[0], selRange[1]];
    sync(); edit(); toast(i >= 0 ? 'Line break removed' : 'Line break added');
  }
  function placeSeltool() {
    if (!seltool) return;
    readSel();
    if (!selRange) { seltool.style.display = 'none'; return; }
    var rc = selRange[2].getBoundingClientRect(), x = handAt(selRange[0], selRange[1]);
    var multi = /\S\s+\S/.test(getSelection().toString());
    seltool.classList.toggle('nows', handMode === 'w' && !multi);
    seltool.querySelector('.hint').textContent = handMode === 'w' ? 'Select two or more words' : 'Select one word';
    var isB = handMode === 'b', wo = isB ? wordAt(selRange[0], selRange[1]) : -1;
    seltool.classList.toggle('mb', isB); seltool.classList.toggle('one', wo > 0);
    var bb = seltool.querySelector('.brk'); bb.textContent = breakOn(wo) ? 'Remove break' : 'Break before \u21b5'; bb.classList.toggle('on', breakOn(wo));
    root.getElementById('selV').textContent = (x ? (x[2] > 0 ? '+' + x[2] : '\u2212' + -x[2]) : '0') + (handMode === 'w' && x ? '%' : '');
    seltool.style.display = 'flex';
    seltool.style.left = Math.max(8, Math.min(innerWidth - seltool.offsetWidth - 8, rc.left + rc.width / 2 - seltool.offsetWidth / 2)) + 'px';
    seltool.style.top = Math.max(8, rc.top - seltool.offsetHeight - 8) + 'px';
  }
  document.addEventListener('selectionchange', function () { if (host) placeSeltool(); });
  addEventListener('scroll', function () { if (host) placeSeltool(); }, true);
  document.addEventListener('keydown', function (e) {
    if (host && (e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
      var ae = document.activeElement;
      if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
      e.preventDefault(); e.stopPropagation(); undo(); return;
    }
    if (host && (e.key === 'Backspace' || e.key === 'Delete')) {
      readSel();
      if (selRange && handMode === 'b' && breakOn(wordAt(selRange[0], selRange[1]))) { e.preventDefault(); e.stopPropagation(); toggleBreak(); return; }
      if (selRange && handAt(selRange[0], selRange[1])) { e.preventDefault(); e.stopPropagation(); nudge(0, true); toast(handMode === 'w' ? 'Word spacing removed' : 'Tracking removed'); }
      return;
    }
    if (!host || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    readSel(); if (!selRange) return;
    e.preventDefault(); e.stopPropagation();
    nudge((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1));
  }, true);

  // page.js sets the paragraphs again when their column changes; while the panel is open it asks first
  P.panel.hold = function () { return !!orig; };                                  // the eye is showing the original page
  P.panel.set = function (el) { if (el !== current || !host) return false; if (showing === 'after') run(); return true; };

  function open(opts) {
    var fresh = !host; if (fresh) build();
    host.style.display = '';
    if (opts && opts.beside) perch = opts.beside;
    if (fresh && perch) place(root.querySelector('.panel'), HOME.r, HOME.y);
    if (opts && opts.select) select(opts.select);
    // collapsed, it only marks the page: links and text keep working until you open it
    if (opts && opts.mini) {
      shrink(fresh);
      if (fresh && perch) {                                               // floats in beside the words
        settle(true); enter();
      }
    } else if (fresh && perch && !current) {
      var d = den(); if (d.room) { place(root.querySelector('.panel'), d.r, d.y); enter(); startPick(); hint(); }
      else { shrink(true); settle(true); enter(); }                      // no room in the margin: the button, not a panel over the words
    } else { grow(); if (fresh && perch) { var dn = den(); place(root.querySelector('.panel'), dn.r, dn.y); } startPick(); }
    if (!opts || opts.check !== false) startCheck();
    if (current) watch(current);
    return api;
  }
  // the X folds the panel into the small round button: rags and red marks stay, the page is yours again
  function shrink(now) {
    var p = root.querySelector('.panel'), on = now !== true && !p.classList.contains('mini') && !!p.offsetWidth; host.setAttribute('mini', '');
    current = null; group = []; lastStats = null; lineHover = -1; listHover = null; if (seltool) seltool.style.display = 'none';
    stopPick();
    var r = p.__r, y = p.__y, b = p.__btn, back = perch ? spot() : b && b.pr === r && b.py === y ? b : { r: r, y: y };       // back to where the button was, unless the panel was moved
    morph(p, false, on, r - back.r, back.y - y, function () { p.classList.add('mini'); place(p, back.r, back.y); p.__btn = null; setTimeout(settle, 0); });
  }
  // the round button counts the paragraphs as they are found: 1, 2, 3, and the last one lands with a bounce. One fixed is one less
  var counting = 0, goal = 0;
  function count(pill, n) {
    var c = pill.querySelector('i'), now = +c.textContent || 0, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
    function show(v) { c.textContent = v || ''; pill.classList.toggle('none', !v); }
    if (n === goal && (counting || n === now)) { if (!n) show(0); return; }
    goal = n; clearTimeout(counting); counting = 0;
    if (calm || !c.animate || !root.querySelector('.panel.mini')) { show(n); return; }
    var by = Math.max(1, Math.ceil((n - now) / 8));                        // a long page still counts in about a second
    (function step() {
      now = n > now ? Math.min(n, now + by) : n; counting = 0; show(now);
      var el = now ? c : pill.querySelector('svg'), last = now === n;
      el.animate(last ? [{ scale: .75 }, { scale: 1.18, offset: .4 }, { scale: .96, offset: .7 }, { scale: 1 }] : [{ scale: .86 }, { scale: 1 }], { duration: last ? 520 : 150, easing: 'cubic-bezier(.3,0,.3,1)' });
      if (!last) counting = setTimeout(step, 170);
    })();
  }
  function grow() {
    var p = root.querySelector('.panel'); if (morphing) morphing();
    if (!p.classList.contains('mini')) return;
    if (p.__glide) p.__glide.cancel();
    var r = p.__r, y = p.__y;
    if (perch) { var s = den(); p.__r = s.r; p.__y = s.y; }
    p.classList.remove('mini'); host.removeAttribute('mini');
    place(p, Math.min(p.__r, innerWidth - 284), Math.min(p.__y, innerHeight - 8 - (perch ? p.offsetHeight : Math.min(640, innerHeight - 16))));   // always room for the whole panel
    p.__btn = { r: r, y: y, pr: p.__r, py: p.__y };
    morph(p, true, true, p.__r - r, y - p.__y);
  }
  // one shape between the 44px circle and the panel, held by its top right corner. dx, dy: how far apart the two sit
  var morphing = null;
  function morph(p, opening, animate, dx, dy, done) {
    if (morphing) morphing();
    if (!animate || !p.animate || matchMedia('(prefers-reduced-motion:reduce)').matches) { if (done) done(); return; }
    var skin = h('div', { class: 'skin' }), num = root.querySelector('.pill').cloneNode(true), dot = num.querySelector('u'), full = !num.classList.contains('none');
    skin.appendChild(num); p.appendChild(skin); p.classList.add('morph');
    // the pink circle itself opens up and clears to white, so it is one shape all the way
    if (full) dot.remove();
    var T = { duration: opening ? 460 : 340, easing: opening ? 'cubic-bezier(.22,1,.36,1)' : 'cubic-bezier(.64,0,.78,0)', fill: 'both', direction: opening ? 'normal' : 'reverse' }, runs = [];   // closing is played backwards, so its curve is turned round
    var go = function (el, frames, over) { runs.push(el.animate(frames, Object.assign({}, T, over))); };
    go(skin, [{ width: '44px', height: '44px', borderRadius: '22px' }, { width: '100%', height: '100%', borderRadius: '8px' }]);
    if (full) go(skin, [{ backgroundColor: '#f9e9e7' }, { backgroundColor: '#fff' }], { duration: 300, easing: 'ease-out' });
    go(p, [{ clipPath: 'inset(-8px -8px calc(100% - 52px) calc(100% - 52px))', transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { clipPath: 'inset(-8px -8px -8px -8px)', transform: 'translate(0px,0px)' }]);
    [].forEach.call(p.children, function (c) { if (c !== skin && !/toast|tipo/.test(c.className)) go(c, [{ opacity: 0, translate: opening ? '0 8px' : '0 0' }, { opacity: 1, translate: '0 0' }], opening ? { duration: 300, delay: 130 } : { duration: 120, easing: 'linear' }); });
    go(num, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: .7 }], opening ? { duration: 140, easing: 'ease-out' } : { duration: 150, delay: 190, easing: 'linear' });
    var timer = setTimeout(end, T.duration + 20);
    function end() {
      clearTimeout(timer); if (morphing !== end) return; morphing = null;
      if (done) done(); p.classList.remove('morph'); runs.forEach(function (a) { a.cancel(); }); skin.remove(); setTimeout(swell, 0);
    }
    morphing = end;
  }
  function close() {
    var was = !!host; if (morphing) morphing();
    stopPick();
    if (chk) { chk.stop(); chk = null; }
    clearTimeout(counting); counting = goal = 0;
    if (host) { host.remove(); host = null; cancelAnimationFrame(raf); }
    current = null; lastStats = null; group = []; groupOv = []; perch = null;
    if (was && api.onclose) api.onclose();
  }
  // restore every paragraph the panel touched
  function resetAll() { touched.forEach(function (el) { E.restore(el); }); touched = []; lastStats = null; if (host) sync(); }

  // paragraphs declared in code (page.js registers them): in dev, values tuned in the panel override the code values
  P.panel.adopt = function (en) { var o = devMode && store.get(en.name); if (o) en.S = E.norm(o); };
  P.panel.changed = function () { if (host) sync(); };
  P.panel.gone = function (el) { if (el === current) { current = null; lastStats = null; } if (host) sync(); };

  // dev mode: the panel lists every declared paragraph and keeps your tuning across reloads
  function dev() {
    devMode = true;
    REG.forEach(function (en) { var o = store.get(en.name); if (o) { en.S = E.norm(o); E.ragWith(en.el, en.S); } });
    open(REG.length && !current ? { select: REG[0].el } : null);
    return api;
  }

  // the line to paste back into your code
  /* every paragraph on the page that Good Rag is currently ragging, in page order */
  function changed() {
    var els = touched.slice();
    if (current && els.indexOf(current) < 0) els.push(current);
    els = els.filter(function (el) { return el.isConnected && el.__goodrag && !el.__grOff; });
    return els.sort(function (a, b) { return a.compareDocumentPosition(b) & 4 ? -1 : 1; });
  }
  function codeFor(el, S) {
    var en = el && entryOf(el), d = diff(E.norm(S)), json = JSON.stringify(d);
    var obj = json === '{}' ? '{}' : json.replace(/"(\w+)":/g, '$1: ').replace(/,/g, ', ').replace(/"/g, "'");
    if (en && en.kind === 'react') return "useGoodRag('" + en.name + "', " + obj + ')';
    if (en && en.kind === 'js') return "GoodRag.register(el, '" + en.name + "', " + obj + ')';
    return "data-good-rag='" + json.replace(/'/g, '&#39;') + "'";
  }

  var withPanel = { update: update, open: open, close: close, dev: dev, code: function (el) { var en = entryOf(el); return codeFor(el, en ? en.S : S); }, resetAll: resetAll, marked: function () { return chk ? chk.pending().map(function (it) { return it.el; }) : []; },
    select: function (el) { open({ select: el }); watch(el); } };
  for (var k in withPanel) api[k] = withPanel[k];
  // data-dev or ?goodrag asked for the panel before it was here
  if (P.pending) { P.pending = false; dev(); }
})();
})();
