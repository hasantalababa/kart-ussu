(function (global) {
  'use strict';

  var STYLE_ID = 'ku-scratchpad-styles';
  var RED_INK = '#C84423';
  var DARK_INK = '#F5EFE4';
  var LIGHT_INK = '#191715';

  var state = {
    container: null,
    stage: null,
    canvas: null,
    ctx2d: null,
    hintEl: null,
    tool: 'pen',
    strokes: [],
    currentStroke: null,
    activePointerId: null,
    lastMid: null,
    cssWidth: 0,
    cssHeight: 0,
    dpr: 1,
    resizeObserver: null,
    themeObserver: null,
    buttons: {}
  };

  function isDarkTheme() {
    return document.documentElement && document.documentElement.dataset.theme === 'dark';
  }

  function getDefaultInk() {
    return isDarkTheme() ? DARK_INK : LIGHT_INK;
  }

  function getStrokeColor(tool) {
    if (tool === 'red') return RED_INK;
    if (tool === 'pen') return getDefaultInk();
    return '#000000';
  }

  function getStrokeWidth(tool, pt) {
    var hasPressure = pt && pt.pointerType === 'pen' && typeof pt.p === 'number' && pt.p > 0;
    if (tool === 'eraser') {
      return hasPressure ? 14 + pt.p * 16 : 18;
    }
    if (hasPressure) {
      return 1.15 + pt.p * 2.85;
    }
    if (pt && pt.pointerType === 'touch') {
      return 2.6;
    }
    return 2.2;
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.ku-scratchpad{background:var(--card,#FAF7F2);border:1px solid var(--border,rgba(25,23,21,0.12));border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,0.04);}',
      '.ku-scratchpad-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:8px 10px;border-bottom:1px solid var(--border,rgba(25,23,21,0.1));background:var(--surface,rgba(25,23,21,0.03));}',
      '.ku-sp-group{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.ku-sp-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:34px;padding:5px 10px;border-radius:9px;border:1px solid var(--border,rgba(25,23,21,0.14));background:var(--card,#FAF7F2);color:var(--fg,#191715);font:inherit;font-size:12.5px;font-weight:500;line-height:1;cursor:pointer;transition:background .15s ease,border-color .15s ease,transform .1s ease,opacity .15s ease;-webkit-tap-highlight-color:transparent;}',
      '.ku-sp-btn:hover:not(:disabled){border-color:var(--muted,#78716C);}',
      '.ku-sp-btn:active:not(:disabled){transform:scale(0.97);}',
      '.ku-sp-btn:disabled{opacity:0.42;cursor:default;}',
      '.ku-sp-btn.is-active{border-color:var(--accent,#C84423);background:color-mix(in srgb,var(--accent,#C84423) 12%,var(--card,#FAF7F2));font-weight:600;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent,#C84423) 28%,transparent);}',
      '.ku-sp-dot{width:9px;height:9px;border-radius:999px;display:inline-block;flex-shrink:0;border:1px solid rgba(128,128,128,0.35);}',
      '.ku-sp-dot--ink{background:#191715;}',
      '[data-theme="dark"] .ku-sp-dot--ink{background:#F5EFE4;}',
      '.ku-sp-dot--red{background:#C84423;border-color:rgba(200,68,35,0.45);}',
      '.ku-scratchpad-stage{position:relative;width:100%;background-color:var(--card,#FAF7F2);background-image:radial-gradient(color-mix(in srgb,var(--fg,#191715) 14%,transparent) 1px,transparent 1px);background-size:18px 18px;}',
      'canvas.scratchpad-canvas{display:block;width:100%;height:220px;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:crosshair;background:transparent;}',
      '@media (min-width:768px){canvas.scratchpad-canvas{height:260px;}}',
      '.ku-sp-hint{position:absolute;right:12px;bottom:8px;pointer-events:none;font-size:11.5px;color:var(--muted,#78716C);opacity:0.75;letter-spacing:0.01em;transition:opacity .15s ease;}',
      '.ku-sp-hint.is-hidden{opacity:0;}'
    ].join('');
    document.head.appendChild(style);
  }

  function syncCanvasSize(forceRedraw) {
    var canvas = state.canvas;
    if (!canvas) return false;
    var rect = canvas.getBoundingClientRect();
    var w = Math.round(rect.width);
    var h = Math.round(rect.height);
    if (w <= 0 || h <= 0) return false;

    var dpr = Math.min(global.devicePixelRatio || 1, 3);
    if (w === state.cssWidth && h === state.cssHeight && dpr === state.dpr && canvas.width > 0) {
      if (forceRedraw) redraw();
      return true;
    }

    state.cssWidth = w;
    state.cssHeight = h;
    state.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    var ctx = state.ctx2d;
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    redraw();
    return true;
  }

  function drawDot(ctx, tool, pt) {
    var r = getStrokeWidth(tool, pt) / 2;
    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.fillStyle = getStrokeColor(tool);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawQuadSegment(ctx, tool, fromPt, ctrlPt, toPt, widthPt) {
    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = getStrokeColor(tool);
    ctx.lineWidth = getStrokeWidth(tool, widthPt);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(fromPt.x, fromPt.y);
    ctx.quadraticCurveTo(ctrlPt.x, ctrlPt.y, toPt.x, toPt.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawLineSegment(ctx, tool, fromPt, toPt, widthPt) {
    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = getStrokeColor(tool);
    ctx.lineWidth = getStrokeWidth(tool, widthPt);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(fromPt.x, fromPt.y);
    ctx.lineTo(toPt.x, toPt.y);
    ctx.stroke();
    ctx.restore();
  }

  function replayStroke(ctx, stroke) {
    var pts = stroke.points;
    if (!pts || pts.length === 0) return;
    if (pts.length === 1) {
      drawDot(ctx, stroke.tool, pts[0]);
      return;
    }

    var lastMid = pts[0];
    for (var i = 1; i < pts.length; i++) {
      var prev = pts[i - 1];
      var curr = pts[i];
      var mid = {
        x: (prev.x + curr.x) / 2,
        y: (prev.y + curr.y) / 2,
        p: (prev.p + curr.p) / 2,
        pointerType: curr.pointerType
      };
      drawQuadSegment(ctx, stroke.tool, lastMid, prev, mid, prev);
      lastMid = mid;
    }
    var lastPt = pts[pts.length - 1];
    drawLineSegment(ctx, stroke.tool, lastMid, lastPt, lastPt);
  }

  function redraw() {
    var ctx = state.ctx2d;
    var canvas = state.canvas;
    if (!ctx || !canvas || state.cssWidth <= 0 || state.cssHeight <= 0) return;

    ctx.save();
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, state.cssWidth, state.cssHeight);
    ctx.restore();

    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    for (var i = 0; i < state.strokes.length; i++) {
      replayStroke(ctx, state.strokes[i]);
    }
    if (state.currentStroke) {
      replayStroke(ctx, state.currentStroke);
    }
  }

  function updateToolbarUI() {
    var btns = state.buttons;
    var hasStrokes = state.strokes.length > 0 || (state.currentStroke && state.currentStroke.points.length > 0);

    if (btns.pen) btns.pen.classList.toggle('is-active', state.tool === 'pen');
    if (btns.red) btns.red.classList.toggle('is-active', state.tool === 'red');
    if (btns.eraser) btns.eraser.classList.toggle('is-active', state.tool === 'eraser');
    if (btns.undo) btns.undo.disabled = state.strokes.length === 0;
    if (btns.clear) btns.clear.disabled = !hasStrokes;
    if (state.hintEl) state.hintEl.classList.toggle('is-hidden', !!hasStrokes);
    if (state.canvas) {
      state.canvas.style.cursor = state.tool === 'eraser' ? 'cell' : 'crosshair';
    }
  }

  function toCanvasPoint(ev, rect) {
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
      p: typeof ev.pressure === 'number' ? ev.pressure : 0.5,
      pointerType: ev.pointerType || 'mouse'
    };
  }

  function handlePointerDown(e) {
    if (!state.canvas || !state.ctx2d) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (state.activePointerId !== null) return;

    e.preventDefault();
    syncCanvasSize(false);

    state.activePointerId = e.pointerId;
    try {
      state.canvas.setPointerCapture(e.pointerId);
    } catch (_) {
      // Ignore if pointer capture is unsupported for synthetic events
    }

    var rect = state.canvas.getBoundingClientRect();
    var pt = toCanvasPoint(e, rect);

    state.currentStroke = {
      tool: state.tool,
      points: [pt]
    };
    state.lastMid = pt;

    drawDot(state.ctx2d, state.tool, pt);
    updateToolbarUI();
  }

  function handlePointerMove(e) {
    if (state.activePointerId !== e.pointerId || !state.currentStroke || !state.ctx2d) return;
    e.preventDefault();

    var rect = state.canvas.getBoundingClientRect();
    var events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    var list = events && events.length > 0 ? events : [e];
    var pts = state.currentStroke.points;

    for (var i = 0; i < list.length; i++) {
      var pt = toCanvasPoint(list[i], rect);
      var prev = pts[pts.length - 1];
      var dx = pt.x - prev.x;
      var dy = pt.y - prev.y;
      if (dx * dx + dy * dy < 0.6) continue;

      var mid = {
        x: (prev.x + pt.x) / 2,
        y: (prev.y + pt.y) / 2,
        p: (prev.p + pt.p) / 2,
        pointerType: pt.pointerType
      };
      drawQuadSegment(state.ctx2d, state.currentStroke.tool, state.lastMid, prev, mid, prev);
      state.lastMid = mid;
      pts.push(pt);
    }
  }

  function finishStroke(e) {
    if (state.activePointerId !== e.pointerId) return;
    if (state.canvas) {
      try {
        if (state.canvas.hasPointerCapture && state.canvas.hasPointerCapture(e.pointerId)) {
          state.canvas.releasePointerCapture(e.pointerId);
        }
      } catch (_) {
        // Ignore release errors
      }
    }

    if (state.currentStroke && state.currentStroke.points.length > 0) {
      var pts = state.currentStroke.points;
      if (pts.length >= 2 && state.lastMid && state.ctx2d) {
        var lastPt = pts[pts.length - 1];
        drawLineSegment(state.ctx2d, state.currentStroke.tool, state.lastMid, lastPt, lastPt);
      }
      state.strokes.push(state.currentStroke);
    }

    state.currentStroke = null;
    state.activePointerId = null;
    state.lastMid = null;
    updateToolbarUI();
  }

  function cleanupObservers() {
    if (state.resizeObserver) {
      state.resizeObserver.disconnect();
      state.resizeObserver = null;
    }
    if (state.themeObserver) {
      state.themeObserver.disconnect();
      state.themeObserver = null;
    }
  }

  function makeButton(label, extraClass, dotClass) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ku-sp-btn' + (extraClass ? ' ' + extraClass : '');
    if (dotClass) {
      var dot = document.createElement('span');
      dot.className = 'ku-sp-dot ' + dotClass;
      dot.setAttribute('aria-hidden', 'true');
      btn.appendChild(dot);
    }
    btn.appendChild(document.createTextNode(label));
    return btn;
  }

  var KartScratchpad = {
    mount: function (containerEl) {
      if (!containerEl) return;
      injectStyles();
      cleanupObservers();

      state.container = containerEl;
      state.currentStroke = null;
      state.activePointerId = null;
      state.lastMid = null;
      state.cssWidth = 0;
      state.cssHeight = 0;

      var root = document.createElement('div');
      root.className = 'ku-scratchpad';

      var bar = document.createElement('div');
      bar.className = 'ku-scratchpad-bar';

      var leftGroup = document.createElement('div');
      leftGroup.className = 'ku-sp-group';

      var rightGroup = document.createElement('div');
      rightGroup.className = 'ku-sp-group';

      var btnPen = makeButton('Kalem', '', 'ku-sp-dot--ink');
      var btnRed = makeButton('Kırmızı', '', 'ku-sp-dot--red');
      var btnEraser = makeButton('Silgi', '', '');
      var btnUndo = makeButton('Geri Al', '', '');
      var btnClear = makeButton('Temizle', '', '');

      btnPen.addEventListener('click', function () { KartScratchpad.setTool('pen'); });
      btnRed.addEventListener('click', function () { KartScratchpad.setTool('red'); });
      btnEraser.addEventListener('click', function () { KartScratchpad.setTool('eraser'); });
      btnUndo.addEventListener('click', function () { KartScratchpad.undo(); });
      btnClear.addEventListener('click', function () { KartScratchpad.clear(); });

      leftGroup.appendChild(btnPen);
      leftGroup.appendChild(btnRed);
      leftGroup.appendChild(btnEraser);
      rightGroup.appendChild(btnUndo);
      rightGroup.appendChild(btnClear);

      bar.appendChild(leftGroup);
      bar.appendChild(rightGroup);

      var stage = document.createElement('div');
      stage.className = 'ku-scratchpad-stage';

      var canvas = document.createElement('canvas');
      canvas.className = 'scratchpad-canvas';
      canvas.style.touchAction = 'none';
      canvas.setAttribute('aria-label', 'Çözüm karalama alanı');

      var hint = document.createElement('span');
      hint.className = 'ku-sp-hint';
      hint.textContent = 'Karalama alanı';

      stage.appendChild(canvas);
      stage.appendChild(hint);

      root.appendChild(bar);
      root.appendChild(stage);

      containerEl.innerHTML = '';
      containerEl.appendChild(root);

      state.stage = stage;
      state.canvas = canvas;
      state.ctx2d = canvas.getContext('2d');
      state.hintEl = hint;
      state.buttons = {
        pen: btnPen,
        red: btnRed,
        eraser: btnEraser,
        undo: btnUndo,
        clear: btnClear
      };

      canvas.addEventListener('pointerdown', handlePointerDown);
      canvas.addEventListener('pointermove', handlePointerMove);
      canvas.addEventListener('pointerup', finishStroke);
      canvas.addEventListener('pointercancel', finishStroke);

      if (typeof ResizeObserver === 'function') {
        state.resizeObserver = new ResizeObserver(function () {
          syncCanvasSize(false);
        });
        state.resizeObserver.observe(stage);
      }

      if (typeof MutationObserver === 'function' && document.documentElement) {
        state.themeObserver = new MutationObserver(function () {
          redraw();
        });
        state.themeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme']
        });
      }

      syncCanvasSize(false);
      updateToolbarUI();
    },

    setTool: function (toolName) {
      if (toolName !== 'pen' && toolName !== 'red' && toolName !== 'eraser') return;
      state.tool = toolName;
      updateToolbarUI();
    },

    undo: function () {
      if (state.strokes.length === 0) return;
      state.strokes.pop();
      redraw();
      updateToolbarUI();
    },

    clear: function () {
      state.strokes = [];
      state.currentStroke = null;
      state.activePointerId = null;
      state.lastMid = null;
      if (state.ctx2d && state.cssWidth > 0 && state.cssHeight > 0) {
        state.ctx2d.save();
        state.ctx2d.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
        state.ctx2d.clearRect(0, 0, state.cssWidth, state.cssHeight);
        state.ctx2d.restore();
      }
      updateToolbarUI();
    },

    redraw: function () {
      syncCanvasSize(true);
    },

    getStrokeCount: function () {
      return state.strokes.length;
    }
  };

  global.KartScratchpad = KartScratchpad;
})(window);
