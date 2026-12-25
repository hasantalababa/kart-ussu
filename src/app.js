(function (global) {
  "use strict";

  /* =========================================================================
   * StorageAdapter — Store-ready abstraction (localStorage now; Capacitor / SQLite later)
   * ========================================================================= */
  var StorageAdapter = {
    get: function (key, fallback) {
      try {
        var raw = localStorage.getItem(key);
        return raw === null ? fallback : raw;
      } catch (_) { return fallback; }
    },
    set: function (key, val) {
      try { localStorage.setItem(key, String(val)); } catch (_) {}
    },
    remove: function (key) {
      try { localStorage.removeItem(key); } catch (_) {}
    },
    getJson: function (key, fallback) {
      try {
        var raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) { return fallback; }
    },
    setJson: function (key, obj) {
      try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {}
    }
  };

  var KEYS = {
    OWNER_PASS: "ku_owner_pass_v1",
    GH_TOKEN: "ku_gh_token_v1",
    MODE: "ku_mode_v1",
    PALETTE: "ku_palette_v1",
    THEME: "ku_theme_v1",
    FONTSIZE: "ku_fontsize_v1",
    RATE_MODE: "ku_ratemode_v1",
    NEW_CAP: "ku_newcap_v1",
    DAILY_GOAL: "ku_dailygoal_v1",
    SB_COLLAPSED: "ku_sb_collapsed_v1",
    FSRS: "ku_fsrs_v1",
    LOG: "ku_log_v1",
    USER_CARDS: "ku_user_cards_v1",
    DELETED: "ku_deleted_v1",
    GUEST_CARDS: "ku_guest_cards_v1",
    GUEST_FSRS: "ku_guest_fsrs_v1",
    GUEST_LOG: "ku_guest_log_v1",
    PENDING_SYNC: "ku_pending_sync_v1"
  };

  var GUEST_STARTER_CARDS = [
    {
      id: "DEMO-01",
      deck: "Örnek · Bilim & Biyoloji",
      subdeck: "Hücre & Metabolizma",
      type: "cloze",
      rtl: false,
      title: "Boşluk Doldurma (Cloze) Örneği",
      front: "Ökaryot hücrelerde oksijenli solunumun Krebs döngüsü {{c1::mitokondri matriksinde}} gerçekleşir.\nFormül: C_6H_{12}O_6 + 6O_2 → 6CO_2 + 6H_2O",
      back: "**Glikoliz** sitoplazmada, **Krebs döngüsü** mitokondri matriksinde, **ETS** ise kristada gerçekleşir.",
      trap: "Prokaryotlarda mitokondri yoktur; ETS hücre zarı kıvrımlarında yürür.",
      hint: "Matriks = Krebs · Krista = ETS",
      tags: ["ornek", "cloze"],
      source: "Kart Üssü Misafir Başlangıç",
      created_at: "2026-12-25"
    },
    {
      id: "DEMO-02",
      deck: "Örnek · Dil Öğrenme",
      subdeck: "İngilizce",
      type: "reversed",
      rtl: false,
      title: "mitigate ↔ exacerbate",
      front: "**mitigate**\n\nÖrnek: Early intervention can *mitigate* long-term risks.",
      back: "Hafifletmek, azaltmak.\n- Zıt anlamı: **exacerbate** (kötüleştirmek)\n- Eş anlamı: *alleviate, ease*",
      trap: "Çift yönlü kart: Bir sonraki tekrarda Türkçe anlamdan İngilizce kelimeyi de sorabilir.",
      hint: "alleviate / lessen",
      tags: ["ornek", "ingilizce"],
      source: "Kart Üssü Misafir Başlangıç",
      created_at: "2026-12-25"
    }
  ];

  var state = {
    mode: "vault",
    bundleMeta: null,
    baseCards: [],
    userCards: [],
    deletedIds: [],
    fsrsStates: {},
    reviewLog: [],
    activeView: "study",      // "study" | "decks" | "stats"
    activeDeck: "ALL",
    activeSubdeck: "ALL",
    activeTag: "ALL",
    sbSearch: "",
    deckSearch: "",
    expandedDecks: {},
    sbExpanded: {},
    cramMode: null,
    queue: [],
    queueIdx: 0,
    cappedNewRemaining: 0,
    extraNewToday: 0,
    revealed: false,
    hintOpen: false,
    cardShownAt: 0,
    scratchpadOpen: false,
    typeinResult: null,
    occlusionRevealed: {},
    undoStack: [],
    sessionStats: { reviewed: 0, passed: 0, totalMs: 0 },
    editingImage: "",
    editingOcclusions: [],
    syncTimer: null,
    swWaiting: null
  };

  function $(id) { return document.getElementById(id); }

  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function applyInlineRich(escaped) {
    return escaped
      .replace(/`([^`\n]+)`/g, '<code class="rt-code">$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
      .replace(/([A-Za-z0-9)\]])_\{([^}\n]+)\}/g, "$1<sub>$2</sub>")
      .replace(/([A-Za-z0-9)\]])\^\{([^}\n]+)\}/g, "$1<sup>$2</sup>")
      .replace(/([A-Za-z)\]])_(\d{1,3})/g, "$1<sub>$2</sub>")
      .replace(/([A-Za-z0-9)\]])\^([+-]?\d{1,3}[+-]?)/g, "$1<sup>$2</sup>");
  }

  function renderRichText(str) {
    var raw = String(str == null ? "" : str);
    if (!raw) return "";
    var lines = raw.split(/\r?\n/);
    var out = [];
    var inList = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var listMatch = /^\s*[-•]\s+(.+)$/.exec(line);
      if (listMatch) {
        if (!inList) { out.push('<ul class="rt-list">'); inList = true; }
        out.push("<li>" + applyInlineRich(escHtml(listMatch[1])) + "</li>");
      } else {
        if (inList) { out.push("</ul>"); inList = false; }
        if (i > 0 && out.length && out[out.length - 1] !== "</ul>") out.push("<br>");
        out.push(applyInlineRich(escHtml(line)));
      }
    }
    if (inList) out.push("</ul>");
    return out.join("");
  }

  function renderClozeRich(str, revealed) {
    var html = FSRS.renderCloze(str, revealed, escHtml);
    return html.split(/(<span class="cloze-[^"]+">[\s\S]*?<\/span>)/g).map(function (part) {
      if (part.indexOf('<span class="cloze-') === 0) return part;
      return applyInlineRich(part).replace(/\r?\n/g, "<br>");
    }).join("");
  }

  function safeSvg(rawSvg) {
    if (!rawSvg || typeof rawSvg !== "string") return "";
    var s = rawSvg.trim();
    if (!/^<svg[\s>]/i.test(s) || !/<\/svg>$/i.test(s)) return "";
    if (/<script|on\w+\s*=|javascript:/i.test(s)) return "";
    return s;
  }

  function haptic(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (_) {}
  }

  function todayStr() {
    return global.FSRS ? global.FSRS.todayYmd(Date.now()) : new Date().toISOString().slice(0, 10);
  }

  function isMobileLayout() {
    return window.innerWidth < 960;
  }

  function toast(msg) {
    var el = $("ku-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ku-toast";
      el.style.cssText = "position:fixed;left:50%;bottom:88px;transform:translateX(-50%);background:var(--nav-bg);color:#fff;padding:9px 16px;border-radius:999px;font-size:12.5px;font-weight:600;z-index:200;box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity 0.2s ease;max-width:90vw;text-align:center;";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.opacity = "0"; }, 2400);
  }

  /* =========================================================================
   * Web Crypto (AES-256-GCM + PBKDF2-SHA256 + gzip v2)
   * ========================================================================= */
  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function gunzipBytes(u8) {
    if (typeof DecompressionStream === "function") {
      var ds = new DecompressionStream("gzip");
      var w = ds.writable.getWriter();
      w.write(u8);
      w.close();
      var buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error("Tarayıcı gzip çözmeyi desteklemiyor.");
  }

  async function gzipBytes(u8) {
    if (typeof CompressionStream === "function") {
      var cs = new CompressionStream("gzip");
      var w = cs.writable.getWriter();
      w.write(u8);
      w.close();
      var buf = await new Response(cs.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    return null;
  }

  async function decryptBundle(bundle, passphrase) {
    var enc = new TextEncoder();
    var salt = b64ToBytes(bundle.salt);
    var iv = b64ToBytes(bundle.iv);
    var ct = b64ToBytes(bundle.ciphertext);
    var keyMat = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: bundle.iterations || 250000, hash: "SHA-256" },
      keyMat, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
    );
    var plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, ct);
    var u8 = new Uint8Array(plainBuf);
    if (bundle.gz) u8 = await gunzipBytes(u8);
    return JSON.parse(new TextDecoder().decode(u8));
  }

  async function encryptBundle(payloadObj, passphrase) {
    var enc = new TextEncoder();
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var iterations = 250000;
    var keyMat = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: iterations, hash: "SHA-256" },
      keyMat, { name: "AES-GCM", length: 256 }, false, ["encrypt"]
    );
    var plainBytes = enc.encode(JSON.stringify(payloadObj));
    var gz = await gzipBytes(plainBytes);
    var toEnc = gz || plainBytes;
    var ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, toEnc);
    return {
      v: 2,
      gz: Boolean(gz),
      role_hint: "owner",
      build_id: payloadObj.build_id || "",
      alg: "AES-256-GCM",
      kdf: "PBKDF2-SHA256",
      iterations: iterations,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(new Uint8Array(ctBuf))
    };
  }

  /* =========================================================================
   * Theme, Palette, Font Size, Rate Mode & Daily New Cap
   * ========================================================================= */
  function getRateMode() {
    var m = StorageAdapter.get(KEYS.RATE_MODE, "4");
    return m === "2" ? "2" : "4";
  }

  function getNewCap() {
    var n = Number(StorageAdapter.get(KEYS.NEW_CAP, "40"));
    return [0, 20, 40].indexOf(n) !== -1 ? n : 40;
  }

  function getDailyGoal() {
    var g = Number(StorageAdapter.get(KEYS.DAILY_GOAL, "30"));
    return Number.isFinite(g) && g >= 10 ? g : 30;
  }

  function applyAppearance() {
    var palette = StorageAdapter.get(KEYS.PALETTE, "editorial");
    if (palette !== "editorial" && palette !== "ikon") palette = "editorial";
    var theme = StorageAdapter.get(KEYS.THEME, "light");
    if (theme !== "light" && theme !== "dark") theme = "light";
    var fontSize = StorageAdapter.get(KEYS.FONTSIZE, "large");
    if (["normal", "large", "xlarge"].indexOf(fontSize) === -1) fontSize = "large";
    var rateMode = getRateMode();
    var newCap = String(getNewCap());

    document.documentElement.dataset.palette = palette;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.fontsize = fontSize;

    var meta = $("meta-theme-color");
    if (meta) {
      if (palette === "editorial") meta.content = theme === "dark" ? "#171412" : "#EFE8DB";
      else meta.content = theme === "dark" ? "#0F131A" : "#F4F7FC";
    }

    document.querySelectorAll("[data-set-palette]").forEach(function (b) {
      b.dataset.active = String(b.dataset.setPalette === palette);
    });
    document.querySelectorAll("[data-set-theme]").forEach(function (b) {
      b.dataset.active = String(b.dataset.setTheme === theme);
    });
    document.querySelectorAll("[data-set-font]").forEach(function (b) {
      b.dataset.active = String(b.dataset.setFont === fontSize);
    });
    document.querySelectorAll("[data-set-ratemode]").forEach(function (b) {
      b.dataset.active = String(b.dataset.setRatemode === rateMode);
    });
    document.querySelectorAll("[data-set-newcap]").forEach(function (b) {
      b.dataset.active = String(b.dataset.setNewcap === newCap);
    });
  }

  /* =========================================================================
   * Sidebar Drawer / Collapse Control
   * ========================================================================= */
  function openDrawer() {
    var app = $("app");
    var bd = $("sidebar-backdrop");
    if (!app) return;
    if (isMobileLayout()) {
      app.classList.add("drawer-open");
      if (bd) bd.classList.remove("hidden");
    } else {
      app.classList.remove("sidebar-collapsed");
      StorageAdapter.set(KEYS.SB_COLLAPSED, "0");
    }
  }

  function closeDrawer() {
    var app = $("app");
    var bd = $("sidebar-backdrop");
    if (!app) return;
    if (isMobileLayout()) {
      app.classList.remove("drawer-open");
      if (bd) bd.classList.add("hidden");
    } else {
      app.classList.add("sidebar-collapsed");
      StorageAdapter.set(KEYS.SB_COLLAPSED, "1");
    }
  }

  function toggleSidebar() {
    var app = $("app");
    if (!app) return;
    haptic(6);
    if (isMobileLayout()) {
      if (app.classList.contains("drawer-open")) closeDrawer();
      else openDrawer();
    } else {
      if (app.classList.contains("sidebar-collapsed")) openDrawer();
      else closeDrawer();
    }
  }

  function closeDrawerOnMobile() {
    if (isMobileLayout()) closeDrawer();
  }

  /* =========================================================================
   * Card Collection, Persistence & Widget Snapshot
   * ========================================================================= */
  function getAllCards() {
    if (state.mode === "guest") return state.userCards.slice();
    var del = new Set(state.deletedIds || []);
    var map = new Map();
    for (var i = 0; i < state.baseCards.length; i++) {
      var c = state.baseCards[i];
      if (!del.has(c.id)) map.set(c.id, c);
    }
    for (var j = 0; j < state.userCards.length; j++) {
      var uc = state.userCards[j];
      if (!del.has(uc.id)) map.set(uc.id, uc);
    }
    return Array.from(map.values());
  }

  function getReviewUnits(cards) {
    var units = [];
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      units.push({ card: c, cardKey: c.id, reverseSide: false });
      if (c.type === "reversed" && c.back && c.front) {
        units.push({ card: c, cardKey: c.id + "::rev", reverseSide: true });
      }
    }
    return units;
  }

  function saveLocalProgress() {
    if (state.mode === "guest") {
      StorageAdapter.setJson(KEYS.GUEST_CARDS, state.userCards);
      StorageAdapter.setJson(KEYS.GUEST_FSRS, state.fsrsStates);
      StorageAdapter.setJson(KEYS.GUEST_LOG, state.reviewLog);
    } else {
      StorageAdapter.setJson(KEYS.FSRS, state.fsrsStates);
      StorageAdapter.setJson(KEYS.LOG, state.reviewLog);
      StorageAdapter.setJson(KEYS.USER_CARDS, state.userCards);
      StorageAdapter.setJson(KEYS.DELETED, state.deletedIds);
      scheduleCloudPush();
    }
    publishWidgetSnapshot();
  }

  function publishWidgetSnapshot() {
    if (!global.KartWidgetBridge || typeof global.KartWidgetBridge.publishSnapshot !== "function") return;
    var cards = getAllCards();
    var today = todayStr();
    var dueCount = getDueCount(cards);
    var todayReviewed = state.reviewLog.filter(function (r) { return r.date === today; }).length;
    var matureCount = cards.filter(function (c) { return FSRS.isMature(state.fsrsStates[c.id]); }).length;
    var nextUnit = state.queue && state.queue[state.queueIdx] ? state.queue[state.queueIdx] : null;
    var previewCard = nextUnit ? {
      deck: nextUnit.card.deck,
      title: nextUnit.card.title || nextUnit.card.subdeck || "",
      front: (nextUnit.card.front || "").slice(0, 180),
      back: (nextUnit.card.back || "").slice(0, 220),
      rtl: Boolean(nextUnit.card.rtl)
    } : null;

    global.KartWidgetBridge.publishSnapshot({
      dueCount: dueCount,
      todayReviewed: todayReviewed,
      streak: computeStreak(state.reviewLog),
      matureCount: matureCount,
      totalCards: cards.length,
      topDeck: state.activeDeck !== "ALL" ? state.activeDeck : (cards[0] ? cards[0].deck : "Kart Üssü"),
      previewCard: previewCard,
      palette: StorageAdapter.get(KEYS.PALETTE, "editorial"),
      theme: StorageAdapter.get(KEYS.THEME, "light")
    });
  }

  function mergeStates(remoteStates, localStates) {
    var merged = Object.assign({}, remoteStates || {});
    var keys = Object.keys(localStates || {});
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var l = localStates[k];
      var r = merged[k];
      var lTs = l ? Math.max(l.lastReview || 0, l.updatedAt || 0) : 0;
      var rTs = r ? Math.max(r.lastReview || 0, r.updatedAt || 0) : 0;
      if (!r || (l && lTs >= rTs)) merged[k] = l;
    }
    return merged;
  }

  function mergeLogs(remoteLog, localLog) {
    var seen = new Set();
    var all = [];
    var push = function (arr) {
      if (!Array.isArray(arr)) return;
      for (var i = 0; i < arr.length; i++) {
        var e = arr[i];
        var sig = (e.ts || 0) + "|" + (e.cardId || "") + "|" + (e.rating || 0);
        if (!seen.has(sig)) { seen.add(sig); all.push(e); }
      }
    };
    push(remoteLog);
    push(localLog);
    all.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    if (all.length > 5000) all = all.slice(all.length - 5000);
    return all;
  }

  function mergeDeletedIds(remoteDel, localDel) {
    var set = new Set();
    (Array.isArray(remoteDel) ? remoteDel : []).forEach(function (id) { set.add(id); });
    (Array.isArray(localDel) ? localDel : []).forEach(function (id) { set.add(id); });
    return Array.from(set);
  }

  function mergeUserCards(remoteCards, localCards, deletedIds) {
    var del = new Set(deletedIds || []);
    var map = new Map();
    var absorb = function (list) {
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (!c || !c.id || del.has(c.id)) continue;
        var prev = map.get(c.id);
        if (!prev || (c.updated_at_ts || 0) >= (prev.updated_at_ts || 0)) {
          map.set(c.id, c);
        }
      }
    };
    absorb(remoteCards);
    absorb(localCards);
    return Array.from(map.values());
  }

  function computeStreak(log) {
    if (!Array.isArray(log) || !log.length) return 0;
    var days = new Set();
    for (var i = 0; i < log.length; i++) {
      if (log[i].date) days.add(log[i].date);
    }
    var cur = new Date();
    cur.setHours(0, 0, 0, 0);
    var toYmd = function (d) {
      var m = d.getMonth() + 1;
      var day = d.getDate();
      return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
    };
    if (!days.has(toYmd(cur))) {
      cur.setDate(cur.getDate() - 1);
      if (!days.has(toYmd(cur))) return 0;
    }
    var streak = 0;
    while (days.has(toYmd(cur))) {
      streak++;
      cur.setDate(cur.getDate() - 1);
    }
    return streak;
  }

  function getDueCount(cards) {
    var now = Date.now();
    var units = getReviewUnits(cards);
    var n = 0;
    for (var i = 0; i < units.length; i++) {
      var st = state.fsrsStates[units[i].cardKey] || FSRS.createEmptyState(now);
      if (FSRS.isDue(st, now)) n++;
    }
    return n;
  }

  function getQueueBuckets() {
    var fresh = 0, learning = 0, review = 0;
    for (var i = state.queueIdx; i < state.queue.length; i++) {
      var st = state.fsrsStates[state.queue[i].cardKey];
      if (!st || st.state === 0) fresh++;
      else if (st.state === 1 || st.state === 3) learning++;
      else review++;
    }
    return { fresh: fresh, learning: learning, review: review };
  }

  function isCardFlagged(cardKey) {
    var baseKey = String(cardKey).replace(/::rev$/, "");
    var st = state.fsrsStates[baseKey];
    return Boolean(st && st.flagged);
  }

  function updateChrome() {
    var cards = getAllCards();
    var due = getDueCount(cards);
    var streak = computeStreak(state.reviewLog);
    var today = todayStr();
    var todayReviewed = state.reviewLog.filter(function (r) { return r.date === today; }).length;
    var goal = getDailyGoal();

    var sp = $("streak-pill");
    if (sp) sp.textContent = "🔥 " + streak;

    var undoBtn = $("btn-undo");
    if (undoBtn) {
      undoBtn.classList.toggle("hidden", state.activeView !== "study" || state.undoStack.length === 0);
    }

    var goalTxt = $("sb-goal-text");
    if (goalTxt) goalTxt.textContent = todayReviewed + " / " + goal + (todayReviewed >= goal ? " ✓" : "");
    var goalFill = $("sb-goal-fill");
    if (goalFill) goalFill.style.width = Math.min(100, Math.round((todayReviewed / goal) * 100)) + "%";

    var sbDue = $("sb-due-badge");
    if (sbDue) sbDue.textContent = String(due);
    var sbTot = $("sb-total-badge");
    if (sbTot) sbTot.textContent = String(cards.length);
    var sbReset = $("sb-reset-deck");
    if (sbReset) sbReset.classList.toggle("hidden", state.activeDeck === "ALL" && !state.cramMode);

    var crumb = $("stage-breadcrumb");
    var subcrumb = $("stage-subcrumb");
    var counter = $("stage-counter");
    var prog = $("top-progress-fill");
    var padBtn = $("btn-toggle-pad");
    var menuBtn = $("btn-card-menu");

    var isStudy = state.activeView === "study";
    if (counter) counter.classList.toggle("hidden", !isStudy);
    if (padBtn) {
      padBtn.classList.toggle("hidden", !isStudy);
      padBtn.dataset.active = String(state.scratchpadOpen);
    }
    if (menuBtn) menuBtn.classList.toggle("hidden", !isStudy);

    if (isStudy) {
      if (state.cramMode) {
        if (crumb) crumb.textContent = "⚡ " + state.cramMode.title;
        if (subcrumb) subcrumb.textContent = "Özel Tekrar Modu (FSRS düzenini bozmaz)";
      } else if (state.activeDeck !== "ALL") {
        if (crumb) crumb.textContent = state.activeDeck;
        if (subcrumb) subcrumb.textContent = state.activeSubdeck !== "ALL" ? state.activeSubdeck : "Konu / Deste FSRS Kuyruğu";
      } else {
        if (crumb) crumb.textContent = "Bugün Çalış";
        if (subcrumb) subcrumb.textContent = due + " bekleyen · " + cards.length + " toplam kart";
      }
      var curPos = state.queue.length ? Math.min(state.queueIdx + 1, state.queue.length) : 0;
      if (counter) {
        if (state.cramMode) {
          counter.textContent = curPos + " / " + state.queue.length;
        } else {
          var b = getQueueBuckets();
          counter.innerHTML =
            '<span class="q-dot-new" title="Yeni">' + b.fresh + '</span>' +
            '<span class="q-sep">·</span>' +
            '<span class="q-dot-lrn" title="Öğrenme">' + b.learning + '</span>' +
            '<span class="q-sep">·</span>' +
            '<span class="q-dot-rev" title="Tekrar">' + b.review + '</span>';
        }
      }
      if (prog) prog.style.width = (state.queue.length ? Math.round((state.queueIdx / state.queue.length) * 100) : 100) + "%";
    } else if (state.activeView === "decks") {
      if (crumb) crumb.textContent = "Tüm Desteler";
      if (subcrumb) subcrumb.textContent = cards.length + " kart · " + due + " bugün bekliyor";
      if (prog) prog.style.width = "0%";
    } else {
      if (crumb) crumb.textContent = "İstatistik & Yedek";
      if (subcrumb) subcrumb.textContent = "8 haftalık ısı, 14 günlük tahmin ve dışa aktarma";
      if (prog) prog.style.width = "0%";
    }
  }

  /* =========================================================================
   * Sidebar Deck Tree Renderer
   * ========================================================================= */
  function renderSidebarTree() {
    var tree = $("sb-decks-tree");
    if (!tree) return;
    var cards = getAllCards();
    var now = Date.now();
    var q = (state.sbSearch || "").trim().toLowerCase();

    var deckMap = {};
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var subName = c.subdeck || "Genel";
      if (q && (c.deck + " " + subName + " " + (c.title || "")).toLowerCase().indexOf(q) === -1) continue;
      if (!deckMap[c.deck]) deckMap[c.deck] = { name: c.deck, total: 0, due: 0, subs: {} };
      var dk = deckMap[c.deck];
      if (!dk.subs[subName]) dk.subs[subName] = { name: subName, total: 0, due: 0 };
      var sd = dk.subs[subName];
      var st = state.fsrsStates[c.id] || FSRS.createEmptyState(now);
      var isDue = FSRS.isDue(st, now);
      dk.total++; sd.total++;
      if (isDue) { dk.due++; sd.due++; }
    }

    var list = Object.values(deckMap).sort(function (a, b) {
      return (b.due - a.due) || a.name.localeCompare(b.name, "tr");
    });

    if (!list.length) {
      tree.innerHTML = '<div style="padding:10px 8px;font-size:12px;color:var(--muted);">Eşleşen deste yok.</div>';
      return;
    }

    tree.innerHTML = list.map(function (dk) {
      var exp = Boolean(state.sbExpanded[dk.name]) || Boolean(q);
      var isActiveDeck = state.activeView === "study" && !state.cramMode && state.activeDeck === dk.name && state.activeSubdeck === "ALL";
      var subs = Object.values(dk.subs).sort(function (a, b) { return b.due - a.due || a.name.localeCompare(b.name, "tr"); });
      var subHtml = exp ? subs.map(function (sd) {
        var isActSub = state.activeView === "study" && !state.cramMode && state.activeDeck === dk.name && state.activeSubdeck === sd.name;
        return '<div class="sb-sub-row" data-sb-deck="' + escHtml(dk.name) + '" data-sb-sub="' + escHtml(sd.name) + '" data-active="' + isActSub + '">' +
          '<span class="sb-deck-name">' + escHtml(sd.name) + '</span>' +
          '<span class="sb-deck-due num' + (sd.due ? ' has-due' : '') + '">' + (sd.due || sd.total) + '</span>' +
        '</div>';
      }).join("") : "";

      return '<div class="sb-deck-row" data-sb-deck="' + escHtml(dk.name) + '" data-active="' + isActiveDeck + '">' +
        '<button type="button" class="sb-deck-caret" data-caret-deck="' + escHtml(dk.name) + '" aria-label="Alt konuları aç">' + (exp ? "▾" : "▸") + '</button>' +
        '<span class="sb-deck-name">' + escHtml(dk.name) + '</span>' +
        '<span class="sb-deck-due num' + (dk.due ? ' has-due' : '') + '">' + (dk.due || "✓") + '</span>' +
      '</div>' + subHtml;
    }).join("");

    tree.querySelectorAll("[data-caret-deck]").forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var d = btn.dataset.caretDeck;
        state.sbExpanded[d] = !state.sbExpanded[d];
        renderSidebarTree();
      };
    });

    tree.querySelectorAll(".sb-deck-row").forEach(function (row) {
      row.onclick = function () {
        state.cramMode = null;
        state.activeDeck = row.dataset.sbDeck;
        state.activeSubdeck = "ALL";
        state.activeTag = "ALL";
        rebuildQueue();
        switchView("study");
        closeDrawerOnMobile();
      };
    });

    tree.querySelectorAll(".sb-sub-row").forEach(function (row) {
      row.onclick = function () {
        state.cramMode = null;
        state.activeDeck = row.dataset.sbDeck;
        state.activeSubdeck = row.dataset.sbSub;
        state.activeTag = "ALL";
        rebuildQueue();
        switchView("study");
        closeDrawerOnMobile();
      };
    });
  }

  /* =========================================================================
   * Queue Builder (Overdue-First + Daily New Card Cap)
   * ========================================================================= */
  function rebuildQueue() {
    var now = Date.now();
    var allCards = getAllCards();
    state.undoStack = [];
    state.cappedNewRemaining = 0;

    if (state.cramMode) {
      var idSet = new Set(state.cramMode.cardIds);
      var cramCards = allCards.filter(function (c) { return idSet.has(c.id); });
      state.queue = cramCards.map(function (c) {
        return { card: c, cardKey: c.id, reverseSide: false };
      });
      state.queueIdx = 0;
      state.revealed = false;
      state.hintOpen = false;
      state.typeinResult = null;
      state.occlusionRevealed = {};
      state.cardShownAt = now;
      return;
    }

    var filtered = allCards.filter(function (c) {
      if (state.activeDeck !== "ALL" && c.deck !== state.activeDeck) return false;
      if (state.activeSubdeck !== "ALL" && (c.subdeck || "Genel") !== state.activeSubdeck) return false;
      if (state.activeTag !== "ALL" && (!Array.isArray(c.tags) || c.tags.indexOf(state.activeTag) === -1)) return false;
      return true;
    });

    var units = getReviewUnits(filtered);
    var dueLearning = [];
    var dueReview = [];
    var dueNew = [];

    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      var st = state.fsrsStates[u.cardKey];
      if (!st) dueNew.push(u);
      else if (FSRS.isDue(st, now)) {
        if (st.state === 0) dueNew.push(u);
        else if (st.state === 1 || st.state === 3) dueLearning.push({ unit: u, due: st.due || 0 });
        else dueReview.push({ unit: u, due: st.due || 0 });
      }
    }

    dueLearning.sort(function (a, b) { return a.due - b.due; });
    dueReview.sort(function (a, b) { return a.due - b.due; });

    var cap = getNewCap();
    if (cap > 0) {
      var today = todayStr();
      var learnedNewToday = state.reviewLog.filter(function (r) { return r.date === today && r.wasNew; }).length;
      var allowedNew = Math.max(0, cap + state.extraNewToday - learnedNewToday);
      if (dueNew.length > allowedNew) {
        state.cappedNewRemaining = dueNew.length - allowedNew;
        dueNew = dueNew.slice(0, allowedNew);
      }
    }

    state.queue = dueLearning.map(function (x) { return x.unit; })
      .concat(dueReview.map(function (x) { return x.unit; }))
      .concat(dueNew);
    state.queueIdx = 0;
    state.revealed = false;
    state.hintOpen = false;
    state.typeinResult = null;
    state.occlusionRevealed = {};
    state.cardShownAt = now;
    publishWidgetSnapshot();
  }

  /* =========================================================================
   * Full-Height Focus Study Renderer + Bottom Thumb-Zone Dock + Swipe & Hints
   * ========================================================================= */
  function renderStudy() {
    var box = $("view-study");
    if (!box) return;
    updateChrome();
    renderSidebarTree();

    if (!state.queue.length || state.queueIdx >= state.queue.length) {
      var today = todayStr();
      var todayRev = state.reviewLog.filter(function (r) { return r.date === today; }).length;
      var goal = getDailyGoal();
      var acc = state.sessionStats.reviewed > 0 ? Math.round((state.sessionStats.passed / state.sessionStats.reviewed) * 100) : null;
      var avgSec = state.sessionStats.reviewed > 0 ? (state.sessionStats.totalMs / state.sessionStats.reviewed / 1000).toFixed(1) : null;

      box.innerHTML =
        '<div class="focus-card-wrap">' +
          '<div class="focus-card" style="align-items:center;justify-content:center;text-align:center;">' +
            '<div style="font-size:40px;margin-bottom:2px;">' + (todayRev >= goal ? '🏆' : '✦') + '</div>' +
            '<h2 class="focus-title serif">' + (state.cappedNewRemaining > 0 ? 'Bugünkü Yeni Kart Limitine Ulaştın' : 'Bu kuyruktaki tüm tekrarlar tamamlandı') + '</h2>' +
            '<div class="recap-stats">' +
              '<div class="recap-pill"><b class="num">' + todayRev + '/' + goal + '</b><span>Günlük Hedef</span></div>' +
              '<div class="recap-pill"><b class="num">' + (acc !== null ? ('%' + acc) : '—') + '</b><span>Oturum Başarısı</span></div>' +
              '<div class="recap-pill"><b class="num">' + (avgSec !== null ? (avgSec + 'sn') : '—') + '</b><span>Ort. Hız</span></div>' +
            '</div>' +
            '<p class="section-sub" style="max-width:420px;font-size:14px;line-height:1.6;">' +
              (state.cappedNewRemaining > 0
                ? ('Günlük tempo koruması aktif — kuyrukta ' + state.cappedNewRemaining + ' yeni kart daha hazır bekliyor.')
                : 'Sol menüden başka bir deste/konu seçebilir, Özel Tekrar (Kram) başlatabilir veya yeni kart ekleyebilirsin.') +
            '</p>' +
            '<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:8px;">' +
              (state.cappedNewRemaining > 0 ? '<button type="button" class="btn-primary" id="btn-more-new">+15 Yeni Kart Daha</button>' : '') +
              (state.cramMode ? '<button type="button" class="btn-primary" id="btn-empty-normal">Normal FSRS\'ye Dön</button>' : '<button type="button" class="' + (state.cappedNewRemaining > 0 ? 'btn-secondary' : 'btn-primary') + '" id="btn-empty-cram">⚡ Özel Tekrar Başlat</button>') +
              '<button type="button" class="btn-secondary" id="btn-empty-all">📚 Tüm Desteler</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      var mn = $("btn-more-new");
      if (mn) mn.onclick = function () { state.extraNewToday += 15; rebuildQueue(); renderStudy(); };
      var en = $("btn-empty-normal");
      if (en) en.onclick = function () { state.cramMode = null; rebuildQueue(); renderStudy(); };
      var ec = $("btn-empty-cram");
      if (ec) ec.onclick = openCramModal;
      var ea = $("btn-empty-all");
      if (ea) ea.onclick = function () { switchView("decks"); };
      return;
    }

    var unit = state.queue[state.queueIdx];
    var card = unit.card;
    var now = Date.now();
    var fsrsSt = state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now);
    var previews = FSRS.previewRatings(fsrsSt, now);
    var flagged = isCardFlagged(unit.cardKey);

    var popFlag = $("pop-flag");
    if (popFlag) popFlag.textContent = flagged ? "🚩 İşareti Kaldır" : "🚩 Kartı İşaretle";

    var isReverse = unit.reverseSide;
    var promptText = isReverse ? card.back : card.front;
    var answerText = isReverse ? card.front : card.back;
    var promptRtl = card.rtl && !isReverse;
    var answerRtl = card.rtl && isReverse;

    var promptRendered = card.type === "cloze"
      ? renderClozeRich(card.front, state.revealed)
      : renderRichText(promptText);

    var svgFront = safeSvg(card.svg);
    var svgBack = safeSvg(card.svg_back);

    var mediaHtml = "";
    if (card.image) {
      var occs = Array.isArray(card.occlusions) ? card.occlusions : [];
      mediaHtml = '<div class="occlusion-stage">' +
        '<img src="' + escHtml(card.image) + '" alt="' + escHtml(card.title || "Kart görseli") + '" />' +
        occs.map(function (o, idx) {
          var isRev = state.revealed || state.occlusionRevealed[idx];
          return '<div class="occlusion-box' + (isRev ? ' revealed' : '') + '" data-occ="' + idx + '" style="left:' + o.x + '%;top:' + o.y + '%;width:' + o.w + '%;height:' + o.h + '%;">' + (isRev ? '' : (idx + 1)) + '</div>';
        }).join("") +
      '</div>';
    } else if (svgFront) {
      mediaHtml = '<div class="focus-svg-wrap">' + svgFront + '</div>';
    }

    var typeLabelMap = {
      basic: "Temel",
      cloze: "Boşluk (Cloze)",
      reversed: isReverse ? "Çift Yönlü (Ters)" : "Çift Yönlü",
      typein: "Yazarak",
      occlusion: "Görsel Gizleme"
    };

    var preHintHtml = "";
    if (!state.revealed && card.hint) {
      if (state.hintOpen) {
        preHintHtml = '<div class="hint-box"><b>💡 İpucu:</b> ' + renderRichText(card.hint) + '</div>';
      } else {
        preHintHtml = '<button type="button" id="btn-show-hint" class="hint-toggle-btn">💡 İpucunu Göster <span class="kbd-hint">H</span></button>';
      }
    }

    var typeinDiffHtml = "";
    if (card.type === "typein" && state.revealed && state.typeinResult) {
      typeinDiffHtml = '<div class="typein-diff">' +
        '<div style="font-size:12px;font-weight:700;margin-bottom:4px;color:' + (state.typeinResult.exact ? 'var(--emerald)' : 'var(--terra)') + ';">' +
          (state.typeinResult.exact ? '✓ Tam Doğru!' : ('Benzerlik: %' + Math.round(state.typeinResult.similarity * 100))) +
        '</div>' +
        '<div>' + state.typeinResult.htmlDiff + '</div>' +
      '</div>';
    }

    var revealedBodyHtml = "";
    if (state.revealed) {
      revealedBodyHtml =
        typeinDiffHtml +
        (answerText ? (
          '<div class="focus-answer' + (answerRtl ? ' rtl-arabic' : '') + '">' +
            '<div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:var(--emerald);margin-bottom:6px;direction:ltr;text-align:left;">Cevap &amp; Açıklama</div>' +
            '<div>' + renderRichText(answerText) + '</div>' +
          '</div>'
        ) : '') +
        (svgBack ? '<div class="focus-svg-wrap">' + svgBack + '</div>' : '') +
        (card.trap ? (
          '<div class="trap-box">' +
            '<div class="trap-box-title">⚠ Dikkat / ÖSYM Tuzağı</div>' +
            '<div>' + renderRichText(card.trap) + '</div>' +
          '</div>'
        ) : '') +
        (card.hint ? '<div class="surface-box" style="padding:12px 14px;font-size:13.5px;"><b>💡 Kodlama / İpucu:</b> ' + renderRichText(card.hint) + '</div>' : '') +
        (card.drive_url ? '<a class="mini-action" style="text-decoration:none;width:fit-content;" href="' + escHtml(card.drive_url) + '" target="_blank" rel="noopener noreferrer">📸 Orijinal Soru Fotoğrafı (Drive) ↗</a>' : '');
    }

    var rateMode = getRateMode();
    var dockHtml = "";
    if (!state.revealed) {
      dockHtml =
        (card.type === "typein" ? (
          '<div style="display:flex;gap:8px;margin-bottom:8px;">' +
            '<input id="study-typein-input" class="f-input typein-input" type="text" placeholder="Cevabını buraya yaz ve Enter\'a bas..." autocomplete="off" />' +
            '<button type="button" id="btn-check-typein" class="btn-primary" style="white-space:nowrap;padding:12px 16px;">Kontrol Et</button>' +
          '</div>'
        ) : '') +
        '<button type="button" id="btn-reveal" class="dock-reveal-btn">👁 Cevabı &amp; Tuzağı Göster <span class="kbd-hint">Boşluk</span></button>' +
        '<div class="tap-hint-line"><span>Karta dokunarak da çevirebilirsin</span></div>';
    } else if (rateMode === "2") {
      dockHtml =
        '<div class="fsrs-grid is-simple">' +
          '<button type="button" class="rate-1 fsrs-rate-btn" data-rating="1">' +
            '<span>↺ Unuttum <span class="kbd-hint">1</span></span>' +
            '<span class="rate-sub num">' + (state.cramMode ? 'Kram' : escHtml(previews[1].intervalText)) + '</span>' +
          '</button>' +
          '<button type="button" class="rate-3 fsrs-rate-btn" data-rating="3">' +
            '<span>✓ Hatırladım <span class="kbd-hint">Boşluk</span></span>' +
            '<span class="rate-sub num">' + (state.cramMode ? 'Kram' : escHtml(previews[3].intervalText)) + '</span>' +
          '</button>' +
        '</div>';
    } else {
      dockHtml =
        '<div class="fsrs-grid">' +
          [1, 2, 3, 4].map(function (r) {
            var p = previews[r];
            return '<button type="button" class="rate-' + r + ' fsrs-rate-btn" data-rating="' + r + '">' +
              '<span>' + escHtml(p.label) + '<span class="kbd-hint">' + r + '</span></span>' +
              '<span class="rate-sub num">' + (state.cramMode ? 'Kram' : escHtml(p.intervalText)) + '</span>' +
            '</button>';
          }).join("") +
        '</div>';
    }

    var tagsHtml = (Array.isArray(card.tags) ? card.tags : []).slice(0, 5).map(function (t) {
      return '<span class="tag">#' + escHtml(t) + '</span>';
    }).join("");

    box.innerHTML =
      '<div class="focus-card-wrap">' +
        '<article id="active-focus-card" class="focus-card' + (state.revealed ? ' is-revealed' : ' tap-ready') + '">' +
          '<span id="swipe-badge-right" class="swipe-badge right">✓ İyi</span>' +
          '<span id="swipe-badge-left" class="swipe-badge left">↺ Tekrar</span>' +
          '<div class="focus-meta">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
              '<span class="tag accent">' + escHtml(card.deck) + '</span>' +
              (card.subdeck ? '<span class="tag">' + escHtml(card.subdeck) + '</span>' : '') +
              '<span class="tag gold">' + escHtml(typeLabelMap[card.type] || card.type) + '</span>' +
              (fsrsSt.leech ? '<span class="tag terra">⚠ Sülük (' + fsrsSt.lapses + ')</span>' : '') +
            '</div>' +
            '<div class="focus-meta-actions">' +
              '<button type="button" class="flag-btn" id="btn-flag-card" data-flagged="' + flagged + '" title="İşaretle (F)">' + (flagged ? '🚩 İşaretli' : '⚑') + '</button>' +
              (state.cramMode ? '<button type="button" class="mini-action" id="btn-exit-cram">✕ Kramdan Çık</button>' : '') +
            '</div>' +
          '</div>' +

          '<div class="focus-body">' +
            (card.title ? '<h2 class="focus-title serif">' + escHtml(card.title) + '</h2>' : '') +
            mediaHtml +
            '<div class="focus-prompt' + (promptRtl ? ' rtl-arabic' : '') + '">' + promptRendered + '</div>' +
            preHintHtml +
            (state.scratchpadOpen ? '<div id="scratchpad-host" class="scratchpad-wrap"></div>' : '') +
            revealedBodyHtml +
          '</div>' +

          (tagsHtml || card.source ? (
            '<div class="focus-tags">' +
              tagsHtml +
              (card.source ? '<span class="tag" style="margin-left:auto;">' + escHtml(card.source) + '</span>' : '') +
            '</div>'
          ) : '') +
        '</article>' +
      '</div>' +
      '<div class="study-dock">' + dockHtml + '</div>';

    if (state.scratchpadOpen && global.KartScratchpad && $("scratchpad-host")) {
      global.KartScratchpad.mount($("scratchpad-host"));
    }

    var flagBtn = $("btn-flag-card");
    if (flagBtn) flagBtn.onclick = function (e) { e.stopPropagation(); toggleFlagCurrentCard(); };

    var hintBtn = $("btn-show-hint");
    if (hintBtn) hintBtn.onclick = function (e) {
      e.stopPropagation();
      state.hintOpen = true;
      haptic(5);
      renderStudy();
    };

    var exCram = $("btn-exit-cram");
    if (exCram) exCram.onclick = function (e) { e.stopPropagation(); state.cramMode = null; rebuildQueue(); renderStudy(); };

    var revBtn = $("btn-reveal");
    if (revBtn) {
      revBtn.onclick = function () {
        state.revealed = true;
        haptic(6);
        renderStudy();
      };
    }

    // Tap anywhere on card face to flip (Mochi/Goodnotes ergonomics)
    var focusCardEl = $("active-focus-card");
    if (focusCardEl && !state.revealed) {
      focusCardEl.addEventListener("click", function (e) {
        if (card.type === "typein") return;
        if (e.target.closest("button, a, input, textarea, .occlusion-box, .scratchpad-wrap")) return;
        var sel = window.getSelection ? String(window.getSelection()) : "";
        if (sel.trim().length > 0) return;
        state.revealed = true;
        haptic(6);
        renderStudy();
      });
    }

    // Touch Swipe Gesture after Reveal (Right = İyi, Left = Tekrar; disabled when Scratchpad open)
    if (focusCardEl && state.revealed && !state.scratchpadOpen) {
      attachCardSwipe(focusCardEl);
    }

    var checkBtn = $("btn-check-typein");
    var tiInput = $("study-typein-input");
    var doCheckTypein = function () {
      var val = tiInput ? tiInput.value : "";
      state.typeinResult = FSRS.compareTypedAnswer(answerText.split("\n")[0], val);
      state.revealed = true;
      haptic(8);
      renderStudy();
    };
    if (checkBtn) checkBtn.onclick = doCheckTypein;
    if (tiInput) {
      tiInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); doCheckTypein(); }
      });
    }

    box.querySelectorAll(".occlusion-box").forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var idx = Number(el.dataset.occ);
        state.occlusionRevealed[idx] = !state.occlusionRevealed[idx];
        el.classList.toggle("revealed", Boolean(state.occlusionRevealed[idx]));
        el.textContent = state.occlusionRevealed[idx] ? "" : String(idx + 1);
      };
    });

    box.querySelectorAll(".fsrs-rate-btn").forEach(function (btn) {
      btn.onclick = function () { rateCurrentCard(Number(btn.dataset.rating)); };
    });
  }

  function attachCardSwipe(el) {
    var startX = 0, startY = 0, dx = 0, tracking = false, horizontal = false;
    var badgeR = $("swipe-badge-right");
    var badgeL = $("swipe-badge-left");

    el.addEventListener("touchstart", function (e) {
      if (!e.touches || e.touches.length !== 1) return;
      if (e.target.closest("button, a, input, textarea, .scratchpad-wrap")) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dx = 0;
      tracking = true;
      horizontal = false;
    }, { passive: true });

    el.addEventListener("touchmove", function (e) {
      if (!tracking || !e.touches || e.touches.length !== 1) return;
      var curX = e.touches[0].clientX - startX;
      var curY = e.touches[0].clientY - startY;
      if (!horizontal) {
        if (Math.abs(curX) > 16 && Math.abs(curX) > Math.abs(curY) * 1.4) {
          horizontal = true;
          el.classList.add("swiping");
        } else if (Math.abs(curY) > 16) {
          tracking = false;
          return;
        } else {
          return;
        }
      }
      dx = curX;
      var clamped = Math.max(-135, Math.min(135, dx));
      el.style.transform = "translateX(" + (clamped * 0.48) + "px) rotate(" + (clamped * 0.022) + "deg)";
      if (badgeR) badgeR.style.opacity = clamped > 35 ? String(Math.min(1, (clamped - 35) / 60)) : "0";
      if (badgeL) badgeL.style.opacity = clamped < -35 ? String(Math.min(1, (-clamped - 35) / 60)) : "0";
    }, { passive: true });

    var finish = function () {
      if (!tracking) return;
      tracking = false;
      el.classList.remove("swiping");
      el.style.transform = "";
      if (badgeR) badgeR.style.opacity = "0";
      if (badgeL) badgeL.style.opacity = "0";
      if (horizontal && dx > 95) rateCurrentCard(3);
      else if (horizontal && dx < -95) rateCurrentCard(1);
    };
    el.addEventListener("touchend", finish, { passive: true });
    el.addEventListener("touchcancel", finish, { passive: true });
  }

  function toggleFlagCurrentCard() {
    var unit = state.queue[state.queueIdx];
    if (!unit) return;
    var baseKey = unit.card.id;
    var now = Date.now();
    var st = Object.assign({}, state.fsrsStates[baseKey] || FSRS.createEmptyState(now));
    st.flagged = !st.flagged;
    st.updatedAt = now;
    state.fsrsStates[baseKey] = st;
    saveLocalProgress();
    haptic(6);
    toast(st.flagged ? "🚩 Kart işaretlendi (Kram'da süzebilirsin)" : "İşaret kaldırıldı");
    renderStudy();
  }

  function openCardInfoModal() {
    var unit = state.queue[state.queueIdx];
    var modal = $("info-modal");
    var body = $("info-modal-body");
    if (!unit || !modal || !body) return;
    var now = Date.now();
    var st = state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now);
    var stateNames = ["Yeni", "Öğreniliyor", "Tekrar", "Yeniden Öğrenme"];
    var elapsed = st.lastReview > 0 ? Math.max(0, (now - st.lastReview) / 86400000) : 0;
    var retPct = st.stability > 0 ? Math.round(FSRS.retrievability(elapsed, st.stability) * 100) : null;
    var nextDueStr = st.state === 0 ? "Şimdi (Yeni)" : new Date(st.due).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
    var flagged = isCardFlagged(unit.cardKey);

    body.innerHTML =
      '<div class="surface-box" style="padding:12px 14px;">' +
        '<div style="font-size:12px;color:var(--muted);font-weight:700;">' + escHtml(unit.card.deck) + (unit.card.subdeck ? ' · ' + escHtml(unit.card.subdeck) : '') + '</div>' +
        '<div style="font-size:15px;font-weight:700;margin-top:3px;">' + escHtml(unit.card.title || unit.card.id) + '</div>' +
      '</div>' +
      '<div class="info-kpi-grid">' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Durum</div><div class="info-kpi-val">' + escHtml(stateNames[st.state] || "Yeni") + '</div></div>' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Kararlılık (S)</div><div class="info-kpi-val num">' + (st.stability ? (st.stability.toFixed(1) + ' g') : '—') + '</div></div>' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Zorluk (D)</div><div class="info-kpi-val num">' + (st.difficulty ? (st.difficulty.toFixed(1) + ' / 10') : '—') + '</div></div>' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Hatırlama (%R)</div><div class="info-kpi-val num">' + (retPct !== null ? ('%' + retPct) : '—') + '</div></div>' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Tekrar / Unutma</div><div class="info-kpi-val num">' + (st.reps || 0) + ' / ' + (st.lapses || 0) + '</div></div>' +
        '<div class="info-kpi"><div class="info-kpi-lbl">Sonraki Tekrar</div><div class="info-kpi-val" style="font-size:14.5px;">' + escHtml(nextDueStr) + '</div></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;padding-top:4px;">' +
        '<span class="tag ' + (flagged ? 'terra' : '') + '">' + (flagged ? '🚩 İşaretli' : 'İşaretsiz') + '</span>' +
        '<button type="button" id="btn-reset-card-srs" class="btn-danger" style="padding:8px 13px;font-size:12.5px;">🔄 FSRS İlerlemesini Sıfırla</button>' +
      '</div>';

    var rst = $("btn-reset-card-srs");
    if (rst) {
      rst.onclick = function () {
        if (!confirm("Bu kartın FSRS tekrar geçmişi sıfırlanıp 'Yeni' yapılsın mı?")) return;
        var fresh = FSRS.createEmptyState(Date.now());
        fresh.flagged = flagged;
        fresh.updatedAt = Date.now();
        state.fsrsStates[unit.cardKey] = fresh;
        saveLocalProgress();
        modal.classList.add("hidden");
        toast("Kart FSRS durumu sıfırlandı");
        renderStudy();
      };
    }
    modal.classList.remove("hidden");
  }

  function rateCurrentCard(rating) {
    var unit = state.queue[state.queueIdx];
    if (!unit) return;
    haptic(rating === 1 ? 14 : 8);

    var now = Date.now();
    var elapsedMs = Math.min(300000, Math.max(500, now - (state.cardShownAt || now)));
    var undoRec = {
      unit: unit,
      cardKey: unit.cardKey,
      queueIdx: state.queueIdx,
      hadPrevFsrs: Object.prototype.hasOwnProperty.call(state.fsrsStates, unit.cardKey),
      prevFsrs: state.fsrsStates[unit.cardKey] ? Object.assign({}, state.fsrsStates[unit.cardKey]) : null,
      pushedLog: false,
      reinsertedIdx: -1,
      buriedSiblingKey: null,
      hadPrevSibling: false,
      prevSiblingFsrs: null,
      removedSiblingItem: null,
      removedSiblingIdx: -1,
      elapsedMs: elapsedMs,
      rating: rating
    };

    state.sessionStats.reviewed++;
    if (rating >= 2) state.sessionStats.passed++;
    state.sessionStats.totalMs += elapsedMs;

    if (!state.cramMode) {
      var prev = state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now);
      var wasNew = !state.fsrsStates[unit.cardKey] || prev.state === 0;
      var res = FSRS.review(prev, rating, now);
      state.fsrsStates[unit.cardKey] = res.state;
      state.reviewLog.push({
        ts: now,
        date: FSRS.todayYmd(now),
        cardId: unit.cardKey,
        rating: rating,
        ms: elapsedMs,
        wasNew: wasNew
      });
      undoRec.pushedLog = true;

      // Anki-style Automatic Sibling Burying for reversed cards
      if (unit.card.type === "reversed") {
        var sibKey = unit.reverseSide ? unit.card.id : (unit.card.id + "::rev");
        undoRec.buriedSiblingKey = sibKey;
        undoRec.hadPrevSibling = Object.prototype.hasOwnProperty.call(state.fsrsStates, sibKey);
        undoRec.prevSiblingFsrs = state.fsrsStates[sibKey] ? Object.assign({}, state.fsrsStates[sibKey]) : null;
        var sibSt = Object.assign({}, state.fsrsStates[sibKey] || FSRS.createEmptyState(now));
        sibSt.buriedUntil = todayStr();
        sibSt.updatedAt = now;
        state.fsrsStates[sibKey] = sibSt;
        for (var si = state.queueIdx + 1; si < state.queue.length; si++) {
          if (state.queue[si].cardKey === sibKey) {
            undoRec.removedSiblingIdx = si;
            undoRec.removedSiblingItem = state.queue.splice(si, 1)[0];
            break;
          }
        }
      }

      if (res.state.leech && !prev.leech) {
        toast("⚠ Sülük uyarısı: Bu kart 6 kez yanıldı, tuzağını gözden geçir!");
      }
      saveLocalProgress();

      if (rating === 1) {
        var pos = Math.min(state.queue.length, state.queueIdx + 4);
        state.queue.splice(pos, 0, unit);
        undoRec.reinsertedIdx = pos;
      }
    }

    state.undoStack.push(undoRec);
    if (state.undoStack.length > 15) state.undoStack.shift();
    advanceQueue();
  }

  function undoLastReview() {
    if (!state.undoStack.length) return;
    var rec = state.undoStack.pop();
    if (rec.reinsertedIdx >= 0 && state.queue[rec.reinsertedIdx] && state.queue[rec.reinsertedIdx].cardKey === rec.cardKey) {
      state.queue.splice(rec.reinsertedIdx, 1);
    }
    if (rec.removedSiblingItem && rec.removedSiblingIdx >= 0) {
      state.queue.splice(Math.min(rec.removedSiblingIdx, state.queue.length), 0, rec.removedSiblingItem);
    }
    if (rec.buriedSiblingKey) {
      if (rec.hadPrevSibling) state.fsrsStates[rec.buriedSiblingKey] = rec.prevSiblingFsrs;
      else delete state.fsrsStates[rec.buriedSiblingKey];
    }
    if (rec.pushedLog) {
      if (rec.hadPrevFsrs) state.fsrsStates[rec.cardKey] = rec.prevFsrs;
      else delete state.fsrsStates[rec.cardKey];
      state.reviewLog.pop();
      saveLocalProgress();
    }
    state.sessionStats.reviewed = Math.max(0, state.sessionStats.reviewed - 1);
    if (rec.rating >= 2) state.sessionStats.passed = Math.max(0, state.sessionStats.passed - 1);
    state.sessionStats.totalMs = Math.max(0, state.sessionStats.totalMs - rec.elapsedMs);

    state.queueIdx = rec.queueIdx;
    state.revealed = false;
    state.hintOpen = false;
    state.typeinResult = null;
    state.occlusionRevealed = {};
    state.cardShownAt = Date.now();
    haptic(8);
    toast("↩ Son tekrar geri alındı");
    renderStudy();
  }

  function advanceQueue() {
    state.queueIdx++;
    state.revealed = false;
    state.hintOpen = false;
    state.typeinResult = null;
    state.occlusionRevealed = {};
    state.cardShownAt = Date.now();
    if (global.KartScratchpad) global.KartScratchpad.clear();
    publishWidgetSnapshot();
    renderStudy();
  }

  /* =========================================================================
   * Full-Page Decks Manager View (SVG Progress Rings)
   * ========================================================================= */
  function renderDecks() {
    var box = $("view-decks");
    if (!box) return;
    updateChrome();

    var allCards = getAllCards();
    var now = Date.now();
    var q = (state.deckSearch || "").trim().toLowerCase();

    var matched = allCards.filter(function (c) {
      if (!q) return true;
      return (c.deck + " " + (c.subdeck || "") + " " + (c.title || "") + " " + (c.front || "") + " " + (c.tags || []).join(" ")).toLowerCase().indexOf(q) !== -1;
    });

    var deckMap = {};
    var allTags = new Set();
    for (var i = 0; i < matched.length; i++) {
      var c = matched[i];
      (c.tags || []).forEach(function (t) { allTags.add(t); });
      if (!deckMap[c.deck]) deckMap[c.deck] = { name: c.deck, total: 0, due: 0, mature: 0, subdecks: {} };
      var dk = deckMap[c.deck];
      var subName = c.subdeck || "Genel";
      if (!dk.subdecks[subName]) dk.subdecks[subName] = { name: subName, total: 0, due: 0, mature: 0 };
      var sd = dk.subdecks[subName];
      var st = state.fsrsStates[c.id] || FSRS.createEmptyState(now);
      dk.total++; sd.total++;
      if (FSRS.isDue(st, now)) { dk.due++; sd.due++; }
      if (FSRS.isMature(st)) { dk.mature++; sd.mature++; }
    }

    var deckList = Object.values(deckMap).sort(function (a, b) {
      return (b.due - a.due) || a.name.localeCompare(b.name, "tr");
    });

    var paletteColors = ["#C84423", "#1B5749", "#4285F4", "#B68328", "#7C3AED", "#0891B2"];

    var rowsHtml = deckList.map(function (dk, idx) {
      var pct = dk.total ? Math.round((dk.mature / dk.total) * 100) : 0;
      var ringColor = paletteColors[idx % paletteColors.length];
      var expanded = Boolean(state.expandedDecks[dk.name]);
      var subs = Object.values(dk.subdecks).sort(function (a, b) { return b.due - a.due || a.name.localeCompare(b.name, "tr"); });

      var subHtml = expanded ? subs.map(function (sd) {
        return '<div class="deck-row is-subdeck">' +
          '<div style="min-width:0;flex:1;">' +
            '<div class="deck-title" style="font-size:13.5px;">' + escHtml(sd.name) + '</div>' +
            '<div class="deck-sub">' + sd.total + ' kart · ' + sd.mature + ' olgun</div>' +
          '</div>' +
          '<div class="deck-counts">' +
            '<span class="tag ' + (sd.due ? 'accent' : 'emerald') + ' num">' + (sd.due ? (sd.due + ' bekliyor') : '✓') + '</span>' +
            '<button type="button" class="mini-action start-subdeck-btn" data-deck="' + escHtml(dk.name) + '" data-sub="' + escHtml(sd.name) + '">Çalış ›</button>' +
          '</div>' +
        '</div>';
      }).join("") : "";

      return '<div class="deck-row">' +
        '<div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;cursor:pointer;" class="toggle-deck-expand" data-deck="' + escHtml(dk.name) + '">' +
          '<svg width="42" height="42" viewBox="0 0 40 40" style="flex-shrink:0;">' +
            '<circle cx="20" cy="20" r="16" fill="none" stroke="var(--border)" stroke-width="3.5"></circle>' +
            '<circle cx="20" cy="20" r="16" fill="none" stroke="' + ringColor + '" stroke-width="3.5" stroke-dasharray="' + Math.round(100.5 * pct / 100) + ' 101" stroke-linecap="round" transform="rotate(-90 20 20)"></circle>' +
            '<text x="20" y="23.5" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor" class="num">' + pct + '%</text>' +
          '</svg>' +
          '<div style="min-width:0;">' +
            '<div class="deck-title">' + escHtml(dk.name) + '</div>' +
            '<div class="deck-sub">' + dk.total + ' kart · ' + subs.length + ' konu ' + (expanded ? '▾' : '▸') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="deck-counts">' +
          '<span class="tag ' + (dk.due ? 'accent' : 'emerald') + ' num">' + (dk.due ? (dk.due + ' bekliyor') : '✓') + '</span>' +
          '<button type="button" class="btn-primary start-deck-btn" style="padding:7px 13px;font-size:12.5px;" data-deck="' + escHtml(dk.name) + '">Çalış</button>' +
        '</div>' +
      '</div>' + subHtml;
    }).join("");

    var resultsHtml = rowsHtml || '<div class="card" style="text-align:center;color:var(--muted);">Eşleşen deste bulunamadı.</div>';
    var existingList = $("decks-results-list");
    if (existingList && $("deck-search-input")) {
      existingList.innerHTML = resultsHtml;
      bindDeckRows(box);
      return;
    }

    var topTags = Array.from(allTags).slice(0, 12);
    box.innerHTML =
      '<section class="card">' +
        '<div class="section-head" style="margin-bottom:10px;">' +
          '<div>' +
            '<h2 class="section-title serif">Destelerim (' + allCards.length + ' Kart)</h2>' +
            '<p class="section-sub">Konu alt destelerini açmak için desteye dokun</p>' +
          '</div>' +
          '<button type="button" class="mini-action" id="btn-decks-cram">⚡ Özel Tekrar</button>' +
        '</div>' +
        '<input id="deck-search-input" class="f-input" type="search" placeholder="Deste, konu, kelime veya etiket ara..." value="' + escHtml(state.deckSearch) + '" />' +
        (topTags.length ? (
          '<div class="chip-row" style="margin-top:10px;">' +
            topTags.map(function (t) {
              return '<button type="button" class="chip-btn tag-study-chip" data-tag="' + escHtml(t) + '">#' + escHtml(t) + '</button>';
            }).join("") +
          '</div>'
        ) : '') +
      '</section>' +
      '<section id="decks-results-list" class="stack">' + resultsHtml + '</section>';

    var srch = $("deck-search-input");
    if (srch) srch.oninput = function () { state.deckSearch = srch.value; renderDecks(); };
    var dc = $("btn-decks-cram");
    if (dc) dc.onclick = openCramModal;
    box.querySelectorAll(".tag-study-chip").forEach(function (btn) {
      btn.onclick = function () {
        var tag = btn.dataset.tag;
        var ids = allCards.filter(function (c) { return (c.tags || []).indexOf(tag) !== -1; }).map(function (c) { return c.id; });
        if (!ids.length) return;
        state.cramMode = { title: "#" + tag + " (" + ids.length + " kart)", cardIds: ids };
        rebuildQueue();
        switchView("study");
      };
    });
    bindDeckRows(box);
  }

  function bindDeckRows(box) {
    box.querySelectorAll(".toggle-deck-expand").forEach(function (el) {
      el.onclick = function () {
        var name = el.dataset.deck;
        state.expandedDecks[name] = !state.expandedDecks[name];
        var existing = $("decks-results-list");
        if (existing) existing.remove();
        renderDecks();
      };
    });
    box.querySelectorAll(".start-deck-btn").forEach(function (btn) {
      btn.onclick = function () {
        state.cramMode = null;
        state.activeDeck = btn.dataset.deck;
        state.activeSubdeck = "ALL";
        state.activeTag = "ALL";
        rebuildQueue();
        switchView("study");
      };
    });
    box.querySelectorAll(".start-subdeck-btn").forEach(function (btn) {
      btn.onclick = function () {
        state.cramMode = null;
        state.activeDeck = btn.dataset.deck;
        state.activeSubdeck = btn.dataset.sub;
        state.activeTag = "ALL";
        rebuildQueue();
        switchView("study");
      };
    });
  }

  /* =========================================================================
   * Stats View Delegation
   * ========================================================================= */
  function renderStats() {
    var box = $("view-stats");
    if (!box || !global.KartStats) return;
    updateChrome();
    var allCards = getAllCards();
    global.KartStats.render(box, {
      cards: allCards,
      fsrsStates: state.fsrsStates,
      reviewLog: state.reviewLog,
      escHtml: escHtml,
      onOpenLeechCard: function (cardId) {
        var baseId = String(cardId).replace(/::rev$/, "");
        state.cramMode = { title: "Sülük İnceleme (" + baseId + ")", cardIds: [baseId] };
        rebuildQueue();
        switchView("study");
      },
      onUnsuspendCard: function (cardId) {
        var st = state.fsrsStates[cardId];
        if (st) {
          st.suspended = false;
          st.leech = false;
          saveLocalProgress();
          toast("Kart tekrar kuyruğa alındı");
          renderStats();
        }
      },
      onExportTsv: function () {
        downloadBlob(FSRS.exportTsv(allCards), "kart-ussu-anki-" + todayStr() + ".tsv", "text/tab-separated-values;charset=utf-8");
        toast("Anki (.tsv) dosyası indirildi");
      },
      onExportJson: function () {
        var dump = JSON.stringify({
          exported_at: new Date().toISOString(),
          mode: state.mode,
          cards: allCards,
          fsrs_states: state.fsrsStates,
          review_log: state.reviewLog
        }, null, 2);
        downloadBlob(dump, "kart-ussu-yedek-" + todayStr() + ".json", "application/json;charset=utf-8");
        toast("JSON yedek indirildi");
      },
      onCopySummaryForChat: function (btnEl) {
        var today = todayStr();
        var todayCount = state.reviewLog.filter(function (r) { return r.date === today; }).length;
        var leeches = Object.keys(state.fsrsStates).filter(function (k) {
          var s = state.fsrsStates[k];
          return s && (s.leech || (s.lapses || 0) >= 6);
        });
        var summary = "Kart Üssü Durum (" + today + "): Toplam " + allCards.length + " kart, bugün " + todayCount + " tekrar, aktif seri " + computeStreak(state.reviewLog) + " gün" + (leeches.length ? (", sülük kartlar: " + leeches.join(", ")) : ", sülük kart yok") + ".";
        navigator.clipboard.writeText(summary).then(function () {
          toast("Özet panoya kopyalandı");
          if (btnEl) {
            var orig = btnEl.textContent;
            btnEl.textContent = "✓ Kopyalandı";
            setTimeout(function () { btnEl.textContent = orig; }, 2000);
          }
        }).catch(function () { prompt("Sohbete kopyala:", summary); });
      }
    });
  }

  function downloadBlob(text, filename, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 200);
  }

  /* =========================================================================
   * Card Modal + Image Occlusion Editor
   * ========================================================================= */
  function openCardModal(card) {
    var modal = $("card-modal");
    if (!modal) return;
    var isEdit = Boolean(card);
    $("card-modal-title").textContent = isEdit ? "Kartı Düzenle" : "Yeni Kart Ekle";
    $("cf-id").value = isEdit ? card.id : "";
    $("cf-deck").value = isEdit ? (card.deck || "") : (state.activeDeck !== "ALL" ? state.activeDeck : "");
    $("cf-subdeck").value = isEdit ? (card.subdeck || "") : "";
    $("cf-type").value = isEdit ? (card.type || "basic") : "basic";
    $("cf-rtl").checked = isEdit ? Boolean(card.rtl) : false;
    $("cf-title").value = isEdit ? (card.title || "") : "";
    $("cf-front").value = isEdit ? (card.front || "") : "";
    $("cf-back").value = isEdit ? (card.back || "") : "";
    if ($("cf-hint")) $("cf-hint").value = isEdit ? (card.hint || "") : "";
    $("cf-trap").value = isEdit ? (card.trap || "") : "";
    $("cf-tags").value = isEdit && Array.isArray(card.tags) ? card.tags.join(", ") : "";
    $("cf-image-input").value = "";
    state.editingImage = isEdit ? (card.image || "") : "";
    state.editingOcclusions = isEdit && Array.isArray(card.occlusions) ? card.occlusions.map(function (o) { return Object.assign({}, o); }) : [];
    $("cf-delete-btn").classList.toggle("hidden", !isEdit);
    renderOcclusionEditor();
    modal.classList.remove("hidden");
  }

  function closeCardModal() {
    var modal = $("card-modal");
    if (modal) modal.classList.add("hidden");
  }

  function renderOcclusionEditor() {
    var host = $("cf-occlusion-editor");
    if (!host) return;
    if (!state.editingImage) { host.innerHTML = ""; return; }
    host.innerHTML =
      '<div style="font-size:11.5px;color:var(--muted);margin:6px 0;">Görselde gizlemek istediğin yere tıkla (kutu ekler); kutuya tıklayıp silebilirsin.</div>' +
      '<div id="occ-draw-stage" class="occlusion-stage" style="cursor:crosshair;">' +
        '<img src="' + escHtml(state.editingImage) + '" alt="Önizleme" />' +
        state.editingOcclusions.map(function (o, idx) {
          return '<div class="occlusion-box" data-del-occ="' + idx + '" style="left:' + o.x + '%;top:' + o.y + '%;width:' + o.w + '%;height:' + o.h + '%;">' + (idx + 1) + ' ✕</div>';
        }).join("") +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:6px;"><button type="button" id="btn-clear-img" class="mini-action">Görseli Kaldır</button></div>';

    var clr = $("btn-clear-img");
    if (clr) clr.onclick = function () { state.editingImage = ""; state.editingOcclusions = []; renderOcclusionEditor(); };
    host.querySelectorAll("[data-del-occ]").forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        state.editingOcclusions.splice(Number(el.dataset.delOcc), 1);
        renderOcclusionEditor();
      };
    });
    var stage = $("occ-draw-stage");
    if (stage) {
      stage.onclick = function (e) {
        if (e.target.dataset && e.target.dataset.delOcc !== undefined) return;
        var rect = stage.getBoundingClientRect();
        var x = Math.max(0, Math.min(78, Math.round(((e.clientX - rect.left) / rect.width) * 100) - 10));
        var y = Math.max(0, Math.min(82, Math.round(((e.clientY - rect.top) / rect.height) * 100) - 7));
        state.editingOcclusions.push({ x: x, y: y, w: 22, h: 14 });
        renderOcclusionEditor();
      };
    }
  }

  function handleImageUpload(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var maxW = 900;
        var scale = Math.min(1, maxW / img.width);
        var canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        state.editingImage = canvas.toDataURL("image/jpeg", 0.78);
        renderOcclusionEditor();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function handleSaveCard(e) {
    e.preventDefault();
    var id = ($("cf-id").value || "").trim() || ("USR-" + Date.now().toString(36).toUpperCase());
    var deck = ($("cf-deck").value || "").trim() || "Genel";
    var subdeck = ($("cf-subdeck").value || "").trim();
    var type = $("cf-type").value || "basic";
    var rtl = Boolean($("cf-rtl").checked);
    var title = ($("cf-title").value || "").trim();
    var front = ($("cf-front").value || "").trim();
    var back = ($("cf-back").value || "").trim();
    var hint = ($("cf-hint") && $("cf-hint").value || "").trim();
    var trap = ($("cf-trap").value || "").trim();
    var tags = ($("cf-tags").value || "").split(",").map(function (s) { return s.trim().replace(/^#/, ""); }).filter(Boolean);

    if (!front && !state.editingImage) { toast("Ön yüz metni veya görsel gerekli."); return; }

    var newCard = {
      id: id, deck: deck, subdeck: subdeck, type: type, rtl: rtl,
      title: title, front: front, back: back, trap: trap, hint: hint,
      tags: tags, source: "Uygulama İçi", drive_url: "", created_at: todayStr(),
      updated_at_ts: Date.now()
    };
    if (state.editingImage) newCard.image = state.editingImage;
    if (state.editingOcclusions.length) newCard.occlusions = state.editingOcclusions.slice();

    var idx = state.userCards.findIndex(function (c) { return c.id === id; });
    if (idx >= 0) state.userCards[idx] = newCard;
    else state.userCards.push(newCard);
    state.deletedIds = (state.deletedIds || []).filter(function (d) { return d !== id; });

    saveLocalProgress();
    closeCardModal();
    rebuildQueue();
    renderCurrentView();
    renderSidebarTree();
    toast("Kart kaydedildi");
  }

  function handleDeleteCard() {
    var id = ($("cf-id").value || "").trim();
    if (!id) return;
    if (!confirm("Bu kart silinsin mi?")) return;
    state.userCards = state.userCards.filter(function (c) { return c.id !== id; });
    if (state.mode === "vault" && state.deletedIds.indexOf(id) === -1) state.deletedIds.push(id);
    delete state.fsrsStates[id];
    delete state.fsrsStates[id + "::rev"];
    saveLocalProgress();
    closeCardModal();
    rebuildQueue();
    renderCurrentView();
    renderSidebarTree();
    toast("Kart silindi");
  }

  /* =========================================================================
   * Cram Modal & Cloud Sync Modal
   * ========================================================================= */
  function openCramModal() {
    var modal = $("cram-modal");
    var body = $("cram-modal-body");
    if (!modal || !body) return;
    var allCards = getAllCards();
    var decks = Array.from(new Set(allCards.map(function (c) { return c.deck; }))).sort();
    var tags = Array.from(new Set(allCards.reduce(function (acc, c) { return acc.concat(c.tags || []); }, []))).sort();
    var flaggedCards = allCards.filter(function (c) { return isCardFlagged(c.id); });
    var leeches = allCards.filter(function (c) {
      var st = state.fsrsStates[c.id];
      return st && (st.leech || (st.lapses || 0) >= 3);
    });

    body.innerHTML =
      '<div class="surface-box" style="padding:12px;">' +
        '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Hızlı Özel Seçimler</div>' +
        '<div class="chip-row">' +
          '<button type="button" class="chip-btn cram-pick" data-kind="flagged">🚩 İşaretlenenler (' + flaggedCards.length + ')</button>' +
          '<button type="button" class="chip-btn cram-pick" data-kind="all">Tüm Kartlar Karışık (' + allCards.length + ')</button>' +
          '<button type="button" class="chip-btn cram-pick" data-kind="visual">Görselli Kartlar</button>' +
          '<button type="button" class="chip-btn cram-pick" data-kind="leech">Zorlananlar / Sülükler (' + leeches.length + ')</button>' +
        '</div>' +
      '</div>' +
      '<div class="surface-box" style="padding:12px;">' +
        '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Desteye Göre</div>' +
        '<div class="chip-row">' +
          decks.map(function (d) { return '<button type="button" class="chip-btn cram-pick" data-kind="deck" data-val="' + escHtml(d) + '">' + escHtml(d) + '</button>'; }).join("") +
        '</div>' +
      '</div>' +
      (tags.length ? (
        '<div class="surface-box" style="padding:12px;">' +
          '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Etikete Göre</div>' +
          '<div class="chip-row">' +
            tags.slice(0, 16).map(function (t) { return '<button type="button" class="chip-btn cram-pick" data-kind="tag" data-val="' + escHtml(t) + '">#' + escHtml(t) + '</button>'; }).join("") +
          '</div>' +
        '</div>'
      ) : '');

    body.querySelectorAll(".cram-pick").forEach(function (btn) {
      btn.onclick = function () {
        var kind = btn.dataset.kind;
        var val = btn.dataset.val || "";
        var picked = [];
        var title = "";
        if (kind === "flagged") { picked = flaggedCards.slice(); title = "🚩 İşaretlenenler"; }
        else if (kind === "all") { picked = allCards.slice(); title = "Tüm Kartlar"; }
        else if (kind === "visual") { picked = allCards.filter(function (c) { return Boolean(c.svg || c.image); }); title = "Görselli Kartlar"; }
        else if (kind === "leech") { picked = leeches.slice(); title = "Zorlananlar"; }
        else if (kind === "deck") { picked = allCards.filter(function (c) { return c.deck === val; }); title = val; }
        else if (kind === "tag") { picked = allCards.filter(function (c) { return (c.tags || []).indexOf(val) !== -1; }); title = "#" + val; }
        if (!picked.length) { toast("Bu filtrede kart bulunamadı."); return; }
        for (var i = picked.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = picked[i]; picked[i] = picked[j]; picked[j] = tmp;
        }
        state.cramMode = { title: title + " (" + picked.length + ")", cardIds: picked.map(function (c) { return c.id; }) };
        modal.classList.add("hidden");
        rebuildQueue();
        switchView("study");
        closeDrawerOnMobile();
      };
    });

    modal.classList.remove("hidden");
  }

  function getCloudRepo() {
    return (state.bundleMeta && state.bundleMeta.cloud_sync && state.bundleMeta.cloud_sync.app_repo) || "";
  }

  function hasCloudSync() {
    return state.mode === "vault" && Boolean(StorageAdapter.get(KEYS.GH_TOKEN, "").trim());
  }

  function scheduleCloudPush() {
    if (!hasCloudSync()) return;
    StorageAdapter.set(KEYS.PENDING_SYNC, "1");
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(function () { pushCloudBundle(true); }, 3500);
  }

  async function pushCloudBundle(silent) {
    if (!hasCloudSync()) return;
    var token = StorageAdapter.get(KEYS.GH_TOKEN, "").trim();
    var pass = StorageAdapter.get(KEYS.OWNER_PASS, "").trim();
    var repo = getCloudRepo();
    if (!token || !pass || !repo) return;
    try {
      var res = await fetch("https://api.github.com/repos/" + repo + "/contents/data.enc.json", {
        headers: { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json" },
        cache: "no-store"
      });
      if (!res.ok) throw new Error("GitHub okuma hatası (" + res.status + ")");
      var meta = await res.json();
      var remoteRaw = JSON.parse(atob(meta.content.replace(/\n/g, "")));
      var remoteDec = await decryptBundle(remoteRaw, pass);

      var mergedDeleted = mergeDeletedIds(remoteDec.deleted_ids, state.deletedIds);
      var mergedUserCards = mergeUserCards(remoteDec.user_cards, state.userCards, mergedDeleted);
      remoteDec.fsrs_states = mergeStates(remoteDec.fsrs_states, state.fsrsStates);
      remoteDec.review_log = mergeLogs(remoteDec.review_log, state.reviewLog);
      remoteDec.user_cards = mergedUserCards;
      remoteDec.deleted_ids = mergedDeleted;
      remoteDec.updated_at = todayStr();

      var enc = await encryptBundle(remoteDec, pass);
      var contentB64 = btoa(unescape(encodeURIComponent(JSON.stringify(enc, null, 2) + "\n")));
      var putRes = await fetch("https://api.github.com/repos/" + repo + "/contents/data.enc.json", {
        method: "PUT",
        headers: {
          "Authorization": "Bearer " + token,
          "Accept": "application/vnd.github+json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: "sync: Kart Üssü iki yönlü senkron (" + todayStr() + ")",
          content: contentB64,
          sha: meta.sha
        })
      });
      if (!putRes.ok) throw new Error("GitHub yazma hatası (" + putRes.status + ")");
      state.baseCards = Array.isArray(remoteDec.cards) ? remoteDec.cards : state.baseCards;
      state.userCards = mergedUserCards;
      state.deletedIds = mergedDeleted;
      state.fsrsStates = remoteDec.fsrs_states;
      state.reviewLog = remoteDec.review_log;
      StorageAdapter.setJson(KEYS.USER_CARDS, state.userCards);
      StorageAdapter.setJson(KEYS.DELETED, state.deletedIds);
      StorageAdapter.setJson(KEYS.FSRS, state.fsrsStates);
      StorageAdapter.setJson(KEYS.LOG, state.reviewLog);
      StorageAdapter.remove(KEYS.PENDING_SYNC);
      if (!silent) {
        rebuildQueue();
        renderSidebarTree();
        renderCurrentView();
        toast("☁️ İki yönlü senkron tamamlandı");
      }
    } catch (err) {
      if (!silent) throw err;
    }
  }

  async function pullFreshCloudBundle(passphrase, repoHint) {
    var token = StorageAdapter.get(KEYS.GH_TOKEN, "").trim();
    var repo = repoHint || getCloudRepo();
    if (!token || !repo || !navigator.onLine) return null;
    try {
      var res = await fetch("https://api.github.com/repos/" + repo + "/contents/data.enc.json", {
        headers: { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json" },
        cache: "no-store"
      });
      if (!res.ok) return null;
      var meta = await res.json();
      var raw = JSON.parse(atob(meta.content.replace(/\n/g, "")));
      return await decryptBundle(raw, passphrase);
    } catch (_) {
      return null;
    }
  }

  function openCloudModal() {
    var modal = $("cloud-modal");
    var body = $("cloud-modal-body");
    var st = $("cloud-modal-status");
    if (!modal || !body) return;
    if (st) st.textContent = "";

    if (state.mode === "guest") {
      body.innerHTML = '<div class="surface-box" style="padding:14px;font-size:13px;line-height:1.5;">Misafir / Yerel Modda verilerin yalnız bu tarayıcıda tutulur. Yedeklemek için İstatistik sekmesinden JSON veya Anki (.tsv) indirebilirsin.</div>';
      modal.classList.remove("hidden");
      return;
    }

    var connected = hasCloudSync();
    var repo = getCloudRepo();
    if (connected) {
      body.innerHTML =
        '<div class="surface-box" style="padding:14px;font-size:13px;line-height:1.5;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;"><b>☁️ Bulut Bağlantısı Aktif</b><span class="tag emerald">Hazır</span></div>' +
          '<div>Tüm FSRS tekrarların, yeni eklediğin kartlar ve silmeler AES-256 şifreli olarak cihazlar arasında otomatik senkronlanır.</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" id="btn-sync-now" class="btn-primary">🔄 Şimdi Senkronla</button>' +
          '<button type="button" id="btn-pair-device" class="btn-secondary">📱 Diğer Cihaza Aktar</button>' +
          '<button type="button" id="btn-disconnect-cloud" class="mini-action" style="color:var(--terra);">Bağlantıyı Kes</button>' +
        '</div>';
      $("btn-sync-now").onclick = async function () {
        if (st) { st.style.color = "var(--muted)"; st.textContent = "Senkronize ediliyor..."; }
        try {
          await pushCloudBundle(false);
          if (st) { st.style.color = "var(--emerald)"; st.textContent = "✓ Tüm veriler güncel!"; }
        } catch (e) {
          if (st) { st.style.color = "var(--terra)"; st.textContent = "⚠ " + e.message; }
        }
      };
      $("btn-pair-device").onclick = function () {
        var k = StorageAdapter.get(KEYS.OWNER_PASS, "");
        var t = StorageAdapter.get(KEYS.GH_TOKEN, "");
        var url = location.origin + location.pathname + "#k=" + encodeURIComponent(k) + "&t=" + encodeURIComponent(t);
        navigator.clipboard.writeText(url).then(function () {
          toast("Gizli cihaz eşleştirme linki kopyalandı!");
        }).catch(function () { prompt("Yalnız kendi cihazına gönder:", url); });
      };
      $("btn-disconnect-cloud").onclick = function () { StorageAdapter.remove(KEYS.GH_TOKEN); openCloudModal(); };
    } else {
      body.innerHTML =
        '<div class="surface-box" style="padding:14px;font-size:12.5px;line-height:1.55;">' +
          '<b>1 dakikada $0 şifreli iPad ↔ Samsung senkronu:</b><br>' +
          'GitHub\'da <code>' + escHtml(repo || "kendi-repon") + '</code> için <b>Contents: Read &amp; Write</b> izinli Fine-grained PAT üretip aşağı yapıştır.' +
        '</div>' +
        '<div class="f-group">' +
          '<label class="f-label" for="ku-pat-input">GitHub Token (yalnız bu cihazda saklanır)</label>' +
          '<input id="ku-pat-input" class="f-input" type="password" placeholder="github_pat_..." autocomplete="off" />' +
        '</div>' +
        '<button type="button" id="btn-save-pat" class="btn-primary">Test Et &amp; Bağla</button>';
      $("btn-save-pat").onclick = async function () {
        var tok = ($("ku-pat-input").value || "").trim();
        if (!tok || !repo) return;
        if (st) { st.style.color = "var(--muted)"; st.textContent = "Test ediliyor..."; }
        try {
          var r = await fetch("https://api.github.com/repos/" + repo, {
            headers: { "Authorization": "Bearer " + tok, "Accept": "application/vnd.github+json" }
          });
          if (!r.ok) throw new Error("Token geçersiz (" + r.status + ")");
          StorageAdapter.set(KEYS.GH_TOKEN, tok);
          await pushCloudBundle(false);
          openCloudModal();
        } catch (e) {
          if (st) { st.style.color = "var(--terra)"; st.textContent = "⚠ " + e.message; }
        }
      };
    }
    modal.classList.remove("hidden");
  }

  /* =========================================================================
   * View Switching & Boot
   * ========================================================================= */
  var VIEWS = ["study", "decks", "stats"];

  function switchView(view) {
    if (VIEWS.indexOf(view) === -1) return;
    state.activeView = view;
    VIEWS.forEach(function (v) {
      var el = $("view-" + v);
      if (el) el.classList.toggle("hidden", v !== view);
    });
    document.querySelectorAll(".sb-nav-item[data-view]").forEach(function (btn) {
      btn.dataset.active = String(btn.dataset.view === view);
    });
    closePopover();
    renderCurrentView();
  }

  function renderCurrentView() {
    if (state.activeView === "study") renderStudy();
    else if (state.activeView === "decks") renderDecks();
    else if (state.activeView === "stats") renderStats();
  }

  function closePopover() {
    var pop = $("card-popover");
    if (pop) pop.classList.add("hidden");
  }

  async function unlockVault(passphrase) {
    var errEl = $("lock-err");
    if (errEl) errEl.textContent = "";
    try {
      var res = await fetch("./data.enc.json", { cache: "no-store" });
      if (!res.ok) throw new Error("Şifreli veri paketi yüklenemedi (" + res.status + ").");
      var bundle = await res.json();
      var decoded = await decryptBundle(bundle, passphrase);

      // If GitHub cloud sync token is active, immediately fetch zero-lag latest from GitHub API
      var repoName = decoded.cloud_sync && decoded.cloud_sync.app_repo;
      var fresh = await pullFreshCloudBundle(passphrase, repoName);
      if (fresh) decoded = fresh;

      state.mode = "vault";
      state.bundleMeta = {
        build_id: decoded.build_id,
        updated_at: decoded.updated_at,
        cloud_sync: decoded.cloud_sync
      };
      state.baseCards = Array.isArray(decoded.cards) ? decoded.cards : [];
      var mergedDel = mergeDeletedIds(decoded.deleted_ids, StorageAdapter.getJson(KEYS.DELETED, []));
      state.deletedIds = mergedDel;
      state.userCards = mergeUserCards(decoded.user_cards, StorageAdapter.getJson(KEYS.USER_CARDS, []), mergedDel);
      state.fsrsStates = mergeStates(decoded.fsrs_states, StorageAdapter.getJson(KEYS.FSRS, {}));
      state.reviewLog = mergeLogs(decoded.review_log, StorageAdapter.getJson(KEYS.LOG, []));

      StorageAdapter.set(KEYS.OWNER_PASS, passphrase);
      StorageAdapter.set(KEYS.MODE, "vault");
      StorageAdapter.setJson(KEYS.USER_CARDS, state.userCards);
      StorageAdapter.setJson(KEYS.DELETED, state.deletedIds);
      StorageAdapter.setJson(KEYS.FSRS, state.fsrsStates);
      StorageAdapter.setJson(KEYS.LOG, state.reviewLog);
      showAppShell();
    } catch (e) {
      if (errEl) errEl.textContent = "Parola hatalı veya veri çözülemedi. (" + (e.message || "Hata") + ")";
      showLockScreen();
    }
  }

  function startGuestMode() {
    state.mode = "guest";
    state.bundleMeta = null;
    state.baseCards = [];
    var saved = StorageAdapter.getJson(KEYS.GUEST_CARDS, null);
    state.userCards = Array.isArray(saved) && saved.length ? saved : GUEST_STARTER_CARDS.slice();
    state.fsrsStates = StorageAdapter.getJson(KEYS.GUEST_FSRS, {});
    state.reviewLog = StorageAdapter.getJson(KEYS.GUEST_LOG, []);
    StorageAdapter.set(KEYS.MODE, "guest");
    showAppShell();
  }

  function showLockScreen() {
    $("app").classList.add("hidden");
    $("lock-screen").classList.remove("hidden");
  }

  function showAppShell() {
    $("lock-screen").classList.add("hidden");
    $("app").classList.remove("hidden");
    var isGuest = state.mode === "guest";
    var gb = $("guest-bar");
    if (gb) gb.classList.toggle("hidden", !isGuest);
    var sv = $("btn-switch-vault");
    if (sv) sv.classList.toggle("hidden", !isGuest);

    if (!isMobileLayout() && StorageAdapter.get(KEYS.SB_COLLAPSED, "0") === "1") {
      $("app").classList.add("sidebar-collapsed");
    }

    rebuildQueue();
    renderSidebarTree();
    switchView("study");
    publishWidgetSnapshot();
  }

  function parseHashParams() {
    var h = (location.hash || "").replace(/^#/, "");
    if (!h) return {};
    var out = {};
    h.split("&").forEach(function (part) {
      var idx = part.indexOf("=");
      if (idx > 0) out[part.slice(0, idx)] = decodeURIComponent(part.slice(idx + 1));
    });
    return out;
  }

  async function resetAppCache() {
    try {
      if ("caches" in window) {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      }
      if ("serviceWorker" in navigator) {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(function (r) { return r.unregister(); }));
      }
    } catch (_) {}
    location.reload();
  }

  function registerSw() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("./sw.js").then(function (reg) {
      reg.addEventListener("updatefound", function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", function () {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            state.swWaiting = nw;
            var ub = $("update-bar");
            if (ub) ub.classList.remove("hidden");
          }
        });
      });
    }).catch(function () {});
  }

  function onClick(id, fn) { var el = $(id); if (el) el.onclick = fn; }
  function onEvt(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }

  function initEvents() {
    onEvt("unlock-form", "submit", function (e) {
      e.preventDefault();
      var pass = ($("pass-input") && $("pass-input").value || "").trim();
      if (pass) unlockVault(pass);
    });
    onClick("guest-start-btn", startGuestMode);
    var goVault = function () { StorageAdapter.remove(KEYS.MODE); showLockScreen(); };
    onClick("btn-switch-vault", goVault);
    onClick("btn-banner-vault", goVault);
    onClick("reset-cache-btn", resetAppCache);

    // Sidebar controls
    onClick("btn-sidebar-toggle", toggleSidebar);
    onClick("btn-sidebar-close", closeDrawer);
    onClick("sidebar-backdrop", closeDrawer);

    document.querySelectorAll(".sb-nav-item[data-view]").forEach(function (btn) {
      btn.onclick = function () {
        if (btn.dataset.view === "study") {
          state.cramMode = null;
          state.activeDeck = "ALL";
          state.activeSubdeck = "ALL";
          rebuildQueue();
        }
        switchView(btn.dataset.view);
        closeDrawerOnMobile();
      };
    });

    onClick("sb-btn-cram", function () { openCramModal(); });
    onClick("sb-reset-deck", function () {
      state.cramMode = null;
      state.activeDeck = "ALL";
      state.activeSubdeck = "ALL";
      rebuildQueue();
      switchView("study");
      closeDrawerOnMobile();
    });
    onEvt("sb-deck-search", "input", function (e) {
      state.sbSearch = e.target.value;
      renderSidebarTree();
    });

    // Settings inside Sidebar
    document.querySelectorAll("[data-set-palette]").forEach(function (btn) {
      btn.onclick = function () {
        StorageAdapter.set(KEYS.PALETTE, btn.dataset.setPalette);
        applyAppearance();
        publishWidgetSnapshot();
        haptic(6);
      };
    });
    document.querySelectorAll("[data-set-theme]").forEach(function (btn) {
      btn.onclick = function () {
        StorageAdapter.set(KEYS.THEME, btn.dataset.setTheme);
        applyAppearance();
        publishWidgetSnapshot();
        haptic(6);
      };
    });
    document.querySelectorAll("[data-set-font]").forEach(function (btn) {
      btn.onclick = function () {
        StorageAdapter.set(KEYS.FONTSIZE, btn.dataset.setFont);
        applyAppearance();
        haptic(6);
      };
    });
    document.querySelectorAll("[data-set-ratemode]").forEach(function (btn) {
      btn.onclick = function () {
        StorageAdapter.set(KEYS.RATE_MODE, btn.dataset.setRatemode);
        applyAppearance();
        if (state.activeView === "study") renderStudy();
        haptic(6);
      };
    });
    document.querySelectorAll("[data-set-newcap]").forEach(function (btn) {
      btn.onclick = function () {
        StorageAdapter.set(KEYS.NEW_CAP, btn.dataset.setNewcap);
        state.extraNewToday = 0;
        applyAppearance();
        rebuildQueue();
        if (state.activeView === "study") renderStudy();
        haptic(6);
      };
    });

    onClick("sb-goal-box", function () {
      var opts = [20, 30, 50, 75];
      var cur = getDailyGoal();
      var next = opts[(opts.indexOf(cur) + 1) % opts.length];
      StorageAdapter.set(KEYS.DAILY_GOAL, String(next));
      updateChrome();
      haptic(6);
      toast("🎯 Günlük hedef " + next + " kart olarak güncellendi");
    });

    onClick("btn-undo", undoLastReview);
    onClick("btn-cloud", function () { closeDrawerOnMobile(); openCloudModal(); });
    onClick("btn-add-card", function () { closeDrawerOnMobile(); openCardModal(null); });
    onClick("btn-widget-setup", function () {
      closeDrawerOnMobile();
      publishWidgetSnapshot();
      if (global.KartWidgetBridge) global.KartWidgetBridge.openModal();
    });

    // Header Scratchpad & Card Popover
    onClick("btn-toggle-pad", function () {
      state.scratchpadOpen = !state.scratchpadOpen;
      renderStudy();
    });
    onClick("btn-card-menu", function (e) {
      e.stopPropagation();
      var pop = $("card-popover");
      if (pop) pop.classList.toggle("hidden");
    });
    document.addEventListener("click", function (e) {
      if (!e.target.closest || !e.target.closest(".more-wrap")) closePopover();
    });

    onClick("pop-flag", function () {
      closePopover();
      toggleFlagCurrentCard();
    });
    onClick("pop-info", function () {
      closePopover();
      openCardInfoModal();
    });
    onClick("pop-edit", function () {
      closePopover();
      var unit = state.queue[state.queueIdx];
      if (unit) openCardModal(unit.card);
    });
    onClick("pop-bury", function () {
      closePopover();
      var unit = state.queue[state.queueIdx];
      if (!unit) return;
      var now = Date.now();
      var st = Object.assign({}, state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now));
      st.buriedUntil = todayStr();
      st.updatedAt = now;
      state.fsrsStates[unit.cardKey] = st;
      saveLocalProgress();
      toast("Kart yarına ertelendi");
      advanceQueue();
    });
    onClick("pop-suspend", function () {
      closePopover();
      var unit = state.queue[state.queueIdx];
      if (!unit) return;
      var now = Date.now();
      var st = Object.assign({}, state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now));
      st.suspended = true;
      st.updatedAt = now;
      state.fsrsStates[unit.cardKey] = st;
      saveLocalProgress();
      toast("Kart askıya alındı");
      advanceQueue();
    });
    onClick("pop-cram", function () { closePopover(); openCramModal(); });

    // Modals
    onClick("cf-cancel-btn", closeCardModal);
    onEvt("card-form", "submit", handleSaveCard);
    onClick("cf-delete-btn", handleDeleteCard);
    onEvt("cf-image-input", "change", function (e) {
      if (e.target.files && e.target.files[0]) handleImageUpload(e.target.files[0]);
    });
    onClick("info-modal-close", function () { var m = $("info-modal"); if (m) m.classList.add("hidden"); });
    onClick("cloud-modal-close", function () { var m = $("cloud-modal"); if (m) m.classList.add("hidden"); });
    onClick("cram-modal-close", function () { var m = $("cram-modal"); if (m) m.classList.add("hidden"); });

    onClick("update-reload-btn", function () {
      if (state.swWaiting) state.swWaiting.postMessage({ type: "SKIP_WAITING" });
      location.reload();
    });

    window.addEventListener("online", function () {
      var ob = $("offline-bar"); if (ob) ob.classList.add("hidden");
      if (hasCloudSync() && StorageAdapter.get(KEYS.PENDING_SYNC, "")) pushCloudBundle(true);
    });
    window.addEventListener("offline", function () { var ob = $("offline-bar"); if (ob) ob.classList.remove("hidden"); });
    if (!navigator.onLine) { var ob0 = $("offline-bar"); if (ob0) ob0.classList.remove("hidden"); }

    document.addEventListener("visibilitychange", async function () {
      if (document.visibilityState !== "visible" || !hasCloudSync()) return;
      var pass = StorageAdapter.get(KEYS.OWNER_PASS, "").trim();
      if (!pass) return;
      var fresh = await pullFreshCloudBundle(pass);
      if (!fresh) return;
      var prevCount = getAllCards().length;
      state.baseCards = Array.isArray(fresh.cards) ? fresh.cards : state.baseCards;
      state.deletedIds = mergeDeletedIds(fresh.deleted_ids, state.deletedIds);
      state.userCards = mergeUserCards(fresh.user_cards, state.userCards, state.deletedIds);
      state.fsrsStates = mergeStates(fresh.fsrs_states, state.fsrsStates);
      state.reviewLog = mergeLogs(fresh.review_log, state.reviewLog);
      StorageAdapter.setJson(KEYS.USER_CARDS, state.userCards);
      StorageAdapter.setJson(KEYS.DELETED, state.deletedIds);
      StorageAdapter.setJson(KEYS.FSRS, state.fsrsStates);
      StorageAdapter.setJson(KEYS.LOG, state.reviewLog);
      if (getAllCards().length !== prevCount) {
        rebuildQueue();
        renderSidebarTree();
        renderCurrentView();
      } else {
        updateChrome();
      }
      publishWidgetSnapshot();
    });

    // Keyboard shortcuts (iPad keyboard / desktop — Anki & Mochi style)
    document.addEventListener("keydown", function (e) {
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      var anyModalOpen = ["card-modal", "info-modal", "cloud-modal", "cram-modal"].some(function (id) {
        var el = $(id);
        return el && !el.classList.contains("hidden");
      });
      if (anyModalOpen) return;

      if (e.key === "/") {
        e.preventDefault();
        openDrawer();
        var s = $("sb-deck-search");
        if (s) { s.focus(); s.select(); }
        return;
      }

      if (state.activeView !== "study") return;
      var keyLow = String(e.key || "").toLowerCase();

      if (keyLow === "z" && state.undoStack.length) {
        e.preventDefault();
        undoLastReview();
      } else if (keyLow === "f") {
        e.preventDefault();
        toggleFlagCurrentCard();
      } else if (keyLow === "h" && !state.revealed) {
        var cur = state.queue[state.queueIdx];
        if (cur && cur.card && cur.card.hint && !state.hintOpen) {
          e.preventDefault();
          state.hintOpen = true;
          renderStudy();
        }
      } else if (e.code === "Space" || e.key === "Enter") {
        e.preventDefault();
        if (!state.revealed) {
          state.revealed = true;
          renderStudy();
        } else if (e.code === "Space") {
          rateCurrentCard(3);
        }
      } else if (state.revealed && ["1", "2", "3", "4"].indexOf(e.key) !== -1) {
        e.preventDefault();
        var num = Number(e.key);
        if (getRateMode() === "2") rateCurrentCard(num === 1 ? 1 : 3);
        else rateCurrentCard(num);
      }
    });
  }

  async function boot() {
    try {
      applyAppearance();
      initEvents();
      registerSw();

      var hash = parseHashParams();
      if (hash.t) StorageAdapter.set(KEYS.GH_TOKEN, hash.t);
      if (hash.k) {
        history.replaceState(null, "", location.pathname + location.search);
        await unlockVault(hash.k);
        return;
      }

      var savedMode = StorageAdapter.get(KEYS.MODE, "");
      var savedPass = StorageAdapter.get(KEYS.OWNER_PASS, "");
      if (savedMode === "guest") startGuestMode();
      else if (savedPass) await unlockVault(savedPass);
      else showLockScreen();
    } catch (err) {
      showLockScreen();
      var errEl = $("lock-err");
      if (errEl) errEl.textContent = "Başlatma hatası: " + (err && err.message ? err.message : "Önbelleği sıfırlayın.");
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})(window);
