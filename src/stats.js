(function (global) {
  'use strict';

  var STYLE_ID = 'ku-stats-styles';
  var DAY_MS = 86400000;

  function defaultEscHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function toLocalDateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseLocalDay(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(str || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  }

  function addDays(baseDate, offsetDays) {
    return new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate() + offsetDays,
      0, 0, 0, 0
    );
  }

  function getLogDateStr(entry) {
    if (!entry) return '';
    if (typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(entry.date)) {
      return entry.date.slice(0, 10);
    }
    if (entry.ts != null) {
      var d = new Date(entry.ts);
      if (!isNaN(d.getTime())) return toLocalDateStr(d);
    }
    return '';
  }

  function getFsrsState(fsrsStates, cardId) {
    if (!fsrsStates || cardId == null) return null;
    if (typeof fsrsStates.get === 'function') {
      return fsrsStates.get(cardId) || null;
    }
    return Object.prototype.hasOwnProperty.call(fsrsStates, cardId) ? fsrsStates[cardId] : null;
  }

  function parseDueDay(due) {
    if (due == null || due === '') return null;
    if (due instanceof Date) {
      if (isNaN(due.getTime())) return null;
      return new Date(due.getFullYear(), due.getMonth(), due.getDate(), 0, 0, 0, 0);
    }
    if (typeof due === 'number' && isFinite(due)) {
      var ms = due < 1e11 ? due * 1000 : due;
      var nd = new Date(ms);
      if (isNaN(nd.getTime())) return null;
      return new Date(nd.getFullYear(), nd.getMonth(), nd.getDate(), 0, 0, 0, 0);
    }
    if (typeof due === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(due.trim())) {
        return parseLocalDay(due.trim());
      }
      var parsed = new Date(due);
      if (!isNaN(parsed.getTime())) {
        return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 0, 0, 0, 0);
      }
    }
    return null;
  }

  function classifyCard(st) {
    if (st && st.suspended) return 'suspended';
    if (!st) return 'new';
    var rawState = st.state;
    var stateStr = typeof rawState === 'string' ? rawState.toLowerCase() : '';
    if (rawState === 0 || stateStr === 'new' || (!rawState && !st.due && !st.reps)) {
      return 'new';
    }
    var isLearning = rawState === 1 || rawState === 3 || stateStr === 'learning' || stateStr === 'relearning';
    var days = typeof st.scheduledDays === 'number'
      ? st.scheduledDays
      : (typeof st.stability === 'number' ? st.stability : 0);
    if (!isLearning && days >= 21) {
      return 'mature';
    }
    return 'learning';
  }

  function isNewState(st) {
    if (!st) return true;
    var raw = st.state;
    if (raw === 0) return true;
    if (typeof raw === 'string' && raw.toLowerCase() === 'new') return true;
    return false;
  }

  function stripText(raw, maxLen) {
    var txt = String(raw == null ? '' : raw)
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!txt) return 'İsimsiz kart';
    if (txt.length > maxLen) return txt.slice(0, maxLen - 1) + '…';
    return txt;
  }

  function getHeatmapLevel(count) {
    if (count <= 0) return 0;
    if (count <= 5) return 1;
    if (count <= 15) return 2;
    if (count <= 30) return 3;
    return 4;
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.ku-stats,.ku-stats *{box-sizing:border-box;}',
      '.ku-stats{display:flex;flex-direction:column;gap:14px;width:100%;max-width:100%;min-width:0;color:var(--fg,#191715);}',
      '.ku-st-kpi-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}',
      '@media (min-width:640px){.ku-st-kpi-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;}}',
      '.ku-st-card{background:var(--card,#FAF7F2);border:1px solid var(--border,rgba(25,23,21,0.12));border-radius:14px;padding:14px;min-width:0;overflow:hidden;}',
      '.ku-st-kpi{background:var(--card,#FAF7F2);border:1px solid var(--border,rgba(25,23,21,0.12));border-radius:14px;padding:12px 14px;min-width:0;display:flex;flex-direction:column;gap:4px;}',
      '.ku-st-kpi-label{font-size:12px;font-weight:600;color:var(--muted,#78716C);letter-spacing:0.01em;}',
      '.ku-st-kpi-val{font-size:24px;font-weight:700;line-height:1.15;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;}',
      '.ku-st-kpi-sub{font-size:11.5px;color:var(--muted,#78716C);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.ku-st-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;}',
      '.ku-st-title{margin:0;font-size:15px;font-weight:700;letter-spacing:-0.01em;}',
      '.ku-st-subtitle{font-size:12px;color:var(--muted,#78716C);}',
      '.ku-st-heat-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border-radius:10px;background:var(--surface,rgba(25,23,21,0.04));border:1px solid var(--border,rgba(25,23,21,0.09));font-size:12.5px;font-weight:500;margin-bottom:10px;min-height:36px;}',
      '.ku-st-heat-grid{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,minmax(0,1fr));grid-template-columns:repeat(8,minmax(0,1fr));gap:5px;width:100%;}',
      '@media (min-width:560px){.ku-st-heat-grid{grid-template-rows:repeat(4,minmax(0,1fr));grid-template-columns:repeat(14,minmax(0,1fr));gap:6px;}}',
      '.ku-st-cell{appearance:none;-webkit-appearance:none;width:100%;aspect-ratio:1/1;min-height:20px;border-radius:5px;border:1px solid var(--border,rgba(25,23,21,0.08));padding:0;cursor:pointer;transition:transform .1s ease,box-shadow .12s ease;-webkit-tap-highlight-color:transparent;}',
      '.ku-st-cell:hover{transform:scale(1.06);}',
      '.ku-st-cell.is-selected{outline:2px solid var(--fg,#191715);outline-offset:1px;}',
      '.ku-st-cell.lvl-0{background:color-mix(in srgb,var(--fg,#191715) 6%,transparent);}',
      '.ku-st-cell.lvl-1{background:color-mix(in srgb,var(--emerald,#2E7D5B) 28%,var(--surface,#fff));border-color:color-mix(in srgb,var(--emerald,#2E7D5B) 25%,transparent);}',
      '.ku-st-cell.lvl-2{background:color-mix(in srgb,var(--emerald,#2E7D5B) 52%,var(--surface,#fff));border-color:color-mix(in srgb,var(--emerald,#2E7D5B) 45%,transparent);}',
      '.ku-st-cell.lvl-3{background:color-mix(in srgb,var(--emerald,#2E7D5B) 76%,var(--surface,#fff));border-color:color-mix(in srgb,var(--emerald,#2E7D5B) 70%,transparent);}',
      '.ku-st-cell.lvl-4{background:var(--emerald,#2E7D5B);border-color:var(--emerald,#2E7D5B);}',
      '.ku-st-heat-legend{display:flex;align-items:center;justify-content:flex-end;gap:5px;margin-top:10px;font-size:11px;color:var(--muted,#78716C);}',
      '.ku-st-swatch{width:11px;height:11px;border-radius:3px;display:inline-block;border:1px solid var(--border,rgba(25,23,21,0.08));}',
      '.ku-st-swatch.lvl-0{background:color-mix(in srgb,var(--fg,#191715) 6%,transparent);}',
      '.ku-st-swatch.lvl-1{background:color-mix(in srgb,var(--emerald,#2E7D5B) 28%,var(--surface,#fff));}',
      '.ku-st-swatch.lvl-2{background:color-mix(in srgb,var(--emerald,#2E7D5B) 52%,var(--surface,#fff));}',
      '.ku-st-swatch.lvl-3{background:color-mix(in srgb,var(--emerald,#2E7D5B) 76%,var(--surface,#fff));}',
      '.ku-st-swatch.lvl-4{background:var(--emerald,#2E7D5B);}',
      '.ku-st-svg-wrap{width:100%;overflow:hidden;}',
      '.ku-st-svg{display:block;width:100%;height:auto;}',
      '.ku-st-bar-track{display:flex;width:100%;height:12px;border-radius:999px;overflow:hidden;background:color-mix(in srgb,var(--fg,#191715) 8%,transparent);gap:1px;}',
      '.ku-st-bar-seg{height:100%;min-width:3px;transition:width .25s ease;}',
      '.ku-st-mat-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px;}',
      '@media (min-width:640px){.ku-st-mat-grid{grid-template-columns:repeat(4,minmax(0,1fr));}}',
      '.ku-st-mat-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface,rgba(25,23,21,0.03));border:1px solid var(--border,rgba(25,23,21,0.08));font-size:12.5px;min-width:0;}',
      '.ku-st-mat-left{display:flex;align-items:center;gap:7px;min-width:0;}',
      '.ku-st-dot{width:9px;height:9px;border-radius:999px;flex-shrink:0;}',
      '.ku-st-mat-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted,#78716C);font-weight:500;}',
      '.ku-st-mat-val{font-weight:700;font-variant-numeric:tabular-nums;flex-shrink:0;}',
      '.ku-st-leech-ok{display:flex;align-items:center;gap:8px;padding:11px 13px;border-radius:10px;background:color-mix(in srgb,var(--emerald,#2E7D5B) 11%,var(--surface,#fff));border:1px solid color-mix(in srgb,var(--emerald,#2E7D5B) 28%,transparent);color:var(--emerald,#2E7D5B);font-size:13px;font-weight:600;}',
      '.ku-st-leech-list{display:flex;flex-direction:column;gap:8px;}',
      '.ku-st-leech-row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:10px 12px;border-radius:11px;background:var(--surface,rgba(25,23,21,0.03));border:1px solid var(--border,rgba(25,23,21,0.1));}',
      '.ku-st-leech-info{min-width:0;flex:1 1 200px;display:flex;flex-direction:column;gap:4px;}',
      '.ku-st-leech-text{font-size:13.5px;font-weight:600;line-height:1.35;word-break:break-word;}',
      '.ku-st-badges{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}',
      '.ku-st-badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:var(--card,#FAF7F2);border:1px solid var(--border,rgba(25,23,21,0.12));color:var(--muted,#78716C);}',
      '.ku-st-badge--warn{background:color-mix(in srgb,var(--terra,#C84423) 12%,var(--card,#FAF7F2));border-color:color-mix(in srgb,var(--terra,#C84423) 28%,transparent);color:var(--terra,#C84423);}',
      '.ku-st-badge--susp{background:color-mix(in srgb,var(--gold,#B8860B) 14%,var(--card,#FAF7F2));border-color:color-mix(in srgb,var(--gold,#B8860B) 32%,transparent);color:var(--gold,#B8860B);}',
      '.ku-st-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}',
      '.ku-st-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:6px 12px;border-radius:9px;border:1px solid var(--border,rgba(25,23,21,0.15));background:var(--card,#FAF7F2);color:var(--fg,#191715);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;transition:background .15s ease,border-color .15s ease,transform .1s ease;-webkit-tap-highlight-color:transparent;}',
      '.ku-st-btn:hover{border-color:var(--muted,#78716C);}',
      '.ku-st-btn:active{transform:scale(0.98);}',
      '.ku-st-btn--primary{border-color:color-mix(in srgb,var(--accent,#C84423) 40%,transparent);background:color-mix(in srgb,var(--accent,#C84423) 10%,var(--card,#FAF7F2));color:var(--accent,#C84423);}',
      '.ku-st-backup-grid{display:flex;flex-wrap:wrap;gap:8px;}',
      '.ku-st-backup-grid .ku-st-btn{flex:1 1 160px;min-height:40px;}'
    ].join('');
    document.head.appendChild(style);
  }

  function render(containerEl, ctx) {
    if (!containerEl) return;
    injectStyles();

    ctx = ctx || {};
    var esc = typeof ctx.escHtml === 'function' ? ctx.escHtml : defaultEscHtml;
    var cards = Array.isArray(ctx.cards) ? ctx.cards : [];
    var fsrsStates = ctx.fsrsStates || {};
    var reviewLog = Array.isArray(ctx.reviewLog) ? ctx.reviewLog : [];

    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    var todayStr = toLocalDateStr(today);
    var yesterdayStr = toLocalDateStr(addDays(today, -1));
    var thirtyDaysAgoStr = toLocalDateStr(addDays(today, -29));

    // Aggregate reviewLog by day & compute 30-day retention
    var countsByDate = Object.create(null);
    var todayMs = 0;
    var total30 = 0;
    var passed30 = 0;

    for (var i = 0; i < reviewLog.length; i++) {
      var r = reviewLog[i];
      if (!r) continue;
      var dStr = getLogDateStr(r);
      if (dStr) {
        countsByDate[dStr] = (countsByDate[dStr] || 0) + 1;
        if (dStr === todayStr && typeof r.ms === 'number' && r.ms > 0) {
          todayMs += r.ms;
        }
        if (dStr >= thirtyDaysAgoStr && dStr <= todayStr) {
          total30 += 1;
          if (r.rating >= 2 && r.rating <= 4) {
            passed30 += 1;
          }
        }
      }
    }

    var todayCount = countsByDate[todayStr] || 0;

    // Active streak (counting today or yesterday backwards)
    var streak = 0;
    var streakAnchor = countsByDate[todayStr] > 0
      ? today
      : (countsByDate[yesterdayStr] > 0 ? addDays(today, -1) : null);
    if (streakAnchor) {
      var cursor = streakAnchor;
      while (countsByDate[toLocalDateStr(cursor)] > 0) {
        streak += 1;
        cursor = addDays(cursor, -1);
      }
    }

    // 30-day retention color rule
    var retentionText = '—';
    var retentionColor = 'var(--muted,#78716C)';
    var retentionSub = 'Son 30 gün · veri yok';
    if (total30 > 0) {
      var retentionPct = Math.round((passed30 / total30) * 100);
      retentionText = '%' + retentionPct;
      retentionSub = passed30 + '/' + total30 + ' tekrar (30g)';
      if (retentionPct >= 90) {
        retentionColor = 'var(--emerald,#2E7D5B)';
      } else if (retentionPct >= 75) {
        retentionColor = 'var(--gold,#B8860B)';
      } else {
        retentionColor = 'var(--accent,#C84423)';
      }
    }

    // Card maturity, 14-day forecast, and leech list (including ::rev reversed units)
    var matCounts = { new: 0, learning: 0, mature: 0, suspended: 0 };
    var forecastCounts = new Array(14);
    for (var f = 0; f < 14; f++) forecastCounts[f] = 0;
    var leeches = [];
    var totalUnits = 0;

    for (var cIdx = 0; cIdx < cards.length; cIdx++) {
      var card = cards[cIdx];
      if (!card) continue;
      var unitKeys = [card.id];
      if (card.type === 'reversed' && card.front && card.back) unitKeys.push(card.id + '::rev');

      for (var uIdx = 0; uIdx < unitKeys.length; uIdx++) {
        var uKey = unitKeys[uIdx];
        totalUnits += 1;
        var st = getFsrsState(fsrsStates, uKey);
        var bucket = classifyCard(st);
        matCounts[bucket] += 1;

        if (st && !st.suspended && !isNewState(st) && st.buriedUntil !== todayStr && st.due != null) {
          var dueDay = parseDueDay(st.due);
          if (dueDay) {
            var diffDays = Math.round((dueDay.getTime() - today.getTime()) / DAY_MS);
            if (diffDays >= 0 && diffDays < 14) {
              forecastCounts[diffDays] += 1;
            } else if (diffDays < 0) {
              forecastCounts[0] += 1;
            }
          }
        }

        if (st && (st.leech === true || (typeof st.lapses === 'number' && st.lapses >= 6))) {
          leeches.push({ card: card, cardKey: uKey, state: st, lapses: st.lapses || 0 });
        }
      }
    }

    leeches.sort(function (a, b) { return b.lapses - a.lapses; });

    var totalCards = totalUnits;
    var activeCards = totalCards - matCounts.suspended;
    var maturePct = activeCards > 0 ? Math.round((matCounts.mature / activeCards) * 100) : 0;

    var todaySub = 'Hedefine devam et';
    if (todayCount > 0) {
      var mins = Math.round(todayMs / 60000);
      todaySub = todayMs > 0 ? (mins >= 1 ? mins + ' dk çalışma' : '<1 dk çalışma') : 'Bugün tekrar';
    }

    var streakSub = countsByDate[todayStr] > 0
      ? 'Bugün tamamlandı'
      : (streak > 0 ? 'Bugünkü tekrar bekleniyor' : 'Yeni seri başlat');

    // 56-day heatmap data (oldest -> today)
    var heatmapDays = [];
    for (var h = -55; h <= 0; h++) {
      var hd = addDays(today, h);
      var hStr = toLocalDateStr(hd);
      var hCount = countsByDate[hStr] || 0;
      heatmapDays.push({
        date: hStr,
        count: hCount,
        level: getHeatmapLevel(hCount)
      });
    }

    // Build 14-day SVG Bar Chart
    var maxForecast = 0;
    var totalForecast14 = 0;
    for (var m = 0; m < 14; m++) {
      if (forecastCounts[m] > maxForecast) maxForecast = forecastCounts[m];
      totalForecast14 += forecastCounts[m];
    }
    var scaleMax = maxForecast > 0 ? maxForecast : 1;

    var svgW = 560;
    var svgH = 196;
    var padX = 14;
    var padTop = 26;
    var padBottom = 28;
    var plotW = svgW - padX * 2;
    var plotH = svgH - padTop - padBottom;
    var slotW = plotW / 14;
    var barW = 22;
    var baselineY = padTop + plotH;

    var svgParts = [];
    svgParts.push(
      '<svg class="ku-st-svg" viewBox="0 0 ' + svgW + ' ' + svgH + '" role="img" aria-label="Gelecek 14 gün tekrar yükü grafiği">'
    );
    svgParts.push('<title>Gelecek 14 Gün Yük Tahmini</title>');
    svgParts.push(
      '<line x1="' + padX + '" y1="' + (padTop + plotH / 2) + '" x2="' + (svgW - padX) + '" y2="' + (padTop + plotH / 2) + '" stroke="var(--border,rgba(25,23,21,0.12))" stroke-dasharray="3 3" stroke-width="1" />'
    );
    svgParts.push(
      '<line x1="' + padX + '" y1="' + baselineY + '" x2="' + (svgW - padX) + '" y2="' + baselineY + '" stroke="var(--border,rgba(25,23,21,0.22))" stroke-width="1" />'
    );

    for (var b = 0; b < 14; b++) {
      var val = forecastCounts[b];
      var cx = padX + b * slotW + slotW / 2;
      var bx = cx - barW / 2;
      var barH = val > 0 ? Math.max(4, Math.round((val / scaleMax) * plotH)) : 2;
      var by = baselineY - barH;
      var fill = val === 0
        ? 'color-mix(in srgb,var(--fg,#191715) 14%,transparent)'
        : (b === 0 ? 'var(--accent,#C84423)' : 'var(--emerald,#2E7D5B)');
      var valFill = val === 0 ? 'var(--muted,#78716C)' : 'var(--fg,#191715)';
      var xLabel = b === 0 ? 'Bugün' : '+' + b + 'g';

      svgParts.push(
        '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + barW + '" height="' + barH + '" rx="4" fill="' + fill + '">' +
        '<title>' + esc(xLabel + ': ' + val + ' kart') + '</title>' +
        '</rect>'
      );
      svgParts.push(
        '<text x="' + cx.toFixed(1) + '" y="' + (by - 6).toFixed(1) + '" text-anchor="middle" font-size="11.5" font-weight="' + (val > 0 ? '700' : '500') + '" fill="' + valFill + '">' + val + '</text>'
      );
      svgParts.push(
        '<text x="' + cx.toFixed(1) + '" y="' + (svgH - 8) + '" text-anchor="middle" font-size="11" font-weight="' + (b === 0 ? '700' : '500') + '" fill="' + (b === 0 ? 'var(--fg,#191715)' : 'var(--muted,#78716C)') + '">' + esc(xLabel) + '</text>'
      );
    }
    svgParts.push('</svg>');

    // Stacked maturity bar segments
    var matItems = [
      { key: 'new', label: 'Yeni', count: matCounts.new, color: '#4A7C9B' },
      { key: 'learning', label: 'Öğreniliyor', count: matCounts.learning, color: 'var(--gold,#B8860B)' },
      { key: 'mature', label: 'Olgun (21g+)', count: matCounts.mature, color: 'var(--emerald,#2E7D5B)' },
      { key: 'suspended', label: 'Askıda', count: matCounts.suspended, color: 'var(--muted,#78716C)' }
    ];

    var segHtml = '';
    if (totalCards > 0) {
      for (var s = 0; s < matItems.length; s++) {
        if (matItems[s].count <= 0) continue;
        var wPct = ((matItems[s].count / totalCards) * 100).toFixed(2);
        segHtml += '<div class="ku-st-bar-seg" style="width:' + wPct + '%;background:' + matItems[s].color + '" title="' + esc(matItems[s].label + ': ' + matItems[s].count) + '"></div>';
      }
    }

    var matLegendHtml = matItems.map(function (it) {
      var pct = totalCards > 0 ? Math.round((it.count / totalCards) * 100) : 0;
      return (
        '<div class="ku-st-mat-item">' +
          '<div class="ku-st-mat-left">' +
            '<span class="ku-st-dot" style="background:' + it.color + '"></span>' +
            '<span class="ku-st-mat-name">' + esc(it.label) + '</span>' +
          '</div>' +
          '<span class="ku-st-mat-val">' + it.count + ' <span style="font-weight:500;color:var(--muted,#78716C);font-size:11px">(%' + pct + ')</span></span>' +
        '</div>'
      );
    }).join('');

    // Heatmap cells HTML
    var heatCellsHtml = heatmapDays.map(function (d, idx) {
      var selectedCls = idx === heatmapDays.length - 1 ? ' is-selected' : '';
      return (
        '<button type="button" class="ku-st-cell lvl-' + d.level + selectedCls + '" ' +
          'data-date="' + esc(d.date) + '" data-count="' + d.count + '" ' +
          'aria-label="' + esc(d.date + ' · ' + d.count + ' kart tekrar edildi') + '" ' +
          'title="' + esc(d.date + ' · ' + d.count + ' kart tekrar edildi') + '"></button>'
      );
    }).join('');

    // Leech list HTML
    var leechHtml = '';
    if (leeches.length === 0) {
      leechHtml = '<div class="ku-st-leech-ok">✓ Sülük kart yok — tüm tekrarlar sağlıklı ilerliyor.</div>';
    } else {
      leechHtml = '<div class="ku-st-leech-list">' + leeches.map(function (item, idx) {
        var c = item.card;
        var stItem = item.state;
        var preview = stripText(c.front || c.q || c.question || c.title || c.id, 90);
        var deckName = c.deck || c.deckName || c.subject || 'Genel';
        var unsuspendBtn = stItem.suspended
          ? '<button type="button" class="ku-st-btn" data-leech-action="unsuspend" data-idx="' + idx + '">Askıdan Kaldır</button>'
          : '';
        var suspBadge = stItem.suspended
          ? '<span class="ku-st-badge ku-st-badge--susp">Askıda</span>'
          : '';
        return (
          '<div class="ku-st-leech-row">' +
            '<div class="ku-st-leech-info">' +
              '<div class="ku-st-leech-text">' + esc(preview) + '</div>' +
              '<div class="ku-st-badges">' +
                '<span class="ku-st-badge">' + esc(deckName) + '</span>' +
                '<span class="ku-st-badge ku-st-badge--warn">' + item.lapses + ' unutma</span>' +
                suspBadge +
              '</div>' +
            '</div>' +
            '<div class="ku-st-actions">' +
              '<button type="button" class="ku-st-btn ku-st-btn--primary" data-leech-action="open" data-idx="' + idx + '">İncele</button>' +
              unsuspendBtn +
            '</div>' +
          '</div>'
        );
      }).join('') + '</div>';
    }

    containerEl.innerHTML =
      '<div class="ku-stats">' +
        // 1. Top 4 KPI Grid
        '<div class="ku-st-kpi-grid">' +
          '<div class="ku-st-kpi">' +
            '<span class="ku-st-kpi-label">Bugün</span>' +
            '<span class="ku-st-kpi-val">' + todayCount + '</span>' +
            '<span class="ku-st-kpi-sub">' + esc(todaySub) + '</span>' +
          '</div>' +
          '<div class="ku-st-kpi">' +
            '<span class="ku-st-kpi-label">Aktif Seri</span>' +
            '<span class="ku-st-kpi-val">' + streak + ' gün</span>' +
            '<span class="ku-st-kpi-sub">' + esc(streakSub) + '</span>' +
          '</div>' +
          '<div class="ku-st-kpi">' +
            '<span class="ku-st-kpi-label">Hatırlama</span>' +
            '<span class="ku-st-kpi-val" style="color:' + retentionColor + '">' + esc(retentionText) + '</span>' +
            '<span class="ku-st-kpi-sub">' + esc(retentionSub) + '</span>' +
          '</div>' +
          '<div class="ku-st-kpi">' +
            '<span class="ku-st-kpi-label">Olgun (21g+)</span>' +
            '<span class="ku-st-kpi-val">' + matCounts.mature + ' / ' + activeCards + '</span>' +
            '<span class="ku-st-kpi-sub">%' + maturePct + ' aktif yüz</span>' +
          '</div>' +
        '</div>' +

        // 2. 56-Day Heatmap
        '<section class="ku-st-card">' +
          '<div class="ku-st-head">' +
            '<h2 class="ku-st-title">8 Haftalık Çalışma Isı Tablosu</h2>' +
            '<span class="ku-st-subtitle">Son 56 gün</span>' +
          '</div>' +
          '<div class="ku-st-heat-banner" data-role="heat-banner">' +
            '<span>' + esc(todayStr + ' · ' + todayCount + ' kart tekrar edildi') + '</span>' +
          '</div>' +
          '<div class="ku-st-heat-grid" data-role="heat-grid">' + heatCellsHtml + '</div>' +
          '<div class="ku-st-heat-legend">' +
            '<span>Az</span>' +
            '<span class="ku-st-swatch lvl-0" title="0 kart"></span>' +
            '<span class="ku-st-swatch lvl-1" title="1–5 kart"></span>' +
            '<span class="ku-st-swatch lvl-2" title="6–15 kart"></span>' +
            '<span class="ku-st-swatch lvl-3" title="16–30 kart"></span>' +
            '<span class="ku-st-swatch lvl-4" title="31+ kart"></span>' +
            '<span>Çok</span>' +
          '</div>' +
        '</section>' +

        // 3. 14-Day Forecast SVG Bar Chart
        '<section class="ku-st-card">' +
          '<div class="ku-st-head">' +
            '<h2 class="ku-st-title">Gelecek 14 Gün Yük Tahmini</h2>' +
            '<span class="ku-st-subtitle">Toplam ' + totalForecast14 + ' planlı tekrar</span>' +
          '</div>' +
          '<div class="ku-st-svg-wrap">' + svgParts.join('') + '</div>' +
        '</section>' +

        // 4. Card Maturity Distribution
        '<section class="ku-st-card">' +
          '<div class="ku-st-head">' +
            '<h2 class="ku-st-title">Kart Olgunluk Dağılımı</h2>' +
            '<span class="ku-st-subtitle">' + cards.length + ' kart (' + totalCards + ' tekrar yüzü)</span>' +
          '</div>' +
          '<div class="ku-st-bar-track">' + segHtml + '</div>' +
          '<div class="ku-st-mat-grid">' + matLegendHtml + '</div>' +
        '</section>' +

        // 5. Leech Warning List
        '<section class="ku-st-card">' +
          '<div class="ku-st-head">' +
            '<h2 class="ku-st-title">Sülük (Leech) Uyarı Listesi</h2>' +
            '<span class="ku-st-subtitle">' + (leeches.length > 0 ? leeches.length + ' zorlayıcı kart' : 'Temiz') + '</span>' +
          '</div>' +
          leechHtml +
        '</section>' +

        // 6. Data Ownership, Import & Backup
        '<section class="ku-st-card">' +
          '<div class="ku-st-head">' +
            '<h2 class="ku-st-title">Veri Sahipliği, Paylaşım &amp; Yedekleme</h2>' +
            '<span class="ku-st-subtitle">Deste veya yedek dosyası (.json / Anki .tsv) içe ve dışa aktar</span>' +
          '</div>' +
          '<div class="ku-st-backup-grid">' +
            '<button type="button" class="ku-st-btn ku-st-btn--primary" data-export="import"><svg class="ui-ico ui-ico--sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg><span>İçe Aktar (.json / .tsv)</span></button>' +
            '<button type="button" class="ku-st-btn" data-export="tsv"><svg class="ui-ico ui-ico--sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg><span>Anki (.tsv) İndir</span></button>' +
            '<button type="button" class="ku-st-btn" data-export="json"><svg class="ui-ico ui-ico--sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg><span>JSON Yedek Al</span></button>' +
            '<button type="button" class="ku-st-btn" data-export="copy"><svg class="ui-ico ui-ico--sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg><span>Sohbete Özet Kopyala</span></button>' +
          '</div>' +
        '</section>' +
      '</div>';

    // Wire heatmap interaction
    var heatGrid = containerEl.querySelector('[data-role="heat-grid"]');
    var heatBanner = containerEl.querySelector('[data-role="heat-banner"]');
    if (heatGrid && heatBanner) {
      heatGrid.addEventListener('click', function (e) {
        var cell = e.target.closest('.ku-st-cell');
        if (!cell) return;
        var prev = heatGrid.querySelector('.ku-st-cell.is-selected');
        if (prev) prev.classList.remove('is-selected');
        cell.classList.add('is-selected');
        var d = cell.getAttribute('data-date') || '';
        var cnt = cell.getAttribute('data-count') || '0';
        heatBanner.textContent = d + ' · ' + cnt + ' kart tekrar edildi';
      });
    }

    // Wire leech actions
    var leechButtons = containerEl.querySelectorAll('[data-leech-action]');
    for (var l = 0; l < leechButtons.length; l++) {
      leechButtons[l].addEventListener('click', function (e) {
        var btn = e.currentTarget;
        var idx = Number(btn.getAttribute('data-idx'));
        var item = leeches[idx];
        if (!item) return;
        var action = btn.getAttribute('data-leech-action');
        if (action === 'open' && typeof ctx.onOpenLeechCard === 'function') {
          ctx.onOpenLeechCard(item.cardKey || item.card.id);
        } else if (action === 'unsuspend' && typeof ctx.onUnsuspendCard === 'function') {
          ctx.onUnsuspendCard(item.cardKey || item.card.id);
        }
      });
    }

    // Wire export / import / backup actions
    var btnImport = containerEl.querySelector('[data-export="import"]');
    var btnTsv = containerEl.querySelector('[data-export="tsv"]');
    var btnJson = containerEl.querySelector('[data-export="json"]');
    var btnCopy = containerEl.querySelector('[data-export="copy"]');

    if (btnImport) {
      btnImport.addEventListener('click', function () {
        if (typeof ctx.onImportFile === 'function') ctx.onImportFile();
      });
    }
    if (btnTsv) {
      btnTsv.addEventListener('click', function () {
        if (typeof ctx.onExportTsv === 'function') ctx.onExportTsv();
      });
    }
    if (btnJson) {
      btnJson.addEventListener('click', function () {
        if (typeof ctx.onExportJson === 'function') ctx.onExportJson();
      });
    }
    if (btnCopy) {
      btnCopy.addEventListener('click', function () {
        if (typeof ctx.onCopySummaryForChat === 'function') ctx.onCopySummaryForChat(btnCopy);
      });
    }
  }

  global.KartStats = {
    render: render
  };
})(window);
