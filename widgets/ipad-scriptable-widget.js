// ============================================================================
// Kart Üssü — Editoryal Kâğıt iPadOS / iOS Scriptable Ana Ekran Widget'ı ($0)
// ============================================================================
// Kurulum:
// 1. App Store'dan ücretsiz "Scriptable" uygulamasını indir.
// 2. Yeni bir betik (+) oluştur ve bu dosyanın tüm içeriğini yapıştır.
// 3. Aşağıdaki CONFIG.appUrl alanına kendi Kart Üssü GitHub Pages adresini yaz
//    (veya Kart Üssü > Ana Ekran Widget'ı modalından kopyaladığında otomatik dolar).
// 4. iPad Ana Ekranı'na Scriptable (Small / Medium / Large) widget'ı ekle
//    ve betik olarak bu dosyayı seç. İstersen Widget "Parameter" alanına odak
//    deste adını (ör. "Biyoloji" veya "Arapça") yazabilirsin.
// ============================================================================

const CONFIG = {
  // Kendi yayın adresini gir (Kart Üssü içinden kopyalarsan otomatik yerleşir)
  appUrl: "https://example.github.io/kart-ussu/",

  // Varsayılan odak deste adı (iOS Widget "Parameter" ile de değiştirilebilir)
  focusDeck: (typeof args !== "undefined" && args.widgetParameter) ? args.widgetParameter : "Tümü",

  // Günlük hedef kart sayısı
  dailyGoal: 20,

  // Başlık ve alt açıklama
  title: "Kart Üssü",
  subtitle: "FSRS-5 Günlük Tekrar"
};

// Editoryal Kâğıt Renk Paleti
const COLORS = {
  bg: new Color("#EFE8DB"),         // Kâğıt zemin
  card: new Color("#FBF8F1"),       // İç kart yüzeyi
  border: new Color("#DDD3C1"),     // İnce kâğıt kenarlığı
  ink: new Color("#191715"),        // Ana mürekkep
  muted: new Color("#665E53"),      // İkincil mürekkep
  terracotta: new Color("#C84423"), // Vurgu (Terracotta)
  emerald: new Color("#1B5749"),    // Zümrüt vurgu
  emeraldSoft: new Color("#E4EFEA") // Yumuşak zümrüt zemin
};

function getDailyReminder(focusDeck) {
  const hour = new Date().getHours();
  const hasDeck = focusDeck && focusDeck !== "Tümü";
  if (hour < 12) {
    return hasDeck ? focusDeck + " sabah tekrarını aç" : "Sabah zihniyle ilk tekrar turu";
  }
  if (hour < 18) {
    return hasDeck ? focusDeck + " ara tekrarını tamamla" : "Günün ara tekrarını tamamla";
  }
  return hasDeck ? focusDeck + " akşam pekiştirmesi" : "Akşam kapanış tekrarını yap";
}

function buildSmallWidget(targetUrl) {
  const w = new ListWidget();
  w.backgroundColor = COLORS.bg;
  w.url = targetUrl;
  w.setPadding(10, 10, 10, 10);

  const card = w.addStack();
  card.layoutVertically();
  card.backgroundColor = COLORS.card;
  card.cornerRadius = 16;
  card.borderColor = COLORS.border;
  card.borderWidth = 1;
  card.setPadding(12, 12, 12, 12);
  card.url = targetUrl;

  const badge = card.addText("✦ KART ÜSSÜ");
  badge.font = Font.boldSystemFont(10);
  badge.textColor = COLORS.terracotta;

  card.addSpacer(6);

  const deckTitle = card.addText(CONFIG.focusDeck === "Tümü" ? "Günlük Tekrar" : CONFIG.focusDeck);
  deckTitle.font = Font.boldSystemFont(15);
  deckTitle.textColor = COLORS.ink;
  deckTitle.lineLimit = 2;

  card.addSpacer(4);

  const goalTxt = card.addText("Hedef: " + CONFIG.dailyGoal + " kart");
  goalTxt.font = Font.semiboldSystemFont(11);
  goalTxt.textColor = COLORS.emerald;

  card.addSpacer();

  const cta = card.addStack();
  cta.backgroundColor = COLORS.terracotta;
  cta.cornerRadius = 9;
  cta.setPadding(5, 9, 5, 9);

  const ctaText = cta.addText("Çalış ↗");
  ctaText.font = Font.boldSystemFont(11);
  ctaText.textColor = Color.white();

  return w;
}

