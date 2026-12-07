/* Metalist Expert — interactive engineering illustrations.
   1. Casting solidification: a small finite-difference heat-flow model with
      latent heat, run live in the browser.
   2. Steel identification demo: composition -> grade, cycling through samples.
   3. Metal foam explorer: open-cell structure with adjustable porosity.
   4. Scroll reveals and number counters.
   All of it is progressive enhancement and respects prefers-reduced-motion. */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Run fn(visible) whenever an element enters or leaves the viewport. */
  function onVisible(el, fn) {
    if (!('IntersectionObserver' in window)) { fn(true); return; }
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { fn(e.isIntersecting); });
    }, { threshold: 0.15 }).observe(el);
  }

  /* Thermal colour scale used by casting simulation software:
     deep blue -> purple -> red -> orange -> yellow -> white */
  var STOPS = [
    [0.00, [26, 35, 126]], [0.22, [57, 73, 171]], [0.42, [142, 36, 170]],
    [0.60, [229, 57, 53]], [0.78, [251, 140, 0]], [0.91, [253, 216, 53]], [1.00, [255, 253, 231]]
  ];
  var LUT = (function () {
    var lut = new Uint8ClampedArray(256 * 3);
    for (var i = 0; i < 256; i++) {
      var t = i / 255, k = 1;
      while (k < STOPS.length - 1 && t > STOPS[k][0]) k++;
      var a = STOPS[k - 1], b = STOPS[k], u = (t - a[0]) / (b[0] - a[0] || 1);
      for (var c = 0; c < 3; c++) lut[i * 3 + c] = a[1][c] + (b[1][c] - a[1][c]) * u;
    }
    return lut;
  })();

  /* ------------------------------------------------------------------ 1. Casting */
  function CastingSim(fig) {
    var canvas = fig.querySelector('canvas');
    var status = fig.querySelector('[data-sim-status]');
    var clock = fig.querySelector('[data-sim-time]');
    var replay = fig.querySelector('[data-sim-replay]');
    var ctx = canvas.getContext('2d');
    var NX = 160, NY = 90, N = NX * NY;
    var buf = document.createElement('canvas');
    buf.width = NX; buf.height = NY;
    var bctx = buf.getContext('2d');
    var img = bctx.createImageData(NX, NY);

    // material constants (normalised): solidus, liquidus, latent heat
    var TS = 0.50, TL = 0.58, L = 0.40, POUR = 1.0;
    var K_METAL = 0.24, K_SAND = 0.05, K_SLEEVE = 0.008;

    var cavity = new Uint8Array(N);   // 1 = part of the casting cavity
    var order = new Int32Array(N);    // fill order (distance from the sprue)
    var filled = new Uint8Array(N);
    var H = new Float32Array(N);      // enthalpy (metal) or temperature (sand)
    var T = new Float32Array(N);
    var Tn = new Float32Array(N);
    var maxOrder = 0;

    function rect(x0, y0, x1, y1) {
      for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) cavity[y * NX + x] = 1;
    }
    // A flanged hub with a central boss, a riser above it, and a sprue + runner.
    rect(17, 8, 33, 13);    // pouring cup
    rect(22, 13, 29, 70);   // sprue
    rect(22, 65, 50, 71);   // runner
    rect(47, 58, 143, 67);  // flange (thin section)
    rect(82, 44, 108, 72);  // boss (thick section)
    rect(76, 12, 114, 44);  // riser (feeds the boss)
    // insulating sleeve around the riser keeps it liquid longest
    var sleeve = new Uint8Array(N);
    (function () {
      for (var y = 8; y < 44; y++) for (var x = 72; x < 118; x++) {
        var i = y * NX + x;
        if (!cavity[i] && (x < 76 || x >= 114 || y < 12)) sleeve[i] = 1;
      }
    })();

    // fill order: breadth-first from the pouring cup
    (function () {
      order.fill(-1);
      var q = [], head = 0;
      for (var x = 17; x < 33; x++) { var s = 8 * NX + x; order[s] = 0; q.push(s); }
      while (head < q.length) {
        var i = q[head++], cx = i % NX, cy = (i / NX) | 0;
        var nb = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
        for (var n = 0; n < 4; n++) {
          var nx = nb[n][0], ny = nb[n][1];
          if (nx < 0 || ny < 0 || nx >= NX || ny >= NY) continue;
          var j = ny * NX + nx;
          if (!cavity[j] || order[j] !== -1) continue;
          // metal runs down first, then fills from the bottom up
          order[j] = order[i] + (ny < cy ? 3 : 1);
          q.push(j);
        }
      }
      for (var k = 0; k < N; k++) if (order[k] > maxOrder) maxOrder = order[k];
    })();

    // outline of the cavity, built once
    var outline = new Path2D();
    for (var oy = 1; oy < NY - 1; oy++) {
      for (var ox = 1; ox < NX - 1; ox++) {
        if (!cavity[oy * NX + ox]) continue;
        if (!cavity[oy * NX + ox + 1]) { outline.moveTo(ox + 1, oy); outline.lineTo(ox + 1, oy + 1); }
        if (!cavity[oy * NX + ox - 1]) { outline.moveTo(ox, oy); outline.lineTo(ox, oy + 1); }
        if (!cavity[(oy + 1) * NX + ox]) { outline.moveTo(ox, oy + 1); outline.lineTo(ox + 1, oy + 1); }
        if (!cavity[(oy - 1) * NX + ox]) { outline.moveTo(ox, oy); outline.lineTo(ox + 1, oy); }
      }
    }

    function tempFromH(h) {
      if (h >= TL + L) return h - L;
      if (h <= TS) return h;
      return TS + (h - TS) * (TL - TS) / (TL + L - TS);
    }
    function solidFraction(h) {
      if (h >= TL + L) return 0;
      if (h <= TS) return 1;
      return (TL + L - h) / (TL + L - TS);
    }

    var front, simTime, phase, holdUntil, running = false, visible = false, raf = 0;

    function reset() {
      filled.fill(0);
      for (var i = 0; i < N; i++) { H[i] = 0.08; T[i] = 0.08; }
      front = 0; simTime = 0; phase = 'pour'; holdUntil = 0;
    }

    function step() {
      var i, x, y, k, kc, sum;
      // pouring: cells within the moving fill front become liquid metal
      if (phase === 'pour') {
        for (i = 0; i < N; i++) {
          if (cavity[i] && !filled[i] && order[i] <= front) { filled[i] = 1; H[i] = POUR + L; T[i] = POUR; }
        }
        if (front > maxOrder) phase = 'cool';
      }
      // explicit heat conduction between neighbouring cells
      for (y = 1; y < NY - 1; y++) {
        for (x = 1; x < NX - 1; x++) {
          i = y * NX + x;
          var mi = filled[i];
          kc = mi ? K_METAL : (sleeve[i] ? K_SLEEVE : K_SAND);
          sum = 0;
          var nbs = [i - 1, i + 1, i - NX, i + NX];
          for (var n = 0; n < 4; n++) {
            var j = nbs[n];
            k = Math.min(kc, filled[j] ? K_METAL : (sleeve[j] ? K_SLEEVE : K_SAND));
            if (cavity[j] && !filled[j]) k = 0.002; // empty cavity: air gap
            sum += k * (T[j] - T[i]);
          }
          Tn[i] = sum;
        }
      }
      for (i = 0; i < N; i++) {
        var yy = (i / NX) | 0, xx = i % NX;
        if (yy === 0 || xx === 0 || yy === NY - 1 || xx === NX - 1) { T[i] = 0.06; H[i] = 0.06; continue; }
        if (filled[i]) { H[i] += Tn[i]; T[i] = tempFromH(H[i]); }
        else if (!cavity[i]) { H[i] += Tn[i] * 1.6; T[i] = H[i]; }
      }
    }

    function draw() {
      var d = img.data, liquid = 0, metal = 0;
      for (var i = 0; i < N; i++) {
        var p = i * 4, r, g, b;
        if (filled[i]) {
          metal++;
          var fs = solidFraction(H[i]);
          if (fs < 0.999) liquid++;
          var t = Math.max(0, Math.min(1, T[i]));
          var li = (t * 255) | 0;
          r = LUT[li * 3]; g = LUT[li * 3 + 1]; b = LUT[li * 3 + 2];
          var shade = 1 - 0.18 * fs; // solid metal slightly darker than liquid
          r *= shade; g *= shade; b *= shade;
        } else if (cavity[i]) {
          r = 14; g = 20; b = 28;
        } else if (sleeve[i]) {
          r = 58; g = 52; b = 48;
        } else {
          // moulding sand, warming slightly as heat flows in
          var w = Math.max(0, Math.min(1, (T[i] - 0.06) * 1.6));
          r = 30 + w * 70; g = 37 + w * 26; b = 46 + w * 4;
        }
        d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
      }
      bctx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(buf, 0, 0, canvas.width, canvas.height);
      // outline the casting so its shape reads before it is filled
      ctx.save();
      ctx.scale(canvas.width / NX, canvas.height / NY);
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1.2 * NX / canvas.width;
      ctx.stroke(outline);
      // solidification front: boundary between solid and liquid metal
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (var fy = 1; fy < NY - 1; fy++) {
        for (var fx = 1; fx < NX - 1; fx++) {
          var fi = fy * NX + fx;
          if (!filled[fi] || solidFraction(H[fi]) >= 0.5) continue;
          if ((filled[fi - 1] && solidFraction(H[fi - 1]) >= 0.5) || (filled[fi + 1] && solidFraction(H[fi + 1]) >= 0.5) ||
              (filled[fi - NX] && solidFraction(H[fi - NX]) >= 0.5) || (filled[fi + NX] && solidFraction(H[fi + NX]) >= 0.5)) {
            ctx.fillRect(fx + 0.3, fy + 0.3, 0.4, 0.4);
          }
        }
      }
      ctx.restore();
      return { liquid: liquid, metal: metal };
    }

    function updateText(st) {
      var solidPct = st.metal ? Math.round(100 * (1 - st.liquid / st.metal)) : 0;
      if (clock) clock.textContent = 't = ' + simTime.toFixed(0) + ' s';
      if (!status) return;
      if (phase === 'pour') status.textContent = 'Pouring: molten metal fills the mould';
      else if (phase === 'cool') {
        var stage = solidPct < 40 ? 'thin sections freeze first' : solidPct < 75 ? 'solidification moves towards the riser' : 'the riser feeds the last liquid metal';
        status.textContent = 'Solidifying: ' + solidPct + '% solid, ' + stage;
      }
      else status.textContent = 'Solidified: the riser freezes last, so it can feed the casting';
    }

    var lastNow = 0;
    var POUR_SECONDS = 2.6, STEPS_PER_SECOND = 1050, STEP_SECONDS = 0.04;
    function frame(now) {
      if (!running) return;
      var dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0.016;
      lastNow = now;
      if (phase === 'done') {
        if (now > holdUntil) reset();
      } else {
        if (phase === 'pour') front += dt * maxOrder / POUR_SECONDS;
        var n = Math.round(dt * STEPS_PER_SECOND);
        for (var s = 0; s < n; s++) step();
        simTime += n * STEP_SECONDS;
      }
      var st = draw();
      if (phase === 'cool' && st.liquid === 0) { phase = 'done'; holdUntil = now + 4000; }
      updateText(st);
      raf = requestAnimationFrame(frame);
    }

    function start() { if (!running && visible) { running = true; lastNow = 0; raf = requestAnimationFrame(frame); } }
    function stop() { running = false; cancelAnimationFrame(raf); }

    reset();
    if (reduceMotion) {
      // one still frame, part-way through solidification
      phase = 'pour';
      while (phase === 'pour') { front += 4; step(); }
      for (var n = 0; n < 2600; n++) step();
      simTime = 180; phase = 'cool';
      updateText(draw());
      if (replay) replay.hidden = false;
    } else {
      draw();
      onVisible(fig, function (v) { visible = v; if (v) start(); else stop(); });
    }
    if (replay) replay.addEventListener('click', function () { reset(); visible = true; start(); });
  }

  /* ------------------------------------------------------------------ 2. Steel ID */
  var STEELS = [
    { c: { C: 0.41, Si: 0.25, Mn: 0.75, Cr: 1.05, Ni: 0.10, Mo: 0.22 }, grade: 'EN 42CrMo4', num: '1.7225', eq: 'AISI/SAE 4140, JIS SCM440', note: 'Quenched and tempered alloy steel' },
    { c: { C: 0.04, Si: 0.45, Mn: 1.30, Cr: 18.20, Ni: 8.10, Mo: 0.20 }, grade: 'EN X5CrNi18-10', num: '1.4301', eq: 'AISI 304, JIS SUS304', note: 'Austenitic stainless steel' },
    { c: { C: 0.45, Si: 0.25, Mn: 0.70, Cr: 0.10, Ni: 0.08, Mo: 0.02 }, grade: 'EN C45', num: '1.0503', eq: 'AISI/SAE 1045, JIS S45C', note: 'Medium-carbon engineering steel' },
    { c: { C: 1.00, Si: 0.25, Mn: 0.35, Cr: 1.45, Ni: 0.10, Mo: 0.03 }, grade: 'EN 100Cr6', num: '1.3505', eq: 'AISI 52100, JIS SUJ2', note: 'Bearing steel' },
    { c: { C: 0.02, Si: 0.50, Mn: 1.40, Cr: 16.90, Ni: 10.20, Mo: 2.10 }, grade: 'EN X2CrNiMo17-12-2', num: '1.4404', eq: 'AISI 316L, JIS SUS316L', note: 'Molybdenum stainless steel' }
  ];

  function SteelDemo(box) {
    var vals = {};
    box.querySelectorAll('[data-el]').forEach(function (el) { vals[el.getAttribute('data-el')] = el; });
    var gradeEl = box.querySelector('[data-out="grade"]');
    var eqEl = box.querySelector('[data-out="eq"]');
    var noteEl = box.querySelector('[data-out="note"]');
    var result = box.querySelector('.readout-result');
    var buttons = Array.prototype.slice.call(box.querySelectorAll('[data-sample]'));
    var idx = 0, timer = 0, visible = false, userPicked = false;

    function fmt(v) { return v >= 10 ? v.toFixed(1) : v.toFixed(2); }
    function setButtons() {
      buttons.forEach(function (b, n) { b.setAttribute('aria-pressed', String(n === idx)); });
    }
    function show(n) {
      var from = STEELS[idx].c, to = STEELS[n].c;
      idx = n; setButtons();
      box.classList.add('is-scanning');
      result.classList.add('is-pending');
      var t0 = performance.now(), dur = reduceMotion ? 0 : 700;
      function tick(now) {
        var u = dur ? Math.min(1, (now - t0) / dur) : 1;
        var e = 1 - Math.pow(1 - u, 3);
        Object.keys(vals).forEach(function (k) { vals[k].textContent = fmt(from[k] + (to[k] - from[k]) * e); });
        if (u < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
      setTimeout(function () {
        var s = STEELS[n];
        gradeEl.innerHTML = s.grade + ' <span>(' + s.num + ')</span>';
        eqEl.textContent = s.eq;
        if (noteEl) noteEl.textContent = s.note;
        box.classList.remove('is-scanning');
        result.classList.remove('is-pending');
      }, reduceMotion ? 0 : 1100);
    }
    function schedule() {
      clearTimeout(timer);
      if (!visible || userPicked || reduceMotion) return;
      timer = setTimeout(function () { show((idx + 1) % STEELS.length); schedule(); }, 4200);
    }
    buttons.forEach(function (b, n) {
      b.addEventListener('click', function () { userPicked = true; clearTimeout(timer); show(n); });
    });
    setButtons();
    onVisible(box, function (v) { visible = v; schedule(); });
  }

  /* ------------------------------------------------------------------ 3. Foam */
  function FoamExplorer(box) {
    var canvas = box.querySelector('canvas');
    var ctx = canvas.getContext('2d');
    var thick = box.querySelector('[data-foam="thickness"]');
    var size = box.querySelector('[data-foam="cells"]');
    var out = box.querySelector('[data-foam="porosity"]');
    var metalBtns = box.querySelectorAll('[data-metal]');
    var W = 300, Hh = 180;
    var buf = document.createElement('canvas'); buf.width = W; buf.height = Hh;
    var bctx = buf.getContext('2d');
    var img = bctx.createImageData(W, Hh);
    var metal = 'nickel';
    var COLORS = { nickel: [[70, 76, 86], [214, 220, 228]], copper: [[92, 42, 18], [240, 160, 104]] };
    var phase = 0;

    function rand(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

    // Two layers of cells: a sharp front layer and a dimmer layer behind it, for depth.
    function Layer(scale, salt) { this.scale = scale; this.salt = salt; }
    Layer.prototype.make = function (base) {
      var c = this.cell = base * this.scale;
      var cols = this.cols = Math.ceil(W / c) + 2, rows = Math.ceil(Hh / c) + 2, n = cols * rows, k = 0;
      this.bx = new Float32Array(n); this.by = new Float32Array(n); this.ph = new Float32Array(n);
      this.sx = new Float32Array(n); this.sy = new Float32Array(n);
      for (var gy = 0; gy < rows; gy++) for (var gx = 0; gx < cols; gx++, k++) {
        this.bx[k] = (gx - 1 + 0.12 + 0.76 * rand(k * 3 + 1 + this.salt)) * c;
        this.by[k] = (gy - 1 + 0.12 + 0.76 * rand(k * 3 + 2 + this.salt)) * c;
        this.ph[k] = rand(k * 3 + 3 + this.salt) * 6.283;
      }
    };
    Layer.prototype.move = function (phase, amount) {
      for (var k = 0; k < this.bx.length; k++) {
        this.sx[k] = this.bx[k] + Math.cos(phase + this.ph[k]) * amount * this.cell;
        this.sy[k] = this.by[k] + Math.sin(phase + this.ph[k]) * amount * this.cell;
      }
    };
    // returns how far inside a strut the point is (0..1), or -1 if in open space
    Layer.prototype.strut = function (x, y, t) {
      var c = this.cell, cols = this.cols, gx = Math.floor(x / c) + 1, gy = Math.floor(y / c) + 1;
      var d1 = 1e9, d2 = 1e9, d3 = 1e9, sx = this.sx, sy = this.sy;
      for (var oy = -1; oy <= 1; oy++) {
        var row = (gy + oy) * cols;
        for (var ox = -1; ox <= 1; ox++) {
          var j = row + gx + ox, dx = x - sx[j], dy = y - sy[j], dd = dx * dx + dy * dy;
          if (dd < d1) { d3 = d2; d2 = d1; d1 = dd; } else if (dd < d2) { d3 = d2; d2 = dd; } else if (dd < d3) d3 = dd;
        }
      }
      var r1 = Math.sqrt(d1), edge = Math.sqrt(d2) - r1, node = Math.sqrt(d3) - r1;
      // struts thicken where they meet (Plateau borders), as in real open-cell foams
      var tt = t * (1 + 0.9 * Math.max(0, 1 - node / (t * 2.5)));
      return edge < tt ? 1 - edge / tt : -1;
    };
    var front = new Layer(1, 0), back = new Layer(0.72, 977);

    function makeSeeds() {
      // the canvas is computed at 300 px; slider values are for a 600 px wide view
      var base = Number(size.value) / 2;
      front.make(base); back.make(base);
    }
    function render() {
      var t = Number(thick.value) / 2, d = img.data, solid = 0;
      var col = COLORS[metal], drift = reduceMotion ? 0 : 0.035;
      front.move(phase, drift); back.move(phase * 0.8 + 1, drift);
      for (var y = 0; y < Hh; y++) {
        for (var x = 0; x < W; x++) {
          var p = (y * W + x) * 4, u = front.strut(x, y, t), lit, r, g, b;
          if (u >= 0) {
            solid++;
            lit = 0.32 + 0.68 * u * u;
            r = col[0][0] + (col[1][0] - col[0][0]) * lit;
            g = col[0][1] + (col[1][1] - col[0][1]) * lit;
            b = col[0][2] + (col[1][2] - col[0][2]) * lit;
          } else {
            var v = back.strut(x, y, t * 0.8);
            if (v >= 0) {
              lit = (0.18 + 0.32 * v * v);
              r = 14 + col[1][0] * lit * 0.55; g = 18 + col[1][1] * lit * 0.55; b = 24 + col[1][2] * lit * 0.55;
            } else { r = 11; g = 14; b = 19; }
          }
          d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
        }
      }
      bctx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(buf, 0, 0, canvas.width, canvas.height);
      out.textContent = Math.round(100 * (1 - solid / (W * Hh))) + '%';
    }
    var raf = 0, running = false, visible = false, last = 0;
    function loop(now) {
      if (!running) return;
      if (now - last > 100) { phase += 0.05; render(); last = now; }
      raf = requestAnimationFrame(loop);
    }
    thick.addEventListener('input', render);
    size.addEventListener('input', function () { makeSeeds(); render(); });
    metalBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        metal = b.getAttribute('data-metal');
        metalBtns.forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
        render();
      });
    });
    makeSeeds(); render();
    if (!reduceMotion) {
      onVisible(box, function (v) {
        visible = v;
        if (v && !running) { running = true; raf = requestAnimationFrame(loop); }
        if (!v) { running = false; cancelAnimationFrame(raf); }
      });
    }
  }

  /* ------------------------------------------------------------------ 4. Reveal + count */
  function setupReveal() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    var selectors = '.section-head, .pillars li, .tiles li, .stat-row li, .project-intro > *, details.more, .filters, .noise-demo > *, .process li, .service, .ai-intro > *, .ai-project, .ai-closing > *, .work-item, .product, .person, .related li, .gallery li, .facts, .prose > h2, .label-list li, .objective, .contact-card, .contact-form, .sim, .foam-explorer, .table-wrap, .cta-band .wrap > *';
    var els = Array.prototype.slice.call(document.querySelectorAll(selectors));
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    els.forEach(function (el) {
      // stagger siblings in the same grid a little
      var sibs = Array.prototype.filter.call(el.parentElement.children, function (c) { return c.matches(selectors); });
      var n = sibs.indexOf(el);
      el.style.transitionDelay = Math.min(n, 5) * 70 + 'ms';
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  function setupCounters() {
    document.querySelectorAll('[data-count]').forEach(function (el) {
      var target = Number(el.getAttribute('data-count'));
      var suffix = el.getAttribute('data-suffix') || '';
      if (reduceMotion) { el.textContent = target + suffix; return; }
      var done = false;
      el.textContent = '0' + suffix;
      onVisible(el, function (v) {
        if (!v || done) return;
        done = true;
        var t0 = performance.now(), dur = 1600;
        (function tick(now) {
          var u = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - u, 4);
          el.textContent = Math.round(target * e) + suffix;
          if (u < 1) requestAnimationFrame(tick);
        })(t0);
      });
    });
  }

  /* ------------------------------------------------------------------ 5. Process line */
  function setupProcess() {
    document.querySelectorAll('.process').forEach(function (ol) {
      if (reduceMotion) { ol.classList.add('is-active'); return; }
      onVisible(ol, function (v) { if (v) ol.classList.add('is-active'); });
    });
  }

  /* ------------------------------------------------------------------ 6. Case filters */
  function setupFilters() {
    document.querySelectorAll('.filters').forEach(function (bar) {
      var list = bar.parentElement.querySelector('[data-filterable]');
      if (!list) return;
      var items = Array.prototype.slice.call(list.children);
      bar.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-filter]');
        if (!btn) return;
        var f = btn.getAttribute('data-filter');
        bar.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
        items.forEach(function (li, n) {
          var show = f === 'all' || li.getAttribute('data-cat') === f;
          li.classList.toggle('is-hidden', !show);
          li.classList.remove('is-entering');
          if (show && !reduceMotion) {
            void li.offsetWidth;
            li.style.animationDelay = Math.min(n, 8) * 30 + 'ms';
            li.classList.add('is-entering');
          }
          if (li.classList.contains('reveal')) li.classList.add('is-visible');
        });
      });
    });
  }

  /* ------------------------------------------------------------------ 7. Silencer noise */
  function NoiseDemo(canvas) {
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height, mid = H / 2;
    var x0 = W * 0.38, x1 = W * 0.62;   // foam block
    var t = 0, raf = 0, running = false;
    // real nickel foam photograph as the texture of the silencer block
    var tex = null;
    if (canvas.getAttribute('data-texture')) {
      var im = new Image();
      im.onload = function () { tex = im; draw(); };
      im.src = canvas.getAttribute('data-texture');
    }
    function amp(x) {
      var A = H * 0.3;
      if (x < x0) return A;
      if (x < x1) return A * Math.exp(-3.2 * (x - x0) / (x1 - x0));
      return A * Math.exp(-3.2);
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#0e141b'; ctx.fillRect(0, 0, W, H);
      // pipe walls
      ctx.fillStyle = '#2a3646';
      ctx.fillRect(0, 14, W, 8); ctx.fillRect(0, H - 22, W, 8);
      // sound wave
      ctx.lineWidth = 3; ctx.lineCap = 'round';
      for (var layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        for (var x = 0; x <= W; x += 3) {
          var a = amp(x) * (layer ? 0.55 : 1);
          var y = mid + Math.sin(x * 0.045 - t * (layer ? 2.2 : 3)) * a;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = layer ? 'rgba(244,169,29,.55)' : '#ff7a33';
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
      // foam block drawn over the wave, so the wave shows faintly through the open cells
      ctx.save();
      ctx.globalAlpha = 0.86;
      if (tex) {
        // bottom half of the photo is nickel foam
        var sh = tex.height * 0.42, sy = tex.height * 0.56;
        var sw = sh * (x1 - x0) / (H - 44);
        ctx.drawImage(tex, (tex.width - sw) / 2, sy, sw, sh, x0, 22, x1 - x0, H - 44);
      } else {
        ctx.fillStyle = '#5f6872'; ctx.fillRect(x0, 22, x1 - x0, H - 44);
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1;
      ctx.strokeRect(x0 + .5, 22.5, x1 - x0 - 1, H - 45);
    }
    function loop() { if (!running) return; t += 0.03; draw(); raf = requestAnimationFrame(loop); }
    draw();
    if (!reduceMotion) onVisible(canvas, function (v) {
      if (v && !running) { running = true; raf = requestAnimationFrame(loop); }
      if (!v) { running = false; cancelAnimationFrame(raf); }
    });
  }

  /* ------------------------------------------------------------------ Why choose us
     Five reasons around a hub. Every 5 seconds the next reason is selected and the
     dial around the hub turns to point at it. Pointing at the diagram pauses the
     rotation; it carries on from the chosen reason once the pointer leaves. */
  function Why(root) {
    var section = root.closest('.why');
    var tabs = Array.prototype.slice.call(root.querySelectorAll('.why-node'));
    var panels = Array.prototype.slice.call(root.querySelectorAll('.why-panel'));
    var spokes = Array.prototype.slice.call(root.querySelectorAll('.why-spoke'));
    var lines = root.querySelector('.why-lines');
    var bar = root.querySelector('.why-progress span');
    var wide = window.matchMedia('(min-width: 56.0625rem)');
    var DUR = 5000, cur = 0, dial = 0, elapsed = 0, last = null, visible = false, hovered = false, raf = 0;
    if (!tabs.length || tabs.length !== panels.length) return;

    root.querySelector('.why-nodes').setAttribute('role', 'tablist');
    root.querySelector('.why-nodes').setAttribute('aria-label', 'Why choose Metalist Expert');
    tabs.forEach(function (t, i) {
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-controls', panels[i].id);
      panels[i].setAttribute('role', 'tabpanel');
      panels[i].setAttribute('aria-labelledby', t.id);
      t.addEventListener('click', function () { select(i); });
      t.addEventListener('mouseenter', function () { select(i); });
      t.addEventListener('focus', function () { hovered = true; select(i); });
      t.addEventListener('blur', function () { hovered = false; last = null; });
      t.addEventListener('keydown', function (e) {
        var k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (e.key === 'Home') k = -i; else if (e.key === 'End') k = tabs.length - 1 - i;
        if (k === undefined) return;
        e.preventDefault();
        var n = (i + k + tabs.length) % tabs.length;
        tabs[n].focus();
      });
    });
    section.classList.add('is-ready');

    function select(i) {
      var n = tabs.length, step = ((i - cur) % n + n) % n;
      if (step > n / 2) step -= n;           // turn the short way round
      dial += step * (360 / n);
      if (lines) lines.style.setProperty('--dial', dial + 'deg');
      cur = i; elapsed = 0;
      tabs.forEach(function (t, k) {
        var on = k === i;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        panels[k].classList.toggle('is-active', on);
        if (wide.matches) panels[k].setAttribute('aria-hidden', on ? 'false' : 'true');
        else panels[k].removeAttribute('aria-hidden');
        if (spokes[k]) spokes[k].classList.toggle('is-active', on);
      });
      if (bar) bar.style.transform = 'scaleX(0)';
    }
    select(0);

    root.addEventListener('mouseenter', function () { hovered = true; });
    root.addEventListener('mouseleave', function () { hovered = false; last = null; elapsed = 0; });

    function tick(t) {
      raf = 0;
      if (!visible || !wide.matches) return;
      if (last === null) last = t;
      var dt = Math.min(t - last, 100); last = t;
      if (!hovered) {
        elapsed += dt;
        if (elapsed >= DUR) select((cur + 1) % tabs.length);
        if (bar) bar.style.transform = 'scaleX(' + Math.min(elapsed / DUR, 1) + ')';
      }
      raf = requestAnimationFrame(tick);
    }
    function start() { if (visible && wide.matches && !raf) { last = null; raf = requestAnimationFrame(tick); } }
    onVisible(section, function (v) {
      visible = v;
      if (v) section.classList.add('is-in');
      start();
    });
    if (wide.addEventListener) wide.addEventListener('change', function () { select(cur); start(); });
  }

  /* ------------------------------------------------------------------ Projects & achievements
     A development-stage track above the projects. Pointing at a project moves the
     marker to its stage; selecting a stage highlights the projects at that stage. */
  function Achievements(root) {
    var stages = Array.prototype.slice.call(root.querySelectorAll('.pa-stage'));
    var items = Array.prototype.slice.call(root.querySelectorAll('.pa-item'));
    if (!stages.length) return;
    var picked = -1;
    root.classList.add('is-ready');
    function point(s) {
      if (s < 0) root.classList.remove('is-pointing');
      else { root.style.setProperty('--pos', s); root.classList.add('is-pointing'); }
      stages.forEach(function (b) { b.classList.toggle('is-hot', +b.dataset.stage === s); });
    }
    function pick(s) {
      picked = picked === s ? -1 : s;
      stages.forEach(function (b) { b.setAttribute('aria-pressed', +b.dataset.stage === picked ? 'true' : 'false'); });
      root.classList.toggle('is-filtered', picked >= 0);
      items.forEach(function (it) { it.classList.toggle('is-match', +it.dataset.stage === picked); });
      point(picked);
    }
    stages.forEach(function (b) {
      b.addEventListener('click', function () { pick(+b.dataset.stage); });
      b.addEventListener('mouseenter', function () { point(+b.dataset.stage); });
      b.addEventListener('mouseleave', function () { point(picked); });
    });
    items.forEach(function (it) {
      var s = +it.dataset.stage;
      it.addEventListener('mouseenter', function () { point(s); });
      it.addEventListener('focusin', function () { point(s); });
      it.addEventListener('mouseleave', function () { point(picked); });
      it.addEventListener('focusout', function () { point(picked); });
    });
    onVisible(root, function (v) { if (v) root.classList.add('is-in'); });
  }

  /* ------------------------------------------------------------------ Project maturity chart (home)
     Pointing at a stage on the axis highlights its projects; selecting it keeps them
     highlighted. Pointing at a project marks its stage. The stems rise on first view. */
  function Maturity(root) {
    var segs = Array.prototype.slice.call(root.querySelectorAll('.pm-seg'));
    var steps = Array.prototype.slice.call(root.querySelectorAll('.pm-step'));
    var picked = -1;
    function show(s) {
      root.classList.toggle('is-filtered', s >= 0);
      steps.forEach(function (it) { it.classList.toggle('is-match', +it.dataset.stage === s); });
    }
    function hot(s) { segs.forEach(function (b) { b.classList.toggle('is-hot', +b.dataset.stage === s); }); }
    segs.forEach(function (b) {
      var s = +b.dataset.stage;
      b.addEventListener('click', function () {
        picked = picked === s ? -1 : s;
        segs.forEach(function (x) { x.setAttribute('aria-pressed', +x.dataset.stage === picked ? 'true' : 'false'); });
        show(picked);
      });
      b.addEventListener('mouseenter', function () { show(s); });
      b.addEventListener('mouseleave', function () { show(picked); });
    });
    steps.forEach(function (it) {
      var s = +it.dataset.stage;
      it.addEventListener('mouseenter', function () { hot(s); });
      it.addEventListener('focusin', function () { hot(s); });
      it.addEventListener('mouseleave', function () { hot(-1); });
      it.addEventListener('focusout', function () { hot(-1); });
    });
    root.classList.add('is-ready');
    onVisible(root, function (v) { if (v) root.classList.add('is-in'); });
  }

  /* ------------------------------------------------------------------ Products
     Two panels side by side; the one the visitor points at or selects opens wide. */
  function Products(root) {
    var panels = Array.prototype.slice.call(root.querySelectorAll('.prod-panel'));
    function open(i) {
      panels.forEach(function (p, k) {
        p.classList.toggle('is-active', k === i);
        var tab = p.querySelector('.prod-tab');
        if (tab) tab.setAttribute('aria-expanded', k === i ? 'true' : 'false');
      });
    }
    panels.forEach(function (p, i) {
      p.addEventListener('mouseenter', function () { open(i); });
      p.addEventListener('click', function () { if (!p.classList.contains('is-active')) open(i); });
      var tab = p.querySelector('.prod-tab');
      if (tab) tab.addEventListener('focus', function () { open(i); });
    });
  }

  /* ------------------------------------------------------------------ Work together
     Builds a one-line enquiry from the visitor's choices; Contact Us carries it
     into the message field of the contact form. */
  function WorkTogether(root) {
    var whoEl = root.querySelector('[data-wt-who]'), needsEl = root.querySelector('[data-wt-needs]');
    var go = root.querySelector('[data-wt-go]');
    var lastAuto = '';
    function list(a) {
      if (a.length < 2) return a.join('');
      return a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    }
    function set(el, text) {
      if (el.textContent === text) return;
      el.textContent = text;
      el.classList.remove('is-changed'); void el.offsetWidth; el.classList.add('is-changed');
    }
    function sentence() {
      return root.querySelector('.wt-sentence').textContent.replace(/\s+/g, ' ').trim();
    }
    function update() {
      var who = root.querySelector('input[name="wt-who"]:checked');
      var needs = Array.prototype.map.call(root.querySelectorAll('input[name="wt-need"]:checked'), function (i) { return i.value; });
      set(whoEl, who ? who.value : 'a business');
      set(needsEl, needs.length ? list(needs) : 'the right collaboration on our next project');
    }
    root.addEventListener('change', update);
    root.addEventListener('submit', function (e) { e.preventDefault(); });
    if (go) go.addEventListener('click', function () {
      var msg = document.getElementById('message');
      if (!msg) return;
      var line = sentence(), cur = msg.value;
      if (!cur.trim() || cur === lastAuto) msg.value = line + '\n\n';
      else if (lastAuto && cur.indexOf(lastAuto.trim()) === 0) msg.value = line + cur.slice(lastAuto.trim().length);
      else if (cur.indexOf(line) === -1) msg.value = line + '\n\n' + cur;
      lastAuto = line + '\n\n';
      msg.classList.remove('is-prefilled'); void msg.offsetWidth; msg.classList.add('is-prefilled');
      setTimeout(function () { var n = document.getElementById('name'); if (n) n.focus({ preventScroll: true }); }, 700);
    });
  }

  /* ------------------------------------------------------------------ Contact
     Detail prompts for the message, copy buttons, and whether the UK office is open now. */
  function Contact(root) {
    var msg = root.querySelector('#message');
    root.querySelectorAll('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!msg) return;
        var v = msg.value, add = b.getAttribute('data-add');
        if (v && !/\n$/.test(v)) v += '\n';
        msg.value = v + add;
        b.classList.add('is-used');
        msg.focus();
        msg.setSelectionRange(msg.value.length, msg.value.length);
      });
    });
    if (navigator.clipboard && window.isSecureContext) {
      root.querySelectorAll('[data-copy]').forEach(function (b) {
        b.hidden = false;
        b.addEventListener('click', function () {
          navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function () {
            b.textContent = 'Copied';
            b.classList.add('is-done');
            setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('is-done'); }, 1800);
          });
        });
      });
    }
    var office = root.querySelector('[data-office]');
    if (!office || !window.Intl) return;
    var text = office.querySelector('[data-office-text]');
    var fmt;
    try { fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
    catch (e) { return; }
    var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    function update() {
      var parts = fmt.formatToParts(new Date()), p = {};
      parts.forEach(function (x) { p[x.type] = x.value; });
      var day = DAYS.indexOf(p.weekday), h = parseInt(p.hour, 10) % 24, mins = h * 60 + parseInt(p.minute, 10);
      var weekday = day >= 1 && day <= 5, open = weekday && mins >= 540 && mins < 1080;
      var when;
      if (open) {
        text.textContent = 'Open now \u00b7 ' + p.hour + ':' + p.minute + ' in London';
      } else {
        if (weekday && mins < 540) when = 'today';
        else if (day >= 1 && day <= 4) when = 'tomorrow';
        else if (day === 0) when = 'tomorrow';
        else when = 'on Monday';
        text.textContent = 'Closed now \u00b7 opens ' + when + ' at 9:00 UK time';
      }
      office.classList.toggle('is-open', open);
    }
    update();
    setInterval(update, 30000);
  }

  /* ------------------------------------------------------------------ Services
     The service sheets stick and pile up as the page scrolls; the index beside
     them marks the sheet in front, and sheets underneath sink back slightly. */
  function ServiceStack(root) {
    var cards = Array.prototype.slice.call(root.querySelectorAll('.svc-card'));
    var section = root.closest('section');
    var links = section ? Array.prototype.slice.call(section.querySelectorAll('.svc-index a')) : [];
    var wide = window.matchMedia('(min-width: 62.0625rem)');
    var ticking = false, current = -1;
    function stickyTop(card) { return parseFloat(getComputedStyle(card).top) || 0; }
    function update() {
      ticking = false;
      var front = 0;
      if (wide.matches) {
        cards.forEach(function (card, i) {
          if (card.getBoundingClientRect().top <= stickyTop(card) + 1) front = i;
        });
      } else {
        var mid = window.innerHeight * 0.4;
        cards.forEach(function (card, i) { if (card.getBoundingClientRect().top <= mid) front = i; });
      }
      cards.forEach(function (card, i) {
        var depth = wide.matches ? front - i : 0;
        card.classList.toggle('is-behind', depth > 0);
        card.style.setProperty('--depth', depth > 0 ? Math.min(depth, 4) : 0);
      });
      if (front !== current) {
        current = front;
        links.forEach(function (a, i) { a.classList.toggle('is-active', i === front); });
      }
    }
    function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
  }

  document.querySelectorAll('[data-sim="casting"]').forEach(function (f) { CastingSim(f); });
  document.querySelectorAll('[data-steel-demo]').forEach(function (b) { SteelDemo(b); });
  document.querySelectorAll('.foam-explorer').forEach(function (b) { FoamExplorer(b); });
  document.querySelectorAll('.noise-canvas').forEach(function (c) { NoiseDemo(c); });
  document.querySelectorAll('[data-why]').forEach(function (r) { Why(r); });
  document.querySelectorAll('[data-pa]').forEach(function (r) { Achievements(r); });
  document.querySelectorAll('[data-pm]').forEach(function (r) { Maturity(r); });
  document.querySelectorAll('[data-prod]').forEach(function (r) { Products(r); });
  document.querySelectorAll('[data-wt]').forEach(function (r) { WorkTogether(r); });
  document.querySelectorAll('[data-contact]').forEach(function (r) { Contact(r); });
  document.querySelectorAll('[data-svc]').forEach(function (r) { ServiceStack(r); });
  function openTargetPerson() {
    var id = location.hash.slice(1), el = id && document.getElementById(id);
    if (!el || !el.classList.contains('person')) return;
    var d = el.querySelector('details');
    if (d) d.open = true;
  }
  openTargetPerson();
  window.addEventListener('hashchange', openTargetPerson);
  setupProcess();
  setupFilters();
  setupCounters();
  setupReveal();
})();
