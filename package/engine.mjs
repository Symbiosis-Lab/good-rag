/* Good Rag | Jean Chen | MIT */
function createEngine() {
var module; // Keep the core’s CommonJS export local to the engine.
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
  var GUARD = '.ar-br,.ar-hy{display:inline!important;white-space:normal!important}' +
    '.ar-br::after{content:"\\A"!important;white-space:pre!important}.ar-hy::after{content:"-"!important}' +
    ':is(p,li,blockquote,figcaption,dd,dt,h1,h2,h3,h4,h5,h6):has(.ar-br, .ar-fit) .rag-br{display:none!important}';
  function guardStyle(el) {
    var root = el.getRootNode(), shadow = root.nodeType === 11, to = shadow ? root : document.head || document.documentElement;
    if (to.querySelector('#ar-guard')) return;
    var st = document.createElement('style'); st.id = 'ar-guard'; st.textContent = GUARD;
    to.appendChild(st);
    if (st.sheet) return;
    var sheet = new CSSStyleSheet(), own = shadow ? root : document;     // a content security policy refused the <style>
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

var AutoRag = createAutoRag(false);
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
    if (S.inset !== undefined && S.inset !== null) o.inset = Math.max(0, Math.min(DEFAULTS.inset, Math.round(+S.inset)));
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
        if (n.nodeType !== 1 || (n.classList && n.classList.contains('ar-hy'))) continue;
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
return GoodRagEngine;
}
// The runtime needs a canvas. Wait until the first paragraph so servers can import this module.
let engine;

export function apply(el, settings) {
  if (!engine) engine = createEngine();
  return engine.ragWith(el, settings);
}

export function restore(el) {
  if (engine) engine.release(el);
}
