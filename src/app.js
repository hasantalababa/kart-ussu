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
      } catch (_) {
        return fallback;
      }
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
        if (!raw) return fallback;
        return JSON.parse(raw);
      } catch (_) {
        return fallback;
      }
    },
    setJson: function (key, obj) {
      try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {}
    }
  };

  var KEYS = {
    OWNER_PASS: "ku_owner_pass_v1",
    GH_TOKEN: "ku_gh_token_v1",
    MODE: "ku_mode_v1",           // "vault" | "guest"
    PALETTE: "ku_palette_v1",     // "editorial" | "ikon"
    THEME: "ku_theme_v1",         // "light" | "dark"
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
      front: "Ökaryot hücrelerde oksijenli solunumun Krebs döngüsü {{c1::mitokondri matriksinde}} gerçekleşir.",
      back: "Glikoliz sitoplazmada, Krebs döngüsü mitokondri matriksinde, ETS ise kristada gerçekleşir.",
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
      front: "mitigate\n\nÖrnek: Early intervention can mitigate long-term risks.",
      back: "Hafifletmek, azaltmak.\nZıt anlamı: exacerbate (kötüleştirmek).\nEş anlamı: alleviate, ease.",
      trap: "Çift yönlü kart: Bir sonraki tekrarda Türkçe anlamdan İngilizce kelimeyi de sorabilir.",
      hint: "alleviate / lessen",
      tags: ["ornek", "ingilizce"],
      source: "Kart Üssü Misafir Başlangıç",
      created_at: "2026-12-25"
    }
  ];

  /* =========================================================================
   * Application State
   * ========================================================================= */
  var state = {
    mode: "vault",            // "vault" | "guest"
    bundleMeta: null,         // decoded bundle metadata (cloud_sync, build_id, updated_at)
    baseCards: [],            // cards from encrypted vault bundle
    userCards: [],            // cards added/edited in app
    deletedIds: [],           // deleted card ids
    fsrsStates: {},           // cardKey -> FSRS state
    reviewLog: [],            // [{ ts, date, cardId, rating, ms }]
    activeTab: "study",       // "decks" | "study" | "stats"
    activeDeck: "ALL",
    activeSubdeck: "ALL",
    activeTag: "ALL",
    deckSearch: "",
    expandedDecks: {},
    cramMode: null,           // null | { title, cardIds, idx }
    queue: [],                // array of { card, cardKey, reverseSide }
    queueIdx: 0,
    revealed: false,
    cardShownAt: 0,
    scratchpadOpen: false,
    typeinResult: null,
    occlusionRevealed: {},
    editingImage: "",
    editingOcclusions: [],
    syncTimer: null,
    swWaiting: null
  };

  /* =========================================================================
   * Helpers
   * ========================================================================= */
  function $(id) { return document.getElementById(id); }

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

  function toast(msg) {
    var el = $("ku-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "ku-toast";
      el.style.cssText = "position:fixed;left:50%;bottom:84px;transform:translateX(-50%);background:var(--nav-bg);color:#fff;padding:9px 16px;border-radius:999px;font-size:12.5px;font-weight:600;z-index:200;box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity 0.2s ease;max-width:90vw;text-align:center;";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.opacity = "0"; }, 2400);
  }

  /* =========================================================================
   * Web Crypto (AES-256-GCM + PBKDF2-SHA256 + gzip v2 — matches sync_kart.mjs)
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
   * Theme & Palette (ONLY Editoryal Kâğıt & İkon — Light default!)
   * ========================================================================= */
  function applyTheme() {
    var palette = StorageAdapter.get(KEYS.PALETTE, "editorial");
    if (palette !== "editorial" && palette !== "ikon") palette = "editorial";
    var theme = StorageAdapter.get(KEYS.THEME, "light");
    if (theme !== "light" && theme !== "dark") theme = "light";
    document.documentElement.dataset.palette = palette;
    document.documentElement.dataset.theme = theme;
    var meta = $("meta-theme-color");
    if (meta) {
      if (palette === "editorial") meta.content = theme === "dark" ? "#171412" : "#EFE8DB";
      else meta.content = theme === "dark" ? "#10131A" : "#F6F8FC";
    }
    var pBtn = $("btn-palette");
    if (pBtn) {
      pBtn.title = palette === "editorial" ? "Tema: Editoryal Kâğıt (İkon'a geç)" : "Tema: İkon (Editoryal'a geç)";
      pBtn.textContent = palette === "editorial" ? "📜" : "✦";
    }
    var tBtn = $("btn-theme");
    if (tBtn) {
      tBtn.textContent = theme === "dark" ? "☀" : "☾";
      tBtn.title = theme === "dark" ? "Açık Moda Geç" : "Koyu Moda Geç";
    }
  }

  function togglePalette() {
    var cur = StorageAdapter.get(KEYS.PALETTE, "editorial");
    var next = cur === "editorial" ? "ikon" : "editorial";
    StorageAdapter.set(KEYS.PALETTE, next);
    applyTheme();
    haptic(6);
    toast(next === "editorial" ? "Tema: Editoryal Kâğıt" : "Tema: ✦ İkon");
  }

  function toggleTheme() {
    var cur = StorageAdapter.get(KEYS.THEME, "light");
    var next = cur === "light" ? "dark" : "light";
    StorageAdapter.set(KEYS.THEME, next);
    applyTheme();
    haptic(6);
  }

  /* =========================================================================
   * Card Collection & Persistence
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
      return;
    }
    StorageAdapter.setJson(KEYS.FSRS, state.fsrsStates);
    StorageAdapter.setJson(KEYS.LOG, state.reviewLog);
    StorageAdapter.setJson(KEYS.USER_CARDS, state.userCards);
    StorageAdapter.setJson(KEYS.DELETED, state.deletedIds);
    scheduleCloudPush();
  }

  function mergeStates(remoteStates, localStates) {
    var merged = Object.assign({}, remoteStates || {});
    var keys = Object.keys(localStates || {});
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var l = localStates[k];
      var r = merged[k];
      if (!r || (l && (l.lastReview || 0) >= (r.lastReview || 0))) {
        merged[k] = l;
      }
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
        if (!seen.has(sig)) {
          seen.add(sig);
          all.push(e);
        }
      }
    };
    push(remoteLog);
    push(localLog);
    all.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    if (all.length > 5000) all = all.slice(all.length - 5000);
    return all;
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

  function updateHeaderPills() {
    var cards = getAllCards();
    var due = getDueCount(cards);
    var streak = computeStreak(state.reviewLog);
    var sp = $("streak-pill");
    var dp = $("due-pill");
    var sub = $("app-subtitle");
    if (sp) sp.textContent = "🔥 " + streak;
    if (dp) dp.textContent = "✦ " + due;
    if (sub) {
      if (state.cramMode) {
        sub.textContent = "⚡ " + state.cramMode.title;
      } else if (state.activeDeck !== "ALL") {
        sub.textContent = state.activeDeck + (state.activeSubdeck !== "ALL" ? " · " + state.activeSubdeck : "");
      } else {
        sub.textContent = cards.length + " kart · FSRS-5 çevrimdışı";
      }
    }
  }

  /* =========================================================================
   * Queue Builder
   * ========================================================================= */
  function rebuildQueue() {
    var now = Date.now();
    var allCards = getAllCards();

    if (state.cramMode) {
      var idSet = new Set(state.cramMode.cardIds);
      var cramCards = allCards.filter(function (c) { return idSet.has(c.id); });
      state.queue = cramCards.map(function (c) {
        return { card: c, cardKey: c.id, reverseSide: false };
      });
      state.queueIdx = 0;
      state.revealed = false;
      state.typeinResult = null;
      state.occlusionRevealed = {};
      return;
    }

    var filtered = allCards.filter(function (c) {
      if (state.activeDeck !== "ALL" && c.deck !== state.activeDeck) return false;
      if (state.activeSubdeck !== "ALL" && (c.subdeck || "Genel") !== state.activeSubdeck) return false;
      if (state.activeTag !== "ALL" && (!Array.isArray(c.tags) || c.tags.indexOf(state.activeTag) === -1)) return false;
      return true;
    });

    var units = getReviewUnits(filtered);
    var dueReview = [];
    var dueNew = [];

    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      var st = state.fsrsStates[u.cardKey];
      if (!st) {
        dueNew.push(u);
      } else if (FSRS.isDue(st, now)) {
        if (st.state === 0) dueNew.push(u);
        else dueReview.push({ unit: u, due: st.due || 0 });
      }
    }

    dueReview.sort(function (a, b) { return a.due - b.due; });
    state.queue = dueReview.map(function (x) { return x.unit; }).concat(dueNew);
    state.queueIdx = 0;
    state.revealed = false;
    state.typeinResult = null;
    state.occlusionRevealed = {};
    state.cardShownAt = Date.now();
  }

  /* =========================================================================
   * Study View Renderer
   * ========================================================================= */
  function renderStudy() {
    var box = $("view-study");
    if (!box) return;
    updateHeaderPills();

    var allCards = getAllCards();
    var deckNames = Array.from(new Set(allCards.map(function (c) { return c.deck; }))).sort();

    // Filter bar
    var filterHtml = '<div class="card" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
        '<div style="font-size:12px;font-weight:700;color:var(--muted);">' +
          (state.cramMode ? ('⚡ Özel Tekrar: ' + escHtml(state.cramMode.title)) : ('Aktif Kuyruk: <b class="num" style="color:var(--fg);">' + state.queue.length + '</b> kart')) +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          (state.cramMode
            ? '<button type="button" class="mini-action" id="btn-exit-cram">✕ Normal FSRS\'ye Dön</button>'
            : '<button type="button" class="mini-action" id="btn-open-cram">⚡ Özel Tekrar</button>') +
          '<button type="button" class="mini-action" id="btn-toggle-pad">' + (state.scratchpadOpen ? '✏️ Karalamayı Gizle' : '✏️ Karalama') + '</button>' +
        '</div>' +
      '</div>' +
      (!state.cramMode ? (
        '<div class="chip-row" style="overflow-x:auto;flex-wrap:nowrap;padding-bottom:2px;">' +
          '<button type="button" class="chip-btn study-deck-chip" data-deck="ALL" data-active="' + (state.activeDeck === "ALL") + '">Tümü</button>' +
          deckNames.map(function (d) {
            return '<button type="button" class="chip-btn study-deck-chip" data-deck="' + escHtml(d) + '" data-active="' + (state.activeDeck === d) + '">' + escHtml(d) + '</button>';
          }).join("") +
        '</div>'
      ) : '') +
    '</div>';

    if (!state.queue.length || state.queueIdx >= state.queue.length) {
      box.innerHTML = filterHtml +
        '<div class="card" style="text-align:center;padding:34px 20px;">' +
          '<div style="font-size:32px;margin-bottom:8px;">✦</div>' +
          '<h2 class="section-title serif">Bugünün tekrarları tamamlandı</h2>' +
          '<p class="section-sub" style="margin:6px auto 16px;max-width:360px;">Vadesi gelen kart kalmadı. İstersen Özel Tekrar (Kram) ile zorlandığın etiketleri çalışabilir veya yeni kart ekleyebilirsin.</p>' +
          '<div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="btn-primary" id="btn-empty-cram">⚡ Özel Tekrar Başlat</button>' +
            '<button type="button" class="btn-secondary" id="btn-empty-decks">📚 Destelere Bak</button>' +
          '</div>' +
        '</div>';
      bindStudyToolbar();
      var ec = $("btn-empty-cram");
      if (ec) ec.onclick = openCramModal;
      var ed = $("btn-empty-decks");
      if (ed) ed.onclick = function () { switchTab("decks"); };
      return;
    }

    var unit = state.queue[state.queueIdx];
    var card = unit.card;
    var now = Date.now();
    var fsrsSt = state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now);
    var previews = FSRS.previewRatings(fsrsSt, now);
    var pct = Math.round(((state.queueIdx + 1) / state.queue.length) * 100);

    var isReverse = unit.reverseSide;
    var promptText = isReverse ? card.back : card.front;
    var answerText = isReverse ? card.front : card.back;
    var promptRtl = card.rtl && !isReverse;
    var answerRtl = card.rtl && isReverse;

    var promptRendered = "";
    if (card.type === "cloze") {
      promptRendered = FSRS.renderCloze(card.front, state.revealed, escHtml).replace(/\n/g, "<br>");
    } else {
      promptRendered = nl2br(promptText);
    }

    var svgFront = safeSvg(card.svg);
    var svgBack = safeSvg(card.svg_back);

    // Image / Occlusion rendering
    var mediaHtml = "";
    if (card.image) {
      var occs = Array.isArray(card.occlusions) ? card.occlusions : [];
      mediaHtml = '<div class="occlusion-stage" style="margin:10px 0;">' +
        '<img src="' + escHtml(card.image) + '" alt="' + escHtml(card.title || "Kart görseli") + '" />' +
        occs.map(function (o, idx) {
          var isRev = state.revealed || state.occlusionRevealed[idx];
          return '<div class="occlusion-box' + (isRev ? ' revealed' : '') + '" data-occ="' + idx + '" style="left:' + o.x + '%;top:' + o.y + '%;width:' + o.w + '%;height:' + o.h + '%;">' + (isRev ? '' : (idx + 1)) + '</div>';
        }).join("") +
      '</div>';
    } else if (svgFront) {
      mediaHtml = '<div class="surface-box" style="padding:10px;margin:10px 0;display:flex;justify-content:center;overflow-x:auto;">' + svgFront + '</div>';
    }

    // Type-in input
    var typeinHtml = "";
    if (card.type === "typein" && !state.revealed) {
      typeinHtml = '<div style="margin-top:10px;display:flex;gap:8px;">' +
        '<input id="study-typein-input" class="f-input typein-input" type="text" placeholder="Cevabını buraya yaz ve Enter\'a bas..." autocomplete="off" />' +
        '<button type="button" id="btn-check-typein" class="btn-primary" style="white-space:nowrap;">Kontrol Et</button>' +
      '</div>';
    } else if (card.type === "typein" && state.revealed && state.typeinResult) {
      typeinHtml = '<div class="typein-diff" style="margin-bottom:10px;">' +
        '<div style="font-size:11.5px;font-weight:700;margin-bottom:4px;color:' + (state.typeinResult.exact ? 'var(--emerald)' : 'var(--terra)') + ';">' +
          (state.typeinResult.exact ? '✓ Tam Doğru!' : ('Benzerlik: %' + Math.round(state.typeinResult.similarity * 100))) +
        '</div>' +
        '<div>' + state.typeinResult.htmlDiff + '</div>' +
      '</div>';
    }

    var typeLabelMap = {
      basic: "Temel",
      cloze: "Boşluk (Cloze)",
      reversed: isReverse ? "Çift Yönlü (Ters)" : "Çift Yönlü",
      typein: "Yazarak",
      occlusion: "Görsel Gizleme"
    };

    var answerHtml = "";
    if (!state.revealed) {
      answerHtml = '<button type="button" id="btn-reveal" class="btn-primary" style="width:100%;padding:13px 16px;font-size:14.5px;">👁 Cevabı &amp; Tuzağı Göster</button>';
    } else {
      answerHtml = '<div class="study-answer">' +
        typeinHtml +
        (answerText ? (
          '<div class="surface-box' + (answerRtl ? ' rtl-arabic' : '') + '" style="padding:14px;">' +
            '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--emerald);margin-bottom:5px;direction:ltr;text-align:left;">Cevap &amp; Açıklama</div>' +
            '<div style="line-height:1.65;">' + nl2br(answerText) + '</div>' +
          '</div>'
        ) : '') +
        (svgBack ? '<div class="surface-box" style="padding:10px;display:flex;justify-content:center;overflow-x:auto;">' + svgBack + '</div>' : '') +
        (card.trap ? (
          '<div class="trap-box">' +
            '<div class="trap-box-title">⚠ Dikkat / ÖSYM Tuzağı</div>' +
            '<div>' + nl2br(card.trap) + '</div>' +
          '</div>'
        ) : '') +
        (card.hint ? '<div class="surface-box" style="padding:10px 12px;font-size:12.5px;"><b>💡 Kodlama / İpucu:</b> ' + escHtml(card.hint) + '</div>' : '') +
        (card.drive_url ? '<a class="mini-action" style="text-decoration:none;width:fit-content;" href="' + escHtml(card.drive_url) + '" target="_blank" rel="noopener noreferrer">📸 Orijinal Soru Fotoğrafı (Drive) ↗</a>' : '') +
        '<div class="fsrs-grid">' +
          [1, 2, 3, 4].map(function (r) {
            var p = previews[r];
            return '<button type="button" class="rate-' + r + ' fsrs-rate-btn" data-rating="' + r + '">' +
              '<div>' + escHtml(p.label) + '</div>' +
              '<div class="rate-sub num">' + (state.cramMode ? 'Kram' : escHtml(p.intervalText)) + '</div>' +
            '</button>';
          }).join("") +
        '</div>' +
      '</div>';
    }

    var tagsHtml = (Array.isArray(card.tags) ? card.tags : []).slice(0, 4).map(function (t) {
      return '<span class="tag">#' + escHtml(t) + '</span>';
    }).join("");

    box.innerHTML = filterHtml +
      '<div class="study-shell">' +
        '<div class="study-progress-track"><div class="study-progress-fill" style="width:' + pct + '%;"></div></div>' +
        '<article class="card study-card">' +
          '<div class="study-meta">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' +
              '<span class="tag accent">' + escHtml(card.deck) + '</span>' +
              (card.subdeck ? '<span class="tag">' + escHtml(card.subdeck) + '</span>' : '') +
              '<span class="tag gold">' + escHtml(typeLabelMap[card.type] || card.type) + '</span>' +
              (fsrsSt.leech ? '<span class="tag terra">⚠ Sülük (' + fsrsSt.lapses + ')</span>' : '') +
            '</div>' +
            '<span class="num" style="font-size:12px;color:var(--muted);font-weight:700;">' + (state.queueIdx + 1) + ' / ' + state.queue.length + '</span>' +
          '</div>' +

          (card.title ? '<h2 class="section-title serif" style="margin:2px 0 0;">' + escHtml(card.title) + '</h2>' : '') +

          mediaHtml +

          '<div class="study-prompt surface-box' + (promptRtl ? ' rtl-arabic' : '') + '" style="padding:15px;">' +
            promptRendered +
          '</div>' +

          (!state.revealed ? typeinHtml : '') +

          (state.scratchpadOpen ? '<div id="scratchpad-host" class="scratchpad-wrap"></div>' : '') +

          answerHtml +

          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:10px;margin-top:4px;">' +
            '<div style="display:flex;gap:5px;flex-wrap:wrap;">' + tagsHtml + '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="mini-action" id="btn-bury-card" title="Yarına ertele">↷ Yarına Göm</button>' +
              '<button type="button" class="mini-action" id="btn-suspend-card" title="Askıya al">⏸ Askıya Al</button>' +
              '<button type="button" class="mini-action" id="btn-edit-card">✎ Düzenle</button>' +
            '</div>' +
          '</div>' +
        '</article>' +
      '</div>';

    bindStudyToolbar();

    if (state.scratchpadOpen && global.KartScratchpad && $("scratchpad-host")) {
      global.KartScratchpad.mount($("scratchpad-host"));
    }

    var revBtn = $("btn-reveal");
    if (revBtn) {
      revBtn.onclick = function () {
        state.revealed = true;
        haptic(6);
        renderStudy();
      };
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
      el.onclick = function () {
        var idx = Number(el.dataset.occ);
        state.occlusionRevealed[idx] = !state.occlusionRevealed[idx];
        el.classList.toggle("revealed", Boolean(state.occlusionRevealed[idx]));
        el.textContent = state.occlusionRevealed[idx] ? "" : String(idx + 1);
      };
    });

    box.querySelectorAll(".fsrs-rate-btn").forEach(function (btn) {
      btn.onclick = function () {
        rateCurrentCard(Number(btn.dataset.rating));
      };
    });

    var buryBtn = $("btn-bury-card");
    if (buryBtn) {
      buryBtn.onclick = function () {
        var st = Object.assign({}, state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(Date.now()));
        st.buriedUntil = todayStr();
        state.fsrsStates[unit.cardKey] = st;
        saveLocalProgress();
        toast("Kart yarına ertelendi");
        advanceQueue();
      };
    }

    var suspBtn = $("btn-suspend-card");
    if (suspBtn) {
      suspBtn.onclick = function () {
        var st = Object.assign({}, state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(Date.now()));
        st.suspended = true;
        state.fsrsStates[unit.cardKey] = st;
        saveLocalProgress();
        toast("Kart askıya alındı (İstatistik'ten açılabilir)");
        advanceQueue();
      };
    }

    var editBtn = $("btn-edit-card");
    if (editBtn) editBtn.onclick = function () { openCardModal(card); };
  }

  function bindStudyToolbar() {
    var box = $("view-study");
    if (!box) return;
    var oc = $("btn-open-cram");
    if (oc) oc.onclick = openCramModal;
    var ec = $("btn-exit-cram");
    if (ec) ec.onclick = function () {
      state.cramMode = null;
      rebuildQueue();
      renderStudy();
    };
    var tp = $("btn-toggle-pad");
    if (tp) tp.onclick = function () {
      state.scratchpadOpen = !state.scratchpadOpen;
      renderStudy();
    };
    box.querySelectorAll(".study-deck-chip").forEach(function (btn) {
      btn.onclick = function () {
        state.activeDeck = btn.dataset.deck;
        state.activeSubdeck = "ALL";
        state.activeTag = "ALL";
        rebuildQueue();
        renderStudy();
      };
    });
  }

  function rateCurrentCard(rating) {
    var unit = state.queue[state.queueIdx];
    if (!unit) return;
    haptic(rating === 1 ? 14 : 8);

    if (!state.cramMode) {
      var now = Date.now();
      var prev = state.fsrsStates[unit.cardKey] || FSRS.createEmptyState(now);
      var res = FSRS.review(prev, rating, now);
      state.fsrsStates[unit.cardKey] = res.state;
      state.reviewLog.push({
        ts: now,
        date: FSRS.todayYmd(now),
        cardId: unit.cardKey,
        rating: rating,
        ms: Math.min(300000, Math.max(500, now - (state.cardShownAt || now)))
      });
      if (res.state.leech && !prev.leech) {
        toast("⚠ Sülük uyarısı: Bu kart 6 kez yanıldı, tuzağını gözden geçir!");
      }
      saveLocalProgress();

      // Re-insert "Tekrar (1)" card a few slots later in the same session
      if (rating === 1) {
        var pos = Math.min(state.queue.length, state.queueIdx + 4);
        state.queue.splice(pos, 0, unit);
      }
    }
    advanceQueue();
  }

  function advanceQueue() {
    state.queueIdx++;
    state.revealed = false;
    state.typeinResult = null;
    state.occlusionRevealed = {};
    state.cardShownAt = Date.now();
    if (global.KartScratchpad) global.KartScratchpad.clear();
    renderStudy();
  }

  /* =========================================================================
   * Decks View Renderer (Hierarchical Deck -> Subdeck + SVG Progress Rings)
   * ========================================================================= */
  function renderDecks() {
    var box = $("view-decks");
    if (!box) return;
    updateHeaderPills();

    var allCards = getAllCards();
    var now = Date.now();
    var q = (state.deckSearch || "").trim().toLowerCase();

    var matched = allCards.filter(function (c) {
      if (!q) return true;
      var hay = (c.deck + " " + (c.subdeck || "") + " " + (c.title || "") + " " + (c.front || "") + " " + (c.tags || []).join(" ")).toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    // Group by deck -> subdeck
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
      var isDue = FSRS.isDue(st, now);
      var isMat = FSRS.isMature(st);

      dk.total++; sd.total++;
      if (isDue) { dk.due++; sd.due++; }
      if (isMat) { dk.mature++; sd.mature++; }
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

      var subHtml = "";
      if (expanded) {
        subHtml = subs.map(function (sd) {
          return '<div class="deck-row is-subdeck">' +
            '<div style="min-width:0;flex:1;">' +
              '<div class="deck-title" style="font-size:13.5px;">' + escHtml(sd.name) + '</div>' +
              '<div class="deck-sub">' + sd.total + ' kart · ' + sd.mature + ' olgun</div>' +
            '</div>' +
            '<div class="deck-counts">' +
              '<span class="tag ' + (sd.due ? 'accent' : 'emerald') + ' num">' + (sd.due ? (sd.due + ' bekliyor') : '✓ Güncel') + '</span>' +
              '<button type="button" class="mini-action start-subdeck-btn" data-deck="' + escHtml(dk.name) + '" data-sub="' + escHtml(sd.name) + '">Çalış ›</button>' +
            '</div>' +
          '</div>';
        }).join("");
      }

      return '<div class="deck-row">' +
        '<div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;cursor:pointer;" class="toggle-deck-expand" data-deck="' + escHtml(dk.name) + '">' +
          '<svg width="40" height="40" viewBox="0 0 40 40" style="flex-shrink:0;">' +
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
          '<button type="button" class="btn-primary start-deck-btn" style="padding:7px 12px;font-size:12.5px;" data-deck="' + escHtml(dk.name) + '">Çalış</button>' +
        '</div>' +
      '</div>' + subHtml;
    }).join("");

    var topTags = Array.from(allTags).slice(0, 10);
    var resultsHtml = rowsHtml || '<div class="card" style="text-align:center;color:var(--muted);">Eşleşen deste bulunamadı.</div>';

    var existingList = $("decks-results-list");
    if (existingList && $("deck-search-input")) {
      existingList.innerHTML = resultsHtml;
      bindDeckRows(box, allCards);
      return;
    }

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
    if (srch) {
      srch.oninput = function () {
        state.deckSearch = srch.value;
        renderDecks();
      };
    }
    var dc = $("btn-decks-cram");
    if (dc) dc.onclick = openCramModal;

    box.querySelectorAll(".tag-study-chip").forEach(function (btn) {
      btn.onclick = function () {
        var tag = btn.dataset.tag;
        var ids = allCards.filter(function (c) { return (c.tags || []).indexOf(tag) !== -1; }).map(function (c) { return c.id; });
        if (!ids.length) return;
        state.cramMode = { title: "#" + tag + " (" + ids.length + " kart)", cardIds: ids };
        rebuildQueue();
        switchTab("study");
      };
    });

    bindDeckRows(box, allCards);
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
        switchTab("study");
      };
    });

    box.querySelectorAll(".start-subdeck-btn").forEach(function (btn) {
      btn.onclick = function () {
        state.cramMode = null;
        state.activeDeck = btn.dataset.deck;
        state.activeSubdeck = btn.dataset.sub;
        state.activeTag = "ALL";
        rebuildQueue();
        switchTab("study");
      };
    });
  }

  /* =========================================================================
   * Stats View Delegation
   * ========================================================================= */
  function renderStats() {
    var box = $("view-stats");
    if (!box || !global.KartStats) return;
    updateHeaderPills();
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
        switchTab("study");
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
        var tsv = FSRS.exportTsv(allCards);
        downloadBlob(tsv, "kart-ussu-anki-" + todayStr() + ".tsv", "text/tab-separated-values;charset=utf-8");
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
        }).catch(function () {
          prompt("Sohbete kopyala:", summary);
        });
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
   * Add / Edit Card Modal + Image Occlusion Box Editor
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
    if (!state.editingImage) {
      host.innerHTML = "";
      return;
    }
    host.innerHTML =
      '<div style="font-size:11.5px;color:var(--muted);margin:6px 0;">Görsel üzerinde gizlemek istediğin yere tıkla/sürükle (kutu ekler); kutuya tıklayıp silebilirsin.</div>' +
      '<div id="occ-draw-stage" class="occlusion-stage" style="cursor:crosshair;">' +
        '<img src="' + escHtml(state.editingImage) + '" alt="Önizleme" />' +
        state.editingOcclusions.map(function (o, idx) {
          return '<div class="occlusion-box" data-del-occ="' + idx + '" style="left:' + o.x + '%;top:' + o.y + '%;width:' + o.w + '%;height:' + o.h + '%;">' + (idx + 1) + ' ✕</div>';
        }).join("") +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:6px;">' +
        '<button type="button" id="btn-clear-img" class="mini-action">Görseli Kaldır</button>' +
      '</div>';

    var clr = $("btn-clear-img");
    if (clr) clr.onclick = function () {
      state.editingImage = "";
      state.editingOcclusions = [];
      renderOcclusionEditor();
    };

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
        var c2 = canvas.getContext("2d");
        c2.drawImage(img, 0, 0, canvas.width, canvas.height);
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
    var trap = ($("cf-trap").value || "").trim();
    var tags = ($("cf-tags").value || "").split(",").map(function (s) { return s.trim().replace(/^#/, ""); }).filter(Boolean);

    if (!front && !state.editingImage) {
      toast("Ön yüz metni veya görsel gerekli.");
      return;
    }

    var newCard = {
      id: id, deck: deck, subdeck: subdeck, type: type, rtl: rtl,
      title: title, front: front, back: back, trap: trap, hint: "",
      tags: tags, source: "Uygulama İçi", drive_url: "", created_at: todayStr()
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
    renderCurrentTab();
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
    renderCurrentTab();
    toast("Kart silindi");
  }

  /* =========================================================================
   * Filtered / Cram Modal
   * ========================================================================= */
  function openCramModal() {
    var modal = $("cram-modal");
    var body = $("cram-modal-body");
    if (!modal || !body) return;
    var allCards = getAllCards();
    var decks = Array.from(new Set(allCards.map(function (c) { return c.deck; }))).sort();
    var tags = Array.from(new Set(allCards.reduce(function (acc, c) { return acc.concat(c.tags || []); }, []))).sort();
    var leeches = allCards.filter(function (c) {
      var st = state.fsrsStates[c.id];
      return st && (st.leech || (st.lapses || 0) >= 3);
    });

    body.innerHTML =
      '<div class="surface-box" style="padding:12px;">' +
        '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Hızlı Özel Seçimler</div>' +
        '<div class="chip-row">' +
          '<button type="button" class="chip-btn cram-pick" data-kind="all">Tüm Kartlar Karışık (' + allCards.length + ')</button>' +
          '<button type="button" class="chip-btn cram-pick" data-kind="visual">Görselli Kartlar</button>' +
          '<button type="button" class="chip-btn cram-pick" data-kind="leech">Zorlananlar / Sülükler (' + leeches.length + ')</button>' +
        '</div>' +
      '</div>' +
      '<div class="surface-box" style="padding:12px;">' +
        '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Desteye Göre Serbest Tekrar</div>' +
        '<div class="chip-row">' +
          decks.map(function (d) {
            return '<button type="button" class="chip-btn cram-pick" data-kind="deck" data-val="' + escHtml(d) + '">' + escHtml(d) + '</button>';
          }).join("") +
        '</div>' +
      '</div>' +
      (tags.length ? (
        '<div class="surface-box" style="padding:12px;">' +
          '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Etikete Göre</div>' +
          '<div class="chip-row">' +
            tags.slice(0, 16).map(function (t) {
              return '<button type="button" class="chip-btn cram-pick" data-kind="tag" data-val="' + escHtml(t) + '">#' + escHtml(t) + '</button>';
            }).join("") +
          '</div>' +
        '</div>'
      ) : '');

    body.querySelectorAll(".cram-pick").forEach(function (btn) {
      btn.onclick = function () {
        var kind = btn.dataset.kind;
        var val = btn.dataset.val || "";
        var picked = [];
        var title = "";
        if (kind === "all") {
          picked = allCards.slice();
          title = "Tüm Kartlar";
        } else if (kind === "visual") {
          picked = allCards.filter(function (c) { return Boolean(c.svg || c.image); });
          title = "Görselli Kartlar";
        } else if (kind === "leech") {
          picked = leeches.slice();
          title = "Zorlananlar";
        } else if (kind === "deck") {
          picked = allCards.filter(function (c) { return c.deck === val; });
          title = val;
        } else if (kind === "tag") {
          picked = allCards.filter(function (c) { return (c.tags || []).indexOf(val) !== -1; });
          title = "#" + val;
        }
        if (!picked.length) { toast("Bu filtrede kart bulunamadı."); return; }
        // Shuffle
        for (var i = picked.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = picked[i]; picked[i] = picked[j]; picked[j] = tmp;
        }
        state.cramMode = { title: title + " (" + picked.length + ")", cardIds: picked.map(function (c) { return c.id; }) };
        modal.classList.add("hidden");
        rebuildQueue();
        switchTab("study");
      };
    });

    modal.classList.remove("hidden");
  }

  /* =========================================================================
   * Cloud Sync (Zero-cost GitHub Contents API — Encrypted data.enc.json)
   * ========================================================================= */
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
    if (!token || !pass) return;
    try {
      var res = await fetch("https://api.github.com/repos/" + repo + "/contents/data.enc.json", {
        headers: { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json" },
        cache: "no-store"
      });
      if (!res.ok) throw new Error("GitHub okuma hatası (" + res.status + ")");
      var meta = await res.json();
      var remoteRaw = JSON.parse(atob(meta.content.replace(/\n/g, "")));
      var remoteDec = await decryptBundle(remoteRaw, pass);

      remoteDec.fsrs_states = mergeStates(remoteDec.fsrs_states, state.fsrsStates);
      remoteDec.review_log = mergeLogs(remoteDec.review_log, state.reviewLog);
      remoteDec.user_cards = state.userCards;
      remoteDec.deleted_ids = state.deletedIds;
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
          message: "sync: Kart Üssü FSRS ilerlemesi (" + todayStr() + ")",
          content: contentB64,
          sha: meta.sha
        })
      });
      if (!putRes.ok) throw new Error("GitHub yazma hatası (" + putRes.status + ")");
      state.fsrsStates = remoteDec.fsrs_states;
      state.reviewLog = remoteDec.review_log;
      StorageAdapter.remove(KEYS.PENDING_SYNC);
      if (!silent) toast("☁️ Bulut senkronu tamamlandı");
    } catch (err) {
      if (!silent) throw err;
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
      $("btn-disconnect-cloud").onclick = function () {
        StorageAdapter.remove(KEYS.GH_TOKEN);
        openCloudModal();
      };
    } else {
      body.innerHTML =
        '<div class="surface-box" style="padding:14px;font-size:12.5px;line-height:1.55;">' +
          '<b>1 dakikada $0 şifreli iPad ↔ Samsung senkronu:</b><br>' +
          'GitHub\'da <code>' + escHtml(repo) + '</code> için <b>Contents: Read &amp; Write</b> izinli Fine-grained PAT üretip aşağı yapıştır.' +
        '</div>' +
        '<div class="f-group">' +
          '<label class="f-label" for="ku-pat-input">GitHub Token (yalnız bu cihazda saklanır)</label>' +
          '<input id="ku-pat-input" class="f-input" type="password" placeholder="github_pat_..." autocomplete="off" />' +
        '</div>' +
        '<button type="button" id="btn-save-pat" class="btn-primary">Test Et &amp; Bağla</button>';
      $("btn-save-pat").onclick = async function () {
        var tok = ($("ku-pat-input").value || "").trim();
        if (!tok) return;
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
   * 3-Tab Draggable Glass Capsule Bottom Navigation
   * ========================================================================= */
  var TABS = ["decks", "study", "stats"];

  function updateNavPill() {
    var nav = $("bottom-nav");
    if (!nav) return;
    var pill = nav.querySelector(".nav-pill");
    var activeBtn = nav.querySelector('.nav-tab[data-tab="' + state.activeTab + '"]');
    if (!pill || !activeBtn) return;
    pill.style.width = activeBtn.offsetWidth + "px";
    pill.style.transform = "translateX(" + (activeBtn.offsetLeft - 6) + "px)";
  }

  function switchTab(tab) {
    if (TABS.indexOf(tab) === -1) return;
    state.activeTab = tab;
    haptic(6);
    TABS.forEach(function (t) {
      var view = $("view-" + t);
      if (view) view.classList.toggle("hidden", t !== tab);
      var btn = document.querySelector('#bottom-nav .nav-tab[data-tab="' + t + '"]');
      if (btn) btn.dataset.active = String(t === tab);
    });
    updateNavPill();
    renderCurrentTab();
  }

  function renderCurrentTab() {
    if (state.activeTab === "study") renderStudy();
    else if (state.activeTab === "decks") renderDecks();
    else if (state.activeTab === "stats") renderStats();
  }

  function initBottomNavDrag() {
    var nav = $("bottom-nav");
    if (!nav) return;
    var buttons = Array.from(nav.querySelectorAll(".nav-tab"));
    buttons.forEach(function (b) {
      b.onclick = function () { switchTab(b.dataset.tab); };
    });

    var dragging = false;
    var hoverTab = null;
    nav.addEventListener("pointerdown", function (e) {
      dragging = true;
      nav.classList.add("dragging");
      hoverTab = null;
    });
    nav.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var hit = buttons.find(function (b) {
        var r = b.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right;
      });
      if (hit && hit.dataset.tab !== hoverTab) {
        hoverTab = hit.dataset.tab;
        buttons.forEach(function (b) { b.classList.toggle("drag-hover", b === hit); });
        var pill = nav.querySelector(".nav-pill");
        if (pill) {
          pill.style.width = hit.offsetWidth + "px";
          pill.style.transform = "translateX(" + (hit.offsetLeft - 6) + "px)";
        }
      }
    });
    var endDrag = function () {
      if (!dragging) return;
      dragging = false;
      nav.classList.remove("dragging");
      buttons.forEach(function (b) { b.classList.remove("drag-hover"); });
      if (hoverTab && hoverTab !== state.activeTab) switchTab(hoverTab);
      else updateNavPill();
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("resize", updateNavPill);
  }

  /* =========================================================================
   * Boot & Authentication (Vault AES-256 or Guest/Local Mode)
   * ========================================================================= */
  async function unlockVault(passphrase) {
    var errEl = $("lock-err");
    if (errEl) errEl.textContent = "";
    try {
      var res = await fetch("./data.enc.json", { cache: "no-store" });
      if (!res.ok) throw new Error("Şifreli veri paketi yüklenemedi (" + res.status + ").");
      var bundle = await res.json();
      var decoded = await decryptBundle(bundle, passphrase);

      state.mode = "vault";
      state.bundleMeta = {
        build_id: decoded.build_id,
        updated_at: decoded.updated_at,
        cloud_sync: decoded.cloud_sync
      };
      state.baseCards = Array.isArray(decoded.cards) ? decoded.cards : [];
      state.userCards = StorageAdapter.getJson(KEYS.USER_CARDS, decoded.user_cards || []);
      state.deletedIds = StorageAdapter.getJson(KEYS.DELETED, decoded.deleted_ids || []);
      state.fsrsStates = mergeStates(decoded.fsrs_states, StorageAdapter.getJson(KEYS.FSRS, {}));
      state.reviewLog = mergeLogs(decoded.review_log, StorageAdapter.getJson(KEYS.LOG, []));

      StorageAdapter.set(KEYS.OWNER_PASS, passphrase);
      StorageAdapter.set(KEYS.MODE, "vault");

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
    var gb = $("guest-bar");
    if (gb) gb.classList.toggle("hidden", state.mode !== "guest");
    rebuildQueue();
    switchTab("study");
    setTimeout(updateNavPill, 40);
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

  function initEvents() {
    $("unlock-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var pass = ($("pass-input").value || "").trim();
      if (pass) unlockVault(pass);
    });
    var gs = $("guest-start-btn");
    if (gs) gs.onclick = startGuestMode;
    var sv = $("btn-switch-vault");
    if (sv) sv.onclick = function () {
      StorageAdapter.remove(KEYS.MODE);
      showLockScreen();
    };
    var rc = $("reset-cache-btn");
    if (rc) rc.onclick = resetAppCache;

    $("btn-palette").onclick = togglePalette;
    $("btn-theme").onclick = toggleTheme;
    $("btn-cloud").onclick = openCloudModal;
    $("btn-add-card").onclick = function () { openCardModal(null); };

    $("cf-cancel-btn").onclick = closeCardModal;
    $("card-form").addEventListener("submit", handleSaveCard);
    $("cf-delete-btn").onclick = handleDeleteCard;
    $("cf-image-input").addEventListener("change", function (e) {
      if (e.target.files && e.target.files[0]) handleImageUpload(e.target.files[0]);
    });

    $("cloud-modal-close").onclick = function () { $("cloud-modal").classList.add("hidden"); };
    $("cram-modal-close").onclick = function () { $("cram-modal").classList.add("hidden"); };

    var ur = $("update-reload-btn");
    if (ur) ur.onclick = function () {
      if (state.swWaiting) state.swWaiting.postMessage({ type: "SKIP_WAITING" });
      location.reload();
    };

    window.addEventListener("online", function () { $("offline-bar").classList.add("hidden"); });
    window.addEventListener("offline", function () { $("offline-bar").classList.remove("hidden"); });
    if (!navigator.onLine) $("offline-bar").classList.remove("hidden");

    // Keyboard shortcuts (iPad Bluetooth keyboard / desktop)
    document.addEventListener("keydown", function (e) {
      if (state.activeTab !== "study") return;
      if (!$("card-modal").classList.contains("hidden")) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" && !state.revealed) {
        e.preventDefault();
        state.revealed = true;
        renderStudy();
      } else if (state.revealed && ["1", "2", "3", "4"].indexOf(e.key) !== -1) {
        e.preventDefault();
        rateCurrentCard(Number(e.key));
      }
    });

    initBottomNavDrag();
  }

  async function boot() {
    applyTheme();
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
    if (savedMode === "guest") {
      startGuestMode();
    } else if (savedPass) {
      await unlockVault(savedPass);
    } else {
      showLockScreen();
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})(window);
