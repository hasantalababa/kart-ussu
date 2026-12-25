(function (root) {
  "use strict";

  const STATES = {
    NEW: 0,
    LEARNING: 1,
    REVIEW: 2,
    RELEARNING: 3
  };

  const LABELS = {
    1: "Tekrar",
    2: "Zor",
    3: "İyi",
    4: "Kolay"
  };

  // Standard FSRS-5 default parameters (w0..w18)
  const WEIGHTS = [
    0.40255, 1.18385, 3.173, 15.69105,
    7.1949, 0.5345, 1.4604, 0.0046,
    1.54575, 0.1192, 1.01925, 1.9395,
    0.11, 0.29605, 2.2698, 0.2315,
    2.9898, 0.51655, 0.6621
  ];

  const REQUEST_RETENTION = 0.90;
  const MAX_INTERVAL = 36500;
  const MIN_STABILITY = 0.1;
  const DECAY = -0.5;
  const FACTOR = 19 / 81;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;
  const MIN_MS = 60 * 1000;
  const TEN_MIN_MS = 10 * MIN_MS;
  const HALF_DAY_MS = 12 * HOUR_MS;
  const LEECH_THRESHOLD = 6;

  function clamp(val, min, max) {
    if (!Number.isFinite(val)) return min;
    return Math.min(Math.max(val, min), max);
  }

  function clampDifficulty(d) {
    return clamp(d, 1, 10);
  }

  function clampStability(s) {
    return clamp(s, MIN_STABILITY, MAX_INTERVAL * 2);
  }

  function todayYmd(nowMs) {
    const d = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function createEmptyState(nowMs) {
    const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
    return {
      state: STATES.NEW,
      due: ts,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      lastReview: 0,
      suspended: false,
      buriedUntil: "",
      leech: false,
      flagged: false,
      updatedAt: 0
    };
  }

  function normalizeState(st, nowMs) {
    const base = createEmptyState(nowMs);
    if (!st || typeof st !== "object") return base;
    return {
      state: Number.isInteger(st.state) && st.state >= 0 && st.state <= 3 ? st.state : STATES.NEW,
      due: Number.isFinite(st.due) ? st.due : base.due,
      stability: Number.isFinite(st.stability) && st.stability >= 0 ? st.stability : 0,
      difficulty: Number.isFinite(st.difficulty) && st.difficulty >= 0 ? st.difficulty : 0,
      elapsedDays: Number.isFinite(st.elapsedDays) && st.elapsedDays >= 0 ? st.elapsedDays : 0,
      scheduledDays: Number.isFinite(st.scheduledDays) && st.scheduledDays >= 0 ? st.scheduledDays : 0,
      reps: Number.isInteger(st.reps) && st.reps >= 0 ? st.reps : 0,
      lapses: Number.isInteger(st.lapses) && st.lapses >= 0 ? st.lapses : 0,
      lastReview: Number.isFinite(st.lastReview) && st.lastReview >= 0 ? st.lastReview : 0,
      suspended: Boolean(st.suspended),
      buriedUntil: typeof st.buriedUntil === "string" ? st.buriedUntil : "",
      leech: Boolean(st.leech),
      flagged: Boolean(st.flagged),
      updatedAt: Number.isFinite(st.updatedAt) && st.updatedAt >= 0 ? st.updatedAt : 0
    };
  }

  function initStability(rating) {
    return clampStability(WEIGHTS[rating - 1]);
  }

  function initDifficulty(rating) {
    return clampDifficulty(WEIGHTS[4] - Math.exp(WEIGHTS[5] * (rating - 1)) + 1);
  }

  function nextDifficulty(d, rating) {
    const deltaD = -WEIGHTS[6] * (rating - 3);
    const damped = d + deltaD * ((10 - d) / 9);
    const d0Easy = initDifficulty(4);
    return clampDifficulty(WEIGHTS[7] * d0Easy + (1 - WEIGHTS[7]) * damped);
  }

  function retrievability(elapsedDays, stability) {
    if (!Number.isFinite(elapsedDays) || elapsedDays <= 0) return 1;
    if (!Number.isFinite(stability) || stability <= 0) return 0;
    const r = Math.pow(1 + FACTOR * (elapsedDays / stability), DECAY);
    return clamp(r, 0, 1);
  }

  function nextIntervalRaw(stability) {
    const s = clampStability(stability);
    const raw = (s / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
    return clamp(raw, 0.01, MAX_INTERVAL);
  }

  function nextShortTermStability(s, rating) {
    const base = clampStability(s);
    return clampStability(base * Math.exp(WEIGHTS[17] * (rating - 3 + WEIGHTS[18])));
  }

  function nextRecallStability(d, s, r, rating) {
    const hardPenalty = rating === 2 ? WEIGHTS[15] : 1;
    const easyBonus = rating === 4 ? WEIGHTS[16] : 1;
    const growth =
      Math.exp(WEIGHTS[8]) *
      (11 - d) *
      Math.pow(clampStability(s), -WEIGHTS[9]) *
      (Math.exp(WEIGHTS[10] * (1 - clamp(r, 0, 1))) - 1) *
      hardPenalty *
      easyBonus;
    return clampStability(s * (growth + 1));
  }

  function nextForgetStability(d, s, r) {
    const baseS = clampStability(s);
    const baseD = clampDifficulty(d);
    const val =
      WEIGHTS[11] *
      Math.pow(baseD, -WEIGHTS[12]) *
      (Math.pow(baseS + 1, WEIGHTS[13]) - 1) *
      Math.exp(WEIGHTS[14] * (1 - clamp(r, 0, 1)));
    return clampStability(Math.min(val, baseS));
  }

  function formatInterval(days, msOverride) {
    if (Number.isFinite(msOverride)) {
      if (msOverride < HOUR_MS) {
        return Math.max(1, Math.round(msOverride / MIN_MS)) + " dk";
      }
      if (msOverride < DAY_MS) {
        return Math.max(1, Math.round(msOverride / HOUR_MS)) + " sa";
      }
      days = msOverride / DAY_MS;
    }
    if (!Number.isFinite(days) || days <= 0) return "0 dk";
    if (days < 1 / 24) {
      return Math.max(1, Math.round(days * 1440)) + " dk";
    }
    if (days < 1) {
      return Math.max(1, Math.round(days * 24)) + " sa";
    }
    const roundedDays = Math.round(days);
    if (roundedDays < 30) {
      return Math.max(1, roundedDays) + " gün";
    }
    if (roundedDays < 365) {
      return Math.max(1, Math.round(roundedDays / 30)) + " ay";
    }
    return (roundedDays / 365).toFixed(1).replace(".", ",") + " yıl";
  }

  function review(prevState, rating, nowMs) {
    const rVal = Number(rating);
    if (!Number.isInteger(rVal) || rVal < 1 || rVal > 4) {
      throw new RangeError("Geçersiz değerlendirme puanı (1..4 bekleniyor): " + rating);
    }
    const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
    const prev = normalizeState(prevState, ts);
    const elapsedDays = prev.lastReview > 0 && ts > prev.lastReview
      ? (ts - prev.lastReview) / DAY_MS
      : 0;

    let stability = prev.stability;
    let difficulty = prev.difficulty;
    let nextStateNum = prev.state;
    let intervalMs = TEN_MIN_MS;
    let scheduledDays = 0;
    let lapses = prev.lapses;
    let leech = prev.leech;
    const reps = prev.reps + 1;

    if (prev.state === STATES.NEW) {
      stability = initStability(rVal);
      difficulty = initDifficulty(rVal);
      if (rVal === 1) {
        nextStateNum = STATES.LEARNING;
        intervalMs = TEN_MIN_MS;
        scheduledDays = 0;
      } else if (rVal === 2) {
        nextStateNum = STATES.LEARNING;
        intervalMs = HALF_DAY_MS;
        scheduledDays = 0.5;
      } else {
        const days = clamp(Math.round(nextIntervalRaw(stability)), 1, MAX_INTERVAL);
        nextStateNum = STATES.REVIEW;
        intervalMs = days * DAY_MS;
        scheduledDays = days;
      }
    } else if (prev.state === STATES.LEARNING || prev.state === STATES.RELEARNING) {
      const prevS = prev.stability > 0 ? prev.stability : initStability(rVal);
      const prevD = prev.difficulty > 0 ? prev.difficulty : initDifficulty(rVal);
      const ret = retrievability(elapsedDays, prevS);
      difficulty = nextDifficulty(prevD, rVal);

      if (rVal === 1) {
        if (prev.state === STATES.RELEARNING) {
          lapses += 1;
          if (lapses >= LEECH_THRESHOLD) leech = true;
        }
        stability = elapsedDays >= 1
          ? nextForgetStability(prevD, prevS, ret)
          : clampStability(Math.min(prevS, nextShortTermStability(prevS, 1)));
        nextStateNum = prev.state;
        intervalMs = TEN_MIN_MS;
        scheduledDays = 0;
      } else {
        stability = elapsedDays >= 1
          ? nextRecallStability(prevD, prevS, ret, rVal)
          : nextShortTermStability(prevS, rVal);
        const rawDays = nextIntervalRaw(stability);
        if (rVal === 2 && rawDays < 0.75) {
          nextStateNum = prev.state;
          intervalMs = HALF_DAY_MS;
          scheduledDays = 0.5;
        } else {
          const days = clamp(Math.round(rawDays), 1, MAX_INTERVAL);
          nextStateNum = STATES.REVIEW;
          intervalMs = days * DAY_MS;
          scheduledDays = days;
        }
      }
    } else {
      const prevS = prev.stability > 0 ? prev.stability : initStability(rVal);
      const prevD = prev.difficulty > 0 ? prev.difficulty : initDifficulty(rVal);
      const ret = retrievability(elapsedDays, prevS);
      difficulty = nextDifficulty(prevD, rVal);

      if (rVal === 1) {
        lapses += 1;
        if (lapses >= LEECH_THRESHOLD) leech = true;
        stability = nextForgetStability(prevD, prevS, ret);
        nextStateNum = STATES.RELEARNING;
        intervalMs = TEN_MIN_MS;
        scheduledDays = 0;
      } else {
        stability = elapsedDays >= 1
          ? nextRecallStability(prevD, prevS, ret, rVal)
          : nextShortTermStability(prevS, rVal);
        const days = clamp(Math.round(nextIntervalRaw(stability)), 1, MAX_INTERVAL);
        nextStateNum = STATES.REVIEW;
        intervalMs = days * DAY_MS;
        scheduledDays = days;
      }
    }

    stability = clampStability(Number(stability.toFixed(4)));
    difficulty = clampDifficulty(Number(difficulty.toFixed(4)));
    const safeIntervalMs = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : TEN_MIN_MS;
    const intervalDays = Number((safeIntervalMs / DAY_MS).toFixed(6));

    const nextObj = {
      state: nextStateNum,
      due: ts + safeIntervalMs,
      stability,
      difficulty,
      elapsedDays: Number(elapsedDays.toFixed(4)),
      scheduledDays,
      reps,
      lapses,
      lastReview: ts,
      suspended: prev.suspended,
      buriedUntil: prev.buriedUntil,
      leech,
      flagged: prev.flagged,
      updatedAt: ts
    };

    return {
      state: nextObj,
      intervalDays,
      intervalText: formatInterval(intervalDays, safeIntervalMs)
    };
  }

  function previewRatings(prevState, nowMs) {
    const out = {};
    for (let r = 1; r <= 4; r++) {
      const res = review(prevState, r, nowMs);
      out[r] = {
        rating: r,
        label: LABELS[r],
        intervalDays: res.intervalDays,
        intervalText: res.intervalText,
        nextState: res.state
      };
    }
    return out;
  }

  function isDue(st, nowMs) {
    if (!st) return true;
    const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
    if (st.suspended) return false;
    if (st.buriedUntil && st.buriedUntil === todayYmd(ts)) return false;
    if (st.state === STATES.NEW) return true;
    return Number(st.due || 0) <= ts;
  }

  function isMature(st) {
    return Boolean(
      st &&
      st.state === STATES.REVIEW &&
      (Number(st.stability) >= 21 || Number(st.scheduledDays) >= 21)
    );
  }

  function defaultEsc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderCloze(text, reveal, escFn) {
    const esc = typeof escFn === "function" ? escFn : defaultEsc;
    const input = String(text == null ? "" : text);
    const re = /\{\{c(\d+)::((?:(?!::|\}\})[\s\S])*?)(?:::((?:(?!\}\})[\s\S])*?))?\}\}/g;
    let out = "";
    let lastIndex = 0;
    let match;
    while ((match = re.exec(input)) !== null) {
      if (match.index > lastIndex) {
        out += esc(input.slice(lastIndex, match.index));
      }
      const answer = match[2] || "";
      const hint = match[3] || "";
      if (reveal) {
        out += '<span class="cloze-revealed">' + esc(answer) + "</span>";
      } else {
        const placeholder = hint ? "[" + hint + "]" : "[...]";
        out += '<span class="cloze-blank">' + esc(placeholder) + "</span>";
      }
      lastIndex = re.lastIndex;
    }
    if (lastIndex < input.length) {
      out += esc(input.slice(lastIndex));
    }
    return out;
  }

  function normalizeText(s) {
    return String(s == null ? "" : s).trim().replace(/\s+/g, " ");
  }

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const prev = new Array(n + 1);
    const curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ca = a[i - 1];
      for (let j = 1; j <= n; j++) {
        const cost = ca === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= n; j++) prev[j] = curr[j];
    }
    return prev[n];
  }

  function buildCharDiff(expectedStr, actualStr) {
    const a = Array.from(actualStr);
    const b = Array.from(expectedStr);
    const m = a.length;
    const n = b.length;

    if (m * n > 14400) {
      return (
        '<span class="diff-bad">' + defaultEsc(actualStr) + "</span>" +
        ' <span class="diff-arrow">→</span> ' +
        '<span class="diff-miss">' + defaultEsc(expectedStr) + "</span>"
      );
    }

    const dp = new Array(m + 1);
    for (let i = 0; i <= m; i++) dp[i] = new Int32Array(n + 1);
    for (let i = m - 1; i >= 0; i--) {
      const al = a[i].toLocaleLowerCase("tr-TR");
      for (let j = n - 1; j >= 0; j--) {
        if (al === b[j].toLocaleLowerCase("tr-TR")) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let html = "";
    let i = 0;
    let j = 0;
    let buf = "";
    let cls = "";
    const flush = () => {
      if (!buf) return;
      html += '<span class="' + cls + '">' + defaultEsc(buf) + "</span>";
      buf = "";
    };
    const push = (nextCls, ch) => {
      if (cls !== nextCls) {
        flush();
        cls = nextCls;
      }
      buf += ch;
    };

    while (i < m && j < n) {
      if (a[i].toLocaleLowerCase("tr-TR") === b[j].toLocaleLowerCase("tr-TR")) {
        push("diff-ok", b[j]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        push("diff-bad", a[i]);
        i++;
      } else {
        push("diff-miss", b[j]);
        j++;
      }
    }
    while (i < m) { push("diff-bad", a[i++]); }
    while (j < n) { push("diff-miss", b[j++]); }
    flush();
    return html;
  }

  function compareTypedAnswer(expected, actual) {
    const expNorm = normalizeText(expected);
    const actNorm = normalizeText(actual);
    const expLower = expNorm.toLowerCase();
    const actLower = actNorm.toLowerCase();
    const expTr = expNorm.toLocaleLowerCase("tr-TR");
    const actTr = actNorm.toLocaleLowerCase("tr-TR");

    const exact = expLower === actLower || expTr === actTr;
    const maxLen = Math.max(expLower.length, actLower.length);
    const dist = Math.min(levenshtein(expLower, actLower), levenshtein(expTr, actTr));
    const similarity = maxLen === 0 ? 1 : Number(clamp(1 - dist / maxLen, 0, 1).toFixed(4));

    let htmlDiff;
    if (exact) {
      htmlDiff = '<span class="diff-ok">' + defaultEsc(expNorm) + "</span>";
    } else if (!actNorm) {
      htmlDiff = '<span class="diff-miss">' + defaultEsc(expNorm) + "</span>";
    } else {
      htmlDiff = buildCharDiff(expNorm, actNorm);
    }

    return {
      exact,
      similarity,
      htmlDiff
    };
  }

  function cleanTsvCell(val) {
    return String(val == null ? "" : val)
      .replace(/\r\n|\r|\n/g, "<br>")
      .replace(/\t/g, " ")
      .trim();
  }

  function exportTsv(cards) {
    const list = Array.isArray(cards) ? cards : [];
    const lines = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i] || {};
      const front = cleanTsvCell(c.front);
      const back = cleanTsvCell(c.back);
      const tags = (Array.isArray(c.tags) ? c.tags : [])
        .map((t) => cleanTsvCell(t).replace(/\s+/g, "_"))
        .filter(Boolean)
        .join(" ");
      lines.push(front + "\t" + back + "\t" + tags);
    }
    return lines.join("\n");
  }

  const FSRS = {
    STATES,
    LABELS,
    WEIGHTS,
    REQUEST_RETENTION,
    MAX_INTERVAL,
    todayYmd,
    createEmptyState,
    retrievability,
    review,
    previewRatings,
    isDue,
    isMature,
    formatInterval,
    renderCloze,
    compareTypedAnswer,
    exportTsv
  };

  root.FSRS = FSRS;
})(typeof window !== "undefined" ? window : globalThis);
