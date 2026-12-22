/* Good Rag floating panel. Lives in a Shadow DOM so the host page's CSS never reaches it,
   and it never styles the host page (except the paragraph being ragged).
   GoodRag.open() / close() / apply(el, settings). Elements with data-good-rag='{...}'
   are ragged on load and on resize without the panel. */
(function () {
  var E = GoodRagEngine;
  var host = null, root = null, overlay = null, current = null, picking = false, S = E.norm({}), touched = [], group = [], groupOv = [];
  var showing = 'after', raf = 0, lastStats = null, orig = null;
  // the eye: every paragraph Good Rag set on this page goes back to how it was, then all come back
  function pageOriginal(on) {
    if (on) {
      var els = watched.concat(touched, group, current ? [current] : []).filter(function (el, i, a) { return a.indexOf(el) === i && el.isConnected && el.__goodrag && !el.__grOff; });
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
  var REG = [], devMode = false, me = document.currentScript;
  var store = { get: function (k) { try { return JSON.parse(localStorage.getItem('good-rag:' + k)); } catch (e) { return null; } },
    set: function (k, v) { try { v ? localStorage.setItem('good-rag:' + k, JSON.stringify(v)) : localStorage.removeItem('good-rag:' + k); } catch (e) {} } };
  function entryOf(el) { for (var i = 0; i < REG.length; i++) if (REG[i].el === el) return REG[i]; return null; }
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
        '- Plain HTML: add the data-good-rag attribute exactly as given, and load the tool once per page: import \'good-rag\' in the main script, or <script src="/goodrag.js"></script> before </body> if there is no build step (the file is node_modules/good-rag/goodrag.js).',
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

  /* Every paragraph Good Rag has set is set again when its column changes: a new width, a new type size at a
     breakpoint, a font that arrives late. It happens before the page is painted, so old breaks never show in a new column. */
  var lastW = new WeakMap(), watched = [];
  function shape(el) { var c = getComputedStyle(el), p = el.parentElement; return [el.clientWidth, p && el.__goodrag && el.__goodrag.S.width ? p.clientWidth + '/' + (innerWidth > 820) : '', c.fontSize, c.fontFamily, c.fontWeight, c.letterSpacing, c.textAlign].join('|'); }
  function reset(el, force) {
    if (orig) return;
    if (!el.isConnected || !el.clientWidth) return;
    var k = shape(el); if (!force && lastW.get(el) === k) return;
    var en = entryOf(el);
    if (!el.__grOff) {
      if (el === current && host) { if (showing === 'after') run(); }
      else if (en) E.ragWith(el, en.S);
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

  function attrSettings(el) { try { return JSON.parse(el.getAttribute('data-good-rag') || '{}'); } catch (e) { return {}; } }
  function auto() {
    var els = document.querySelectorAll('[data-good-rag]');
    for (var i = 0; i < els.length; i++) if (!entryOf(els[i])) register(els[i], null, attrSettings(els[i]), 'html');
    if (me && me.hasAttribute('data-dev') || /[?&]goodrag\b/.test(location.search)) dev();
  }

  // Declare a paragraph in code. In dev, values tuned in the panel override the code values
  // (kept in localStorage per name) until you copy them back. Returns an unregister function.
  function register(el, name, code, kind) {
    var en = entryOf(el);
    name = name || el.getAttribute('data-good-rag-name') || el.id || el.textContent.replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ').slice(0, 40);
    code = E.norm(code || {});
    if (!en) { en = { el: el, name: name, code: code, kind: kind || 'js', S: code }; REG.push(en); }
    else { en.name = name; en.code = code; en.kind = kind || en.kind; en.S = code; }
    var o = devMode && store.get(name);
    if (o) en.S = E.norm(o);
    lastW.set(el, shape(el));                                    // not before the fonts are in, and then once
    whenReady(function () { if (entryOf(el)) { if (el.clientWidth) reset(el, true); else lastW.delete(el); } });
    watch(el);
    if (host) sync();
    return function () {
      var i = REG.indexOf(en); if (i >= 0) REG.splice(i, 1);
      if (ro) ro.unobserve(el); watched = watched.filter(function (x) { return x !== el; });
      if (el === current) { current = null; lastStats = null; }
      if (host) sync();
    };
  }
  function whenReady(fn) { (document.fonts ? document.fonts.ready : Promise.resolve()).then(fn); }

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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
  else auto();

  var api = { update: update, open: open, close: close, dev: dev, register: register, code: function (el) { var en = entryOf(el); return codeFor(el, en ? en.S : S); }, list: function () { return REG.map(function (en) { return { name: en.name, el: en.el, settings: en.S, code: en.code }; }); }, apply: function (el, s) { var r = E.ragWith(el, s || {}); if (r) { el.__grOff = false; watch(el); } return r; }, restore: E.restore, resetAll: resetAll, engine: E, marked: function () { return chk ? chk.pending().map(function (it) { return it.el; }) : []; },
    select: function (el) { open({ select: el }); watch(el); } };
  window.GoodRag = api;
})();
