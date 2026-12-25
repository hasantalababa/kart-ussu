(function (global) {
  "use strict";

  var SNAPSHOT_KEY = "ku_widget_snapshot_v1";
  var PALETTE_KEY = "ku_palette_v1";
  var THEME_KEY = "ku_theme_v1";
  var MODAL_ID = "widget-modal";
  var STYLE_ID = "ku-widget-bridge-styles";

  var modalFlipped = false;

  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function nl2br(str) {
    return escHtml(str).replace(/\n/g, "<br>");
  }

  function formatClozeText(str, revealed) {
    var raw = String(str == null ? "" : str);
    var parts = [];
    var re = /\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
    var lastIndex = 0;
    var match;
    while ((match = re.exec(raw)) !== null) {
      if (match.index > lastIndex) {
        parts.push(nl2br(raw.slice(lastIndex, match.index)));
      }
      var answer = match[1] || "";
      var hint = match[2] || "...";
      if (revealed) {
        parts.push('<span class="kw-cloze-ans">' + escHtml(answer) + "</span>");
      } else {
        parts.push('<span class="kw-cloze-blank">[' + escHtml(hint) + "]</span>");
      }
      lastIndex = re.lastIndex;
    }
    if (lastIndex < raw.length) {
      parts.push(nl2br(raw.slice(lastIndex)));
    }
    return parts.join("");
  }

  function getAppBaseUrl() {
    try {
      var origin = global.location && global.location.origin ? global.location.origin : "";
      var pathname = global.location && global.location.pathname ? global.location.pathname : "/";
      if (!origin || origin === "null") {
        return "./";
      }
      var cleanPath = pathname.replace(/(?:index|widget)\.html$/i, "");
      if (cleanPath.charAt(cleanPath.length - 1) !== "/") {
        cleanPath += "/";
      }
      return origin + cleanPath;
    } catch (_) {
      return "./";
    }
  }

  function getWidgetUrl() {
    var base = getAppBaseUrl();
    if (base === "./") return "./widget.html";
    return base + "widget.html";
  }

  function readStorage(key, fallback) {
    try {
      var v = global.localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function sanitizeSnapshot(input) {
    var src = input && typeof input === "object" ? input : {};
    var p = src.previewCard && typeof src.previewCard === "object" ? {
      deck: String(src.previewCard.deck || "Kart Üssü").slice(0, 80),
      title: String(src.previewCard.title || "").slice(0, 100),
      front: String(src.previewCard.front || "").slice(0, 180),
      back: String(src.previewCard.back || "").slice(0, 220),
      rtl: Boolean(src.previewCard.rtl)
    } : null;

    return {
      dueCount: Math.max(0, Number(src.dueCount) || 0),
      todayReviewed: Math.max(0, Number(src.todayReviewed) || 0),
      streak: Math.max(0, Number(src.streak) || 0),
      matureCount: Math.max(0, Number(src.matureCount) || 0),
      totalCards: Math.max(0, Number(src.totalCards) || 0),
      topDeck: String(src.topDeck || "Kart Üssü").slice(0, 80),
      previewCard: p,
      palette: src.palette === "ikon" ? "ikon" : "editorial",
      theme: src.theme === "dark" ? "dark" : "light",
      updatedAt: new Date().toISOString()
    };
  }

  function loadSnapshot() {
    try {
      var raw = global.localStorage.getItem(SNAPSHOT_KEY);
      if (raw) {
        return sanitizeSnapshot(JSON.parse(raw));
      }
    } catch (_) {}
    return sanitizeSnapshot({
      dueCount: 0,
      todayReviewed: 0,
      streak: 0,
      matureCount: 0,
      totalCards: 0,
      topDeck: "Kart Üssü",
      previewCard: null,
      palette: readStorage(PALETTE_KEY, "editorial"),
      theme: readStorage(THEME_KEY, "light")
    });
  }

  function publishSnapshot(snapshot) {
    var payload = sanitizeSnapshot(snapshot);
    try {
      global.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(payload));
    } catch (_) {}

    // Native bridge for future Capacitor iOS WidgetKit / Android Jetpack Glance
    try {
      var cap = global.Capacitor;
      var plugin = cap && cap.Plugins && cap.Plugins.KartWidget;
      if (plugin && typeof plugin.updateSnapshot === "function") {
        var maybePromise = plugin.updateSnapshot(payload);
        if (maybePromise && typeof maybePromise.catch === "function") {
          maybePromise.catch(function () {});
        }
      }
    } catch (_) {}

    var modal = document.getElementById(MODAL_ID);
    if (modal && !modal.classList.contains("hidden")) {
      renderModalBody();
    }
    return payload;
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("copy_failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function buildScriptableCode(appUrl, focusDeck) {
    var safeUrl = JSON.stringify(appUrl || getAppBaseUrl());
    var safeDeck = JSON.stringify(focusDeck && focusDeck !== "Kart Üssü" ? focusDeck : "Tümü");
    return [
      "// Kart Üssü — Editoryal Kâğıt iPadOS / iOS Scriptable Widget ($0)",
      "// Ücretsiz Scriptable uygulamasına yapıştırıp Ana Ekran'a ekleyebilirsin.",
      "",
      "const CONFIG = {",
      "  appUrl: " + safeUrl + ",",
      "  focusDeck: (typeof args !== \"undefined\" && args.widgetParameter) ? args.widgetParameter : " + safeDeck + ",",
      "  dailyGoal: 20,",
      "  title: \"Kart Üssü\",",
      "  subtitle: \"FSRS-5 Günlük Tekrar\"",
      "};",
      "",
      "// Editoryal Kâğıt Renk Paleti",
      "const PAPER_BG = new Color(\"#EFE8DB\");",
      "const CARD_BG = new Color(\"#FBF8F1\");",
      "const CARD_BORDER = new Color(\"#DDD3C1\");",
      "const INK = new Color(\"#191715\");",
      "const MUTED = new Color(\"#665E53\");",
      "const TERRACOTTA = new Color(\"#C84423\");",
      "const EMERALD = new Color(\"#1B5749\");",
      "const EMERALD_SOFT = new Color(\"#E4EFEA\");",
      "",
      "function getStudyNudge() {",
      "  const hour = new Date().getHours();",
      "  if (hour < 12) return \"Sabah zihniyle ilk tekrar turu\";",
      "  if (hour < 18) return \"Günün ara tekrarını tamamla\";",
      "  return \"Akşam kapanış tekrarını yap\";",
      "}",
      "",
      "function createWidget() {",
      "  const family = config.widgetFamily || \"medium\";",
      "  const w = new ListWidget();",
      "  w.backgroundColor = PAPER_BG;",
      "  w.url = CONFIG.appUrl;",
      "  w.setPadding(12, 12, 12, 12);",
      "",
      "  if (family === \"small\") {",
      "    const card = w.addStack();",
      "    card.layoutVertically();",
      "    card.backgroundColor = CARD_BG;",
      "    card.cornerRadius = 16;",
      "    card.borderColor = CARD_BORDER;",
      "    card.borderWidth = 1;",
      "    card.setPadding(12, 12, 12, 12);",
      "    card.url = CONFIG.appUrl;",
      "",
      "    const badge = card.addText(\"✦ KART ÜSSÜ\");",
      "    badge.font = Font.boldSystemFont(10);",
      "    badge.textColor = TERRACOTTA;",
      "",
      "    card.addSpacer(6);",
      "",
      "    const deckTxt = card.addText(CONFIG.focusDeck);",
      "    deckTxt.font = Font.boldSystemFont(15);",
      "    deckTxt.textColor = INK;",
      "    deckTxt.lineLimit = 2;",
      "",
      "    card.addSpacer(4);",
      "",
      "    const subTxt = card.addText(\"Hedef: \" + CONFIG.dailyGoal + \" kart\");",
      "    subTxt.font = Font.mediumSystemFont(11);",
      "    subTxt.textColor = MUTED;",
      "",
      "    card.addSpacer();",
      "",
      "    const ctaWrap = card.addStack();",
      "    ctaWrap.backgroundColor = TERRACOTTA;",
      "    ctaWrap.cornerRadius = 9;",
      "    ctaWrap.setPadding(5, 9, 5, 9);",
      "    const cta = ctaWrap.addText(\"Çalış ↗\");",
      "    cta.font = Font.boldSystemFont(11);",
      "    cta.textColor = Color.white();",
      "    return w;",
      "  }",
      "",
      "  // Medium / Large Widget",
      "  const topRow = w.addStack();",
      "  topRow.layoutHorizontally();",
      "  topRow.centerAlignContent();",
      "",
      "  const brand = topRow.addText(\"✦ \" + CONFIG.title);",
      "  brand.font = Font.boldSystemFont(13);",
      "  brand.textColor = INK;",
      "",
      "  topRow.addSpacer();",
      "",
      "  const goalPill = topRow.addStack();",
      "  goalPill.backgroundColor = EMERALD_SOFT;",
      "  goalPill.cornerRadius = 99;",
      "  goalPill.setPadding(3, 8, 3, 8);",
      "  const goalTxt = goalPill.addText(\"Hedef \" + CONFIG.dailyGoal + \" kart\");",
      "  goalTxt.font = Font.semiboldSystemFont(10);",
      "  goalTxt.textColor = EMERALD;",
      "",
      "  w.addSpacer(8);",
      "",
      "  const inner = w.addStack();",
      "  inner.layoutVertically();",
      "  inner.backgroundColor = CARD_BG;",
      "  inner.cornerRadius = 16;",
      "  inner.borderColor = CARD_BORDER;",
      "  inner.borderWidth = 1;",
      "  inner.setPadding(12, 14, 12, 14);",
      "  inner.url = CONFIG.appUrl;",
      "",
      "  const deckLabel = inner.addText(\"ODAK: \" + CONFIG.focusDeck.toUpperCase());",
      "  deckLabel.font = Font.boldSystemFont(10);",
      "  deckLabel.textColor = TERRACOTTA;",
      "",
      "  inner.addSpacer(4);",
      "",
      "  const nudge = inner.addText(getStudyNudge());",
      "  nudge.font = Font.boldSystemFont(15);",
      "  nudge.textColor = INK;",
      "  nudge.lineLimit = 2;",
      "",
      "  inner.addSpacer(4);",
      "",
      "  const hint = inner.addText(CONFIG.subtitle + \" · Şifreli Kasa\");",
      "  hint.font = Font.regularSystemFont(11);",
      "  hint.textColor = MUTED;",
      "",
      "  inner.addSpacer();",
      "",
      "  const foot = inner.addStack();",
      "  foot.layoutHorizontally();",
      "  foot.centerAlignContent();",
      "",
      "  const df = new DateFormatter();",
      "  df.locale = \"tr\";",
      "  df.dateFormat = \"d MMM EEE\";",
      "  const dateTxt = foot.addText(df.string(new Date()));",
      "  dateTxt.font = Font.mediumSystemFont(11);",
      "  dateTxt.textColor = MUTED;",
      "",
      "  foot.addSpacer();",
      "",
      "  const btn = foot.addStack();",
      "  btn.backgroundColor = TERRACOTTA;",
      "  btn.cornerRadius = 10;",
      "  btn.setPadding(5, 10, 5, 10);",
      "  const btnTxt = btn.addText(\"Çalışmaya Başla ↗\");",
      "  btnTxt.font = Font.boldSystemFont(11);",
      "  btnTxt.textColor = Color.white();",
      "",
      "  return w;",
      "}",
      "",
      "(async function () {",
      "  const widget = createWidget();",
      "  if (typeof config !== \"undefined\" && config.runsInWidget) {",
      "    Script.setWidget(widget);",
      "  } else {",
      "    await widget.presentMedium();",
      "  }",
      "  Script.complete();",
      "})();"
    ].join("\n");
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      ".kw-section{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:10px;}",
      ".kw-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}",
      ".kw-section-title{margin:0;font-size:14px;font-weight:700;color:var(--fg);display:flex;align-items:center;gap:6px;}",
      ".kw-desc{margin:0;font-size:12.5px;line-height:1.55;color:var(--fg-soft);}",
      ".kw-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;font-size:12.5px;line-height:1.5;color:var(--fg-soft);}",
      ".kw-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}",
      ".kw-actions a{text-decoration:none;display:inline-flex;align-items:center;gap:6px;}",
      ".kw-status{font-size:12px;font-weight:700;color:var(--emerald);min-height:16px;}",
      ".kw-preview-wrap{background:var(--bg);border:1px solid var(--border);border-radius:18px;padding:12px;display:flex;justify-content:center;}",
      ".kw-mini-widget{width:100%;max-width:360px;background:var(--card);border:1px solid var(--border);border-radius:18px;padding:13px 14px;box-shadow:var(--shadow-sm);display:flex;flex-direction:column;gap:10px;}",
      ".kw-mini-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}",
      ".kw-mini-brand{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:var(--fg);}",
      ".kw-mini-pills{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;}",
      ".kw-pill{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;background:var(--surface);border:1px solid var(--border);color:var(--fg-soft);}",
      ".kw-pill.accent{background:var(--accent-soft);border-color:transparent;color:var(--accent);}",
      ".kw-pill.emerald{background:var(--emerald-soft);border-color:transparent;color:var(--emerald);}",
      ".kw-flip-card{width:100%;text-align:left;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:11px 12px;cursor:pointer;font-family:inherit;color:var(--fg);display:flex;flex-direction:column;gap:6px;transition:transform 0.12s ease,border-color 0.15s ease;}",
      ".kw-flip-card:hover{border-color:var(--accent);}",
      ".kw-flip-card:active{transform:scale(0.985);}",
      ".kw-flip-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:700;color:var(--muted);}",
      ".kw-flip-side{color:var(--accent);text-transform:uppercase;letter-spacing:0.04em;font-size:10px;}",
      ".kw-flip-body{font-size:13.5px;line-height:1.5;color:var(--fg);word-break:break-word;}",
      ".kw-flip-body.rtl{font-family:\"Amiri Quran\",Georgia,serif;font-size:1.35rem;line-height:1.95;direction:rtl;text-align:right;}",
      ".kw-cloze-blank{display:inline-block;padding:1px 7px;border-radius:6px;background:var(--accent-soft);color:var(--accent);font-weight:700;}",
      ".kw-cloze-ans{display:inline-block;padding:1px 7px;border-radius:6px;background:var(--emerald-soft);color:var(--emerald);font-weight:700;}",
      ".kw-mini-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--muted);}",
      ".kw-url-box{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;padding:6px 9px;border-radius:9px;background:var(--card);border:1px solid var(--border);color:var(--fg-soft);word-break:break-all;}",
      ".kw-native-note{font-size:11.5px;color:var(--muted);line-height:1.5;padding-top:4px;border-top:1px dashed var(--border);}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function ensureModal() {
    injectStyles();
    var existing = document.getElementById(MODAL_ID);
    if (existing) return existing;

    var backdrop = document.createElement("div");
    backdrop.id = MODAL_ID;
    backdrop.className = "modal-backdrop hidden";
    backdrop.innerHTML =
      '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="kw-modal-title">' +
        '<div class="modal-head">' +
          "<div>" +
            '<h2 id="kw-modal-title" class="section-title serif">📱 Ana Ekran Widget\'ı (iPad &amp; Samsung)</h2>' +
            '<p class="section-sub">Sıfır maliyetli ($0) hızlı bakış kartı ve ana ekran kısayolları</p>' +
          "</div>" +
          '<button type="button" id="kw-modal-close" class="icon-btn" aria-label="Kapat">✕</button>' +
        "</div>" +
        '<div id="kw-modal-body" class="stack"></div>' +
      "</div>";

    document.body.appendChild(backdrop);

    var closeBtn = document.getElementById("kw-modal-close");
    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !backdrop.classList.contains("hidden")) {
        closeModal();
      }
    });

    return backdrop;
  }

  function renderPreviewHtml(snap) {
    var hasCard = Boolean(snap.previewCard && (snap.previewCard.front || snap.previewCard.back));
    var cardHtml = "";

    if (hasCard) {
      var p = snap.previewCard;
      var showingBack = modalFlipped;
      var rawBody = showingBack ? (p.back || p.front) : p.front;
      var isCloze = /\{\{c\d+::/.test(p.front || "");
      var formattedBody = isCloze
        ? formatClozeText(showingBack && !p.back ? p.front : (showingBack ? p.back : p.front), showingBack)
        : nl2br(rawBody);
      if (showingBack && isCloze && p.back && p.front) {
        formattedBody = formatClozeText(p.front, true) +
          '<div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border);font-size:12px;color:var(--fg-soft);">' +
          nl2br(p.back) +
          "</div>";
      }
      var deckLabel = escHtml(p.deck || snap.topDeck) + (p.title ? " · " + escHtml(p.title) : "");
      cardHtml =
        '<button type="button" id="kw-preview-flip" class="kw-flip-card" aria-pressed="' + String(showingBack) + '">' +
          '<div class="kw-flip-meta">' +
            "<span>" + deckLabel + "</span>" +
            '<span class="kw-flip-side">' + (showingBack ? "CEVAP · DOKUN DÖN ↺" : "ÖN YÜZ · DOKUN ÇEVİR ↻") + "</span>" +
          "</div>" +
          '<div class="kw-flip-body' + (p.rtl ? " rtl" : "") + '">' + formattedBody + "</div>" +
        "</button>";
    } else {
      cardHtml =
        '<div class="kw-flip-card" style="cursor:default;">' +
          '<div class="kw-flip-meta">' +
            "<span>" + escHtml(snap.topDeck) + "</span>" +
            '<span class="kw-flip-side">ÖZET</span>' +
          "</div>" +
          '<div class="kw-flip-body" style="color:var(--muted);">' +
            (snap.totalCards > 0 && snap.dueCount === 0
              ? "✦ Bugünkü tüm FSRS tekrarların tamamlandı!"
              : "Bir deste açıp kart çalıştığında sıradaki kartın önizlemesi burada görünür.") +
          "</div>" +
        "</div>";
    }

    return (
      '<div class="kw-preview-wrap">' +
        '<div class="kw-mini-widget">' +
          '<div class="kw-mini-top">' +
            '<span class="kw-mini-brand serif">✦ Kart Üssü</span>' +
            '<div class="kw-mini-pills">' +
              '<span class="kw-pill num">🔥 ' + snap.streak + "</span>" +
              '<span class="kw-pill num ' + (snap.dueCount > 0 ? "accent" : "emerald") + '">✦ ' + snap.dueCount + " bekleyen</span>" +
            "</div>" +
          "</div>" +
          cardHtml +
          '<div class="kw-mini-foot num">' +
            "<span>Bugün: " + snap.todayReviewed + " · Olgun: " + snap.matureCount + "/" + snap.totalCards + "</span>" +
            '<span style="font-weight:700;color:var(--accent);">Önizleme</span>' +
          "</div>" +
        "</div>" +
      "</div>"
    );
  }

  function renderModalBody() {
    var body = document.getElementById("kw-modal-body");
    if (!body) return;

    var snap = loadSnapshot();
    var appUrl = getAppBaseUrl();
    var widgetUrl = getWidgetUrl();

    body.innerHTML =
      // 1. Live Interactive Mini-Widget Preview
      '<section class="kw-section">' +
        '<div class="kw-section-head">' +
          '<h3 class="kw-section-title">1. Canlı Mini-Widget Önizlemesi</h3>' +
          '<span class="tag ' + (snap.palette === "ikon" ? "accent" : "gold") + '">' +
            (snap.palette === "ikon" ? "✦ İkon" : "📜 Editoryal Kâğıt") + " · " + (snap.theme === "dark" ? "Koyu" : "Açık") +
          "</span>" +
        "</div>" +
        renderPreviewHtml(snap) +
      "</section>" +

      // 2. Instant Compact Widget View (./widget.html)
      '<section class="kw-section">' +
        '<div class="kw-section-head">' +
          '<h3 class="kw-section-title">2. Anında Kullanım — Kompakt Widget Ekranı</h3>' +
          '<span class="tag emerald">Canlı · Aynı Köken</span>' +
        "</div>" +
        '<p class="kw-desc">iPad <strong>Slide Over / Split View</strong> veya Samsung <strong>Açılır Pencere / Web Widget</strong> içinde açabileceğin ultra hafif mini kart görünümüdür. Seçtiğin tema ve sıradaki kartın otomatik senkronlanır.</p>' +
        '<div class="kw-url-box">' + escHtml(widgetUrl) + "</div>" +
        '<div class="kw-actions">' +
          '<a class="btn-primary" href="./widget.html" target="_blank" rel="noopener">✦ Kompakt Widget\'ı Aç ↗</a>' +
          '<button type="button" id="kw-copy-url-btn" class="btn-secondary">🔗 Widget Linkini Kopyala</button>' +
        "</div>" +
        '<div id="kw-url-status" class="kw-status"></div>' +
      "</section>" +

      // 3. M4 iPad Home Screen Widget ($0 Scriptable)
      '<section class="kw-section">' +
        '<div class="kw-section-head">' +
          '<h3 class="kw-section-title">3. M4 iPad Ana Ekran Widget\'ı</h3>' +
          '<span class="tag accent">$0 · Ücretsiz Scriptable</span>' +
        "</div>" +
        '<ol class="kw-steps">' +
          "<li>App Store'dan ücretsiz <strong>Scriptable</strong> uygulamasını indir.</li>" +
          "<li>Aşağıdaki düğmeye dokunup <strong>Editoryal Kâğıt</strong> widget kodunu kopyala; Scriptable içinde <code>+</code> ile yeni betik oluşturup yapıştır.</li>" +
          "<li>iPad Ana Ekranı'na <strong>Scriptable (Küçük veya Orta)</strong> widget'ı ekle ve bu betiği seç. Dokunduğunda doğrudan Kart Üssü açılır.</li>" +
        "</ol>" +
        '<div class="kw-actions">' +
          '<button type="button" id="kw-copy-scriptable-btn" class="btn-primary">📋 iPad Scriptable Kodunu Kopyala</button>' +
        "</div>" +
        '<div id="kw-scriptable-status" class="kw-status"></div>' +
      "</section>" +

      // 4. Samsung Android Home Screen Widget ($0)
      '<section class="kw-section">' +
        '<div class="kw-section-head">' +
          '<h3 class="kw-section-title">4. Samsung Android Ana Ekran Widget\'ı</h3>' +
          '<span class="tag">$0 · Web Widget / Hermit</span>' +
        "</div>" +
        '<p class="kw-desc">Ücretsiz <strong>Web Widget</strong> veya <strong>Hermit</strong> uygulamalarından birine yukarıdaki <code>widget.html</code> bağlantısını ekleyerek Samsung ana ekranında interaktif mini kart widget\'ı oluşturabilirsin. Ayrıca <strong>Samsung Internet</strong> üzerinden ana ekrana kısayol ekleyebilirsin.</p>' +
        '<div class="kw-native-note">Mağaza sürümü hazır: <code>Capacitor.Plugins.KartWidget</code> köprüsü şimdiden bağlıdır; ileride yerel iOS <strong>WidgetKit</strong> ve Android <strong>Jetpack Glance</strong> paketlemesine geçerken JS tarafında yeniden yazım gerekmez.</div>' +
      "</section>";

    var flipBtn = document.getElementById("kw-preview-flip");
    if (flipBtn) {
      flipBtn.onclick = function () {
        modalFlipped = !modalFlipped;
        renderModalBody();
      };
    }

    var copyUrlBtn = document.getElementById("kw-copy-url-btn");
    if (copyUrlBtn) {
      copyUrlBtn.onclick = function () {
        var st = document.getElementById("kw-url-status");
        copyText(widgetUrl).then(function () {
          if (st) st.textContent = "✓ Widget bağlantısı panoya kopyalandı.";
        }).catch(function () {
          if (st) st.textContent = "Bağlantıyı yukarıdaki kutudan seçip kopyalayabilirsin.";
        });
      };
    }

    var copyScriptBtn = document.getElementById("kw-copy-scriptable-btn");
    if (copyScriptBtn) {
      copyScriptBtn.onclick = function () {
        var st = document.getElementById("kw-scriptable-status");
        var code = buildScriptableCode(appUrl, snap.topDeck);
        copyText(code).then(function () {
          if (st) st.textContent = "✓ Editoryal Kâğıt Scriptable kodu kopyalandı! (Canlı URL gömülü)";
        }).catch(function () {
          if (st) st.textContent = "Kopyalama izni alınamadı; tarayıcı panosu engellendi.";
        });
      };
    }
  }

  function openModal() {
    modalFlipped = false;
    var modal = ensureModal();
    renderModalBody();
    modal.classList.remove("hidden");
  }

  function closeModal() {
    var modal = document.getElementById(MODAL_ID);
    if (modal) modal.classList.add("hidden");
  }

  global.KartWidgetBridge = {
    publishSnapshot: publishSnapshot,
    openModal: openModal,
    closeModal: closeModal,
    getSnapshot: loadSnapshot
  };
})(window);
