(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var STYLE_ID = 'ku-scratchpad-styles';
  var WIDTHS = { thin: 1.6, med: 2.8, thick: 4.8 };
  var TOOL_META = {
    pen: { stroke: 'currentColor', opacity: 1, mult: 1 },
    red: { stroke: '#C84423', opacity: 1, mult: 1 },
    blue: { stroke: '#2563EB', opacity: 1, mult: 1 },
    highlighter: { stroke: '#EAB308', opacity: 0.34, mult: 4.5 }
  };

  var state = {
    container: null,
    stage: null,
    svg: null,
    hintEl: null,
    tool: 'pen',
    prevDrawTool: 'pen',
    sizeKey: 'med',
    palmReject: false,
    expanded: false,
    strokes: [],
    currentStroke: null,
    currentPathEl: null,
    activePointerId: null,
    erasingPointerId: null,
    svgRect: null,
    buttons: {},
    pencilListenerBound: false
  };

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.ku-scratchpad{background:var(--card,#FAF7F2);border:1px solid var(--border,rgba(25,23,21,0.12));border-radius:16px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,0.04);}',
      '.ku-scratchpad-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:8px 10px;border-bottom:1px solid var(--border,rgba(25,23,21,0.1));background:var(--surface,rgba(25,23,21,0.03));}',
      '.ku-sp-group{display:flex;align-items:center;gap:5px;flex-wrap:wrap;}',
      '.ku-sp-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:36px;padding:5px 10px;border-radius:10px;border:1px solid var(--border,rgba(25,23,21,0.14));background:var(--card,#FAF7F2);color:var(--fg,#191715);font:inherit;font-size:12px;font-weight:600;line-height:1;cursor:pointer;transition:background .14s ease,border-color .14s ease,transform .1s ease,opacity .14s ease;-webkit-tap-highlight-color:transparent;}',
      '.ku-sp-btn:hover:not(:disabled){border-color:var(--muted,#78716C);}',
      '.ku-sp-btn:active:not(:disabled){transform:scale(0.96);}',
      '.ku-sp-btn:disabled{opacity:0.4;cursor:default;}',
      '.ku-sp-btn.is-active{border-color:var(--accent,#C84423);background:color-mix(in srgb,var(--accent,#C84423) 14%,var(--card,#FAF7F2));color:var(--accent,#C84423);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent,#C84423) 26%,transparent);}',
      '.ku-sp-dot{width:10px;height:10px;border-radius:999px;display:inline-block;flex-shrink:0;border:1px solid rgba(128,128,128,0.35);}',
      '.ku-sp-dot--ink{background:#191715;}',
      '[data-theme="dark"] .ku-sp-dot--ink{background:#F5EFE4;}',
      '.ku-sp-dot--red{background:#C84423;}',
      '.ku-sp-dot--blue{background:#2563EB;}',
      '.ku-sp-dot--hl{background:#EAB308;}',
      '.ku-sp-sz{display:inline-block;border-radius:999px;background:currentColor;}',
      '.ku-scratchpad-stage{position:relative;width:100%;height:240px;background-color:var(--card,#FAF7F2);background-image:radial-gradient(color-mix(in srgb,var(--fg,#191715) 14%,transparent) 1px,transparent 1px);background-size:20px 20px;color:var(--fg,#191715);transition:height .18s ease;}',
      '@media (min-width:768px){.ku-scratchpad-stage{height:280px;}}',
      '.ku-scratchpad-stage.is-expanded{height:430px;}',
      '.ku-scratchpad-svg{display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:crosshair;shape-rendering:geometricPrecision;}',
      '.ku-scratchpad-stage.is-palm-only .ku-scratchpad-svg{touch-action:pan-y;}',
      '.ku-sp-hint{position:absolute;right:12px;bottom:8px;pointer-events:none;font-size:11.5px;color:var(--muted,#78716C);opacity:0.78;letter-spacing:0.01em;transition:opacity .15s ease;}',
      '.ku-sp-hint.is-hidden{opacity:0;}'
    ].join('');
    document.head.appendChild(style);
  }

  function strokeWidthFor(tool, sizeKey, pressure, pointerType) {
    var base = WIDTHS[sizeKey] || WIDTHS.med;
    var meta = TOOL_META[tool] || TOOL_META.pen;
    var pMult = (pointerType === 'pen' && typeof pressure === 'number' && pressure > 0)
      ? (0.68 + Math.min(1, pressure) * 0.65)
      : 1;
    return Number((base * meta.mult * pMult).toFixed(2));
  }

  function buildPathD(pts) {
    if (!pts || !pts.length) return '';
    if (pts.length === 1) {
      var p0 = pts[0];
      return 'M ' + p0.x.toFixed(1) + ' ' + p0.y.toFixed(1) + ' L ' + (p0.x + 0.1).toFixed(1) + ' ' + p0.y.toFixed(1);
    }
    var d = 'M ' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
    if (pts.length === 2) {
      return d + ' L ' + pts[1].x.toFixed(1) + ' ' + pts[1].y.toFixed(1);
    }
    for (var i = 1; i < pts.length - 1; i++) {
      var xc = (pts[i].x + pts[i + 1].x) / 2;
      var yc = (pts[i].y + pts[i + 1].y) / 2;
      d += ' Q ' + pts[i].x.toFixed(1) + ' ' + pts[i].y.toFixed(1) + ' ' + xc.toFixed(1) + ' ' + yc.toFixed(1);
    }
    var last = pts[pts.length - 1];
    d += ' L ' + last.x.toFixed(1) + ' ' + last.y.toFixed(1);
    return d;
  }

  function createPathEl(stroke) {
    var meta = TOOL_META[stroke.tool] || TOOL_META.pen;
    var el = document.createElementNS(SVG_NS, 'path');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', meta.stroke);
    el.setAttribute('stroke-opacity', String(meta.opacity));
    el.setAttribute('stroke-width', String(stroke.width));
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    el.setAttribute('d', buildPathD(stroke.points));
    return el;
  }

  function renderAllStrokes() {
    if (!state.svg) return;
    state.svg.innerHTML = '';
    for (var i = 0; i < state.strokes.length; i++) {
      var st = state.strokes[i];
      st.el = createPathEl(st);
      state.svg.appendChild(st.el);
    }
  }

  function updateToolbarUI() {
    var btns = state.buttons;
    var hasStrokes = state.strokes.length > 0 || Boolean(state.currentStroke);

    if (btns.pen) btns.pen.classList.toggle('is-active', state.tool === 'pen');
    if (btns.red) btns.red.classList.toggle('is-active', state.tool === 'red');
    if (btns.blue) btns.blue.classList.toggle('is-active', state.tool === 'blue');
    if (btns.highlighter) btns.highlighter.classList.toggle('is-active', state.tool === 'highlighter');
    if (btns.eraser) btns.eraser.classList.toggle('is-active', state.tool === 'eraser');
    if (btns.thin) btns.thin.classList.toggle('is-active', state.sizeKey === 'thin');
    if (btns.med) btns.med.classList.toggle('is-active', state.sizeKey === 'med');
    if (btns.thick) btns.thick.classList.toggle('is-active', state.sizeKey === 'thick');
    if (btns.palm) btns.palm.classList.toggle('is-active', state.palmReject);
    if (btns.expand) btns.expand.classList.toggle('is-active', state.expanded);
    if (btns.undo) btns.undo.disabled = state.strokes.length === 0;
    if (btns.clear) btns.clear.disabled = !hasStrokes;

    if (state.stage) {
      state.stage.classList.toggle('is-expanded', state.expanded);
      state.stage.classList.toggle('is-palm-only', state.palmReject);
    }
    if (state.hintEl) {
      state.hintEl.textContent = state.palmReject
        ? 'Yalnız Apple Pencil (parmakla kaydır) · Vektör'
        : 'Vektör Karalama Tahtası (Apple Pencil / Dokunmatik)';
      state.hintEl.classList.toggle('is-hidden', hasStrokes);
    }
    if (state.svg) {
      state.svg.style.cursor = state.tool === 'eraser' ? 'cell' : 'crosshair';
    }
  }

  function toSvgPoint(ev, rect) {
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top
    };
  }

  function eraseAtPoint(pt) {
    var radiusSq = 18 * 18;
    var removed = false;
    for (var i = state.strokes.length - 1; i >= 0; i--) {
      var pts = state.strokes[i].points;
      var hit = false;
      for (var j = 0; j < pts.length; j++) {
        var dx = pts[j].x - pt.x;
        var dy = pts[j].y - pt.y;
        if (dx * dx + dy * dy <= radiusSq) { hit = true; break; }
      }
      if (hit) {
        var dead = state.strokes.splice(i, 1)[0];
        if (dead && dead.el && dead.el.parentNode) dead.el.parentNode.removeChild(dead.el);
        removed = true;
      }
    }
    if (removed) updateToolbarUI();
  }

  function handlePointerDown(e) {
    if (!state.svg) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    // Palm rejection: ignore finger touches when palmReject is active
    if (state.palmReject && e.pointerType === 'touch') return;
    if (state.activePointerId !== null || state.erasingPointerId !== null) return;

    e.preventDefault();
    var rect = state.svg.getBoundingClientRect();
    state.svgRect = rect;
    var pt = toSvgPoint(e, rect);

    if (state.tool === 'eraser') {
      state.erasingPointerId = e.pointerId;
      try { state.svg.setPointerCapture(e.pointerId); } catch (_) {}
      eraseAtPoint(pt);
      return;
    }

    state.activePointerId = e.pointerId;
    try { state.svg.setPointerCapture(e.pointerId); } catch (_) {}

    var width = strokeWidthFor(state.tool, state.sizeKey, e.pressure, e.pointerType);
    var stroke = {
      tool: state.tool,
      width: width,
      points: [pt],
      el: null
    };
    stroke.el = createPathEl(stroke);
    state.svg.appendChild(stroke.el);
    state.currentStroke = stroke;
    state.currentPathEl = stroke.el;
    updateToolbarUI();
  }

  function handlePointerMove(e) {
    if (!state.svg) return;
    var rect = state.svgRect || state.svg.getBoundingClientRect();

    if (state.erasingPointerId === e.pointerId) {
      e.preventDefault();
      var evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
      var elist = evs && evs.length ? evs : [e];
      for (var k = 0; k < elist.length; k++) eraseAtPoint(toSvgPoint(elist[k], rect));
      return;
    }

    if (state.activePointerId !== e.pointerId || !state.currentStroke || !state.currentPathEl) return;
    e.preventDefault();

    var events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    var list = events && events.length > 0 ? events : [e];
    var pts = state.currentStroke.points;
    var added = false;

    for (var i = 0; i < list.length; i++) {
      var pt = toSvgPoint(list[i], rect);
      var prev = pts[pts.length - 1];
      var dx = pt.x - prev.x;
      var dy = pt.y - prev.y;
      if (dx * dx + dy * dy < 1.8) continue;
      // Exponential smoothing for buttery-smooth M4 iPad handwriting
      var smooth = {
        x: prev.x * 0.22 + pt.x * 0.78,
        y: prev.y * 0.22 + pt.y * 0.78
      };
      pts.push(smooth);
      added = true;
    }

    if (added) {
      state.currentPathEl.setAttribute('d', buildPathD(pts));
    }
  }

  function finishStroke(e) {
    if (state.erasingPointerId === e.pointerId) {
      try {
        if (state.svg && state.svg.hasPointerCapture && state.svg.hasPointerCapture(e.pointerId)) {
          state.svg.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      state.erasingPointerId = null;
      return;
    }

    if (state.activePointerId !== e.pointerId) return;
    try {
      if (state.svg && state.svg.hasPointerCapture && state.svg.hasPointerCapture(e.pointerId)) {
        state.svg.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}

    if (state.currentStroke && state.currentStroke.points.length > 0) {
      state.strokes.push(state.currentStroke);
    }
    state.currentStroke = null;
    state.currentPathEl = null;
    state.activePointerId = null;
    updateToolbarUI();
  }

  function makeBtn(label, title, dotClass, szPx) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ku-sp-btn';
    if (title) btn.title = title;
    if (dotClass) {
      var dot = document.createElement('span');
      dot.className = 'ku-sp-dot ' + dotClass;
      dot.setAttribute('aria-hidden', 'true');
      btn.appendChild(dot);
    }
    if (szPx) {
      var s = document.createElement('span');
      s.className = 'ku-sp-sz';
      s.style.width = szPx + 'px';
      s.style.height = szPx + 'px';
      s.setAttribute('aria-hidden', 'true');
      btn.appendChild(s);
    }
    if (label) btn.appendChild(document.createTextNode(label));
    return btn;
  }

  function bindNativePencilBridge() {
    if (state.pencilListenerBound) return;
    state.pencilListenerBound = true;
    // Future native Capacitor UIPencilInteraction Swift plugin dispatches this event
    global.addEventListener('apple-pencil-double-tap', function () {
      KartScratchpad.toggleEraser();
    });
  }

  var KartScratchpad = {
    mount: function (containerEl) {
      if (!containerEl) return;
      injectStyles();
      bindNativePencilBridge();

      state.container = containerEl;
      state.currentStroke = null;
      state.currentPathEl = null;
      state.activePointerId = null;
      state.erasingPointerId = null;
      state.svgRect = null;

      var root = document.createElement('div');
      root.className = 'ku-scratchpad';

      var bar = document.createElement('div');
      bar.className = 'ku-scratchpad-bar';

      var leftGroup = document.createElement('div');
      leftGroup.className = 'ku-sp-group';

      var midGroup = document.createElement('div');
      midGroup.className = 'ku-sp-group';

      var rightGroup = document.createElement('div');
      rightGroup.className = 'ku-sp-group';

      var btnPen = makeBtn('', 'Mürekkep Kalem', 'ku-sp-dot--ink');
      var btnRed = makeBtn('', 'Kırmızı Kalem', 'ku-sp-dot--red');
      var btnBlue = makeBtn('', 'Mavi Kalem', 'ku-sp-dot--blue');
      var btnHl = makeBtn('', 'Fosforlu Kalem', 'ku-sp-dot--hl');
      var btnEraser = makeBtn('Silgi', 'Çizgi Silgisi', '');

      var btnThin = makeBtn('', 'İnce', '', 4);
      var btnMed = makeBtn('', 'Orta', '', 7);
      var btnThick = makeBtn('', 'Kalın', '', 11);

      var btnPalm = makeBtn('✏️ Kalem', 'Yalnız Apple Pencil çizsin (Avuç İçi Reddi)', '');
      var btnExpand = makeBtn('⤢', 'Tahtayı Büyüt / Küçült', '');
      var btnUndo = makeBtn('↩', 'Son Çizgiyi Geri Al', '');
      var btnClear = makeBtn('Temizle', 'Tahtayı Temizle', '');

      btnPen.onclick = function () { KartScratchpad.setTool('pen'); };
      btnRed.onclick = function () { KartScratchpad.setTool('red'); };
      btnBlue.onclick = function () { KartScratchpad.setTool('blue'); };
      btnHl.onclick = function () { KartScratchpad.setTool('highlighter'); };
      btnEraser.onclick = function () { KartScratchpad.setTool('eraser'); };
      btnThin.onclick = function () { state.sizeKey = 'thin'; updateToolbarUI(); };
      btnMed.onclick = function () { state.sizeKey = 'med'; updateToolbarUI(); };
      btnThick.onclick = function () { state.sizeKey = 'thick'; updateToolbarUI(); };
      btnPalm.onclick = function () { state.palmReject = !state.palmReject; updateToolbarUI(); };
      btnExpand.onclick = function () { state.expanded = !state.expanded; state.svgRect = null; updateToolbarUI(); };
      btnUndo.onclick = function () { KartScratchpad.undo(); };
      btnClear.onclick = function () { KartScratchpad.clear(); };

      leftGroup.appendChild(btnPen);
      leftGroup.appendChild(btnRed);
      leftGroup.appendChild(btnBlue);
      leftGroup.appendChild(btnHl);
      leftGroup.appendChild(btnEraser);

      midGroup.appendChild(btnThin);
      midGroup.appendChild(btnMed);
      midGroup.appendChild(btnThick);

      rightGroup.appendChild(btnPalm);
      rightGroup.appendChild(btnExpand);
      rightGroup.appendChild(btnUndo);
      rightGroup.appendChild(btnClear);

      bar.appendChild(leftGroup);
      bar.appendChild(midGroup);
      bar.appendChild(rightGroup);

      var stage = document.createElement('div');
      stage.className = 'ku-scratchpad-stage';

      var svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'ku-scratchpad-svg');
      svg.setAttribute('aria-label', 'Vektör çözüm karalama tahtası');

      var hint = document.createElement('span');
      hint.className = 'ku-sp-hint';

      stage.appendChild(svg);
      stage.appendChild(hint);

      root.appendChild(bar);
      root.appendChild(stage);

      containerEl.innerHTML = '';
      containerEl.appendChild(root);

      state.stage = stage;
      state.svg = svg;
      state.hintEl = hint;
      state.buttons = {
        pen: btnPen, red: btnRed, blue: btnBlue, highlighter: btnHl, eraser: btnEraser,
        thin: btnThin, med: btnMed, thick: btnThick,
        palm: btnPalm, expand: btnExpand, undo: btnUndo, clear: btnClear
      };

      svg.addEventListener('pointerdown', handlePointerDown);
      svg.addEventListener('pointermove', handlePointerMove);
      svg.addEventListener('pointerup', finishStroke);
      svg.addEventListener('pointercancel', finishStroke);

      renderAllStrokes();
      updateToolbarUI();
    },

    unmount: function () {
      state.container = null;
      state.stage = null;
      state.svg = null;
      state.hintEl = null;
      state.svgRect = null;
      state.currentStroke = null;
      state.currentPathEl = null;
      state.activePointerId = null;
      state.erasingPointerId = null;
      state.buttons = {};
    },

    setTool: function (toolName) {
      if (['pen', 'red', 'blue', 'highlighter', 'eraser'].indexOf(toolName) === -1) return;
      if (toolName !== 'eraser') state.prevDrawTool = toolName;
      state.tool = toolName;
      updateToolbarUI();
    },

    toggleEraser: function () {
      if (state.tool === 'eraser') KartScratchpad.setTool(state.prevDrawTool || 'pen');
      else KartScratchpad.setTool('eraser');
    },

    undo: function () {
      if (state.strokes.length === 0) return;
      var last = state.strokes.pop();
      if (last && last.el && last.el.parentNode) last.el.parentNode.removeChild(last.el);
      updateToolbarUI();
    },

    clear: function () {
      state.strokes = [];
      state.currentStroke = null;
      state.currentPathEl = null;
      state.activePointerId = null;
      state.erasingPointerId = null;
      if (state.svg) state.svg.innerHTML = '';
      updateToolbarUI();
    },

    redraw: function () {
      renderAllStrokes();
    },

    getStrokeCount: function () {
      return state.strokes.length;
    }
  };

  global.KartScratchpad = KartScratchpad;
})(window);