function buildMediumOrLargeWidget(targetUrl, isLarge) {
  const w = new ListWidget();
  w.backgroundColor = COLORS.bg;
  w.url = targetUrl;
  w.setPadding(14, 14, 14, 14);

  // Üst Başlık Satırı
  const header = w.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();

  const brand = header.addText("✦ " + CONFIG.title);
  brand.font = Font.boldSystemFont(14);
  brand.textColor = COLORS.ink;

  header.addSpacer();

  const goalPill = header.addStack();
  goalPill.backgroundColor = COLORS.emeraldSoft;
  goalPill.cornerRadius = 99;
  goalPill.setPadding(4, 9, 4, 9);

  const goalLabel = goalPill.addText("Hedef " + CONFIG.dailyGoal + " kart");
  goalLabel.font = Font.semiboldSystemFont(10.5);
  goalLabel.textColor = COLORS.emerald;

  w.addSpacer(10);

  // Editoryal İç Kart (#FBF8F1)
  const card = w.addStack();
  card.layoutVertically();
  card.backgroundColor = COLORS.card;
  card.cornerRadius = 18;
  card.borderColor = COLORS.border;
  card.borderWidth = 1;
  card.setPadding(14, 15, 14, 15);
  card.url = targetUrl;

  const focusTag = card.addText("ODAK DESTE: " + String(CONFIG.focusDeck).toUpperCase());
  focusTag.font = Font.boldSystemFont(10);
  focusTag.textColor = COLORS.terracotta;

  card.addSpacer(5);

  const reminder = card.addText(getDailyReminder(CONFIG.focusDeck));
  reminder.font = Font.boldSystemFont(isLarge ? 18 : 15.5);
  reminder.textColor = COLORS.ink;
  reminder.lineLimit = 2;

  card.addSpacer(4);

  const sub = card.addText(CONFIG.subtitle + " · Çevrimdışı AES-256 Kasa");
  sub.font = Font.regularSystemFont(11.5);
  sub.textColor = COLORS.muted;

  if (isLarge) {
    card.addSpacer(12);
    const tip = card.addText("İpucu: Kartları ertelemeden her gün kısa bir oturumla serini koruyabilirsin.");
    tip.font = Font.regularSystemFont(12);
    tip.textColor = COLORS.muted;
    tip.lineLimit = 3;
  }

  card.addSpacer();

  // Alt Tarih + CTA Satırı
  const foot = card.addStack();
  foot.layoutHorizontally();
  foot.centerAlignContent();

  const df = new DateFormatter();
  df.locale = "tr";
  df.dateFormat = "d MMMM EEEE";
  const dateText = foot.addText(df.string(new Date()));
  dateText.font = Font.mediumSystemFont(11);
  dateText.textColor = COLORS.muted;

  foot.addSpacer();

  const cta = foot.addStack();
  cta.backgroundColor = COLORS.terracotta;
  cta.cornerRadius = 10;
  cta.setPadding(6, 11, 6, 11);

  const ctaText = cta.addText("Çalışmaya Başla ↗");
  ctaText.font = Font.boldSystemFont(11.5);
  ctaText.textColor = Color.white();

  return w;
}

(async function () {
  const family = (typeof config !== "undefined" && config.widgetFamily) ? config.widgetFamily : "medium";
  const targetUrl = CONFIG.appUrl;

  let widget;
  if (family === "small") {
    widget = buildSmallWidget(targetUrl);
  } else {
    widget = buildMediumOrLargeWidget(targetUrl, family === "large");
  }

  if (typeof config !== "undefined" && config.runsInWidget) {
    Script.setWidget(widget);
  } else if (family === "small") {
    await widget.presentSmall();
  } else if (family === "large") {
    await widget.presentLarge();
  } else {
    await widget.presentMedium();
  }
  Script.complete();
})();
