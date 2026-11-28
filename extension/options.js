(function () {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;
  const DTLang = globalThis.DTLang;

  const DEFAULT_SETTINGS = {
    uiLang: "vi",
    provider: "google",
    targetLang: "auto",
    autoSkipNativeLang: true,
    autoFallback: true,
    sponsorBlockIntro: true,
    theme: "starlight",
    autoHideYtSubs: true,
    mergeShortSubs: true,
    defaultAutoPause: false,
    customPrompt: "",
    mymemoryEmail: "",
    geminiKey: "",
    geminiModel: "gemini-2.5-flash",
    groqKey: "",
    groqModel: "llama-3.3-70b-versatile",
    ollamaUrl: "http://localhost:11434",
    ollamaModel: "qwen2.5:7b",
    customUrl: "https://openrouter.ai/api/v1/chat/completions",
    customKey: "",
    customModel: "google/gemini-2.0-flash-exp:free",
    whisperMode: "groq",
    whisperLang: "auto",
    whisperLocalUrl: "http://localhost:8000/v1/audio/transcriptions"
  };

  const DEFAULT_APPEARANCE = {
    overlayStyle: "cinema",
    subOrder: "orig-first",
    displayMode: "both",
    origSize: 15,
    transSize: 14,
    origColor: "#f4f7fc",
    transColor: "#fde68a",
    bgOpacity: 32,
    bottomOffset: 48,
    maxWidth: 70,
    autoControlDodge: true,
    glowMode: "none",
    glowSpeed: 1.0,
    glowColor: "#7ef7d6",
    customPos: null,
    v3Migrated: true,
    v31Migrated: true
  };

  const PROVIDER_LABELS = {
    google: "Google Translate",
    microsoft: "Bing / Microsoft",
    mymemory: "MyMemory",
    gemini: "AI Gemini",
    groq: "AI Groq Llama",
    ollama: "AI Ollama (Local)",
    custom: "AI Custom"
  };

  let settings = { ...DEFAULT_SETTINGS };
  let appearance = { ...DEFAULT_APPEARANCE };
  let geoResolved = null;

  const toastEl = document.getElementById("toast");
  function showToast(msg) {
    toastEl.textContent = msg || window.dtT(settings.uiLang, "toast_saved");
    toastEl.classList.add("show");
    setTimeout(() => toastEl.classList.remove("show"), 2000);
  }

  // Populate all 62 languages dynamically
  function populateLangSelect(selectEl, includeAutoLabel) {
    if (!selectEl) return;
    selectEl.textContent = "";
    if (includeAutoLabel) {
      const autoOpt = document.createElement("option");
      autoOpt.value = "auto";
      autoOpt.textContent = includeAutoLabel;
      selectEl.appendChild(autoOpt);
    }
    DTLang.LANGUAGES.forEach((l) => {
      const opt = document.createElement("option");
      opt.value = l.code;
      opt.textContent = `${l.nativeName} (${l.name} — ${l.code})`;
      selectEl.appendChild(opt);
    });
  }

  const optUiLang = document.getElementById("opt-ui-lang");
  const optTargetLang = document.getElementById("opt-target-lang");
  const optAutoSkip = document.getElementById("opt-auto-skip");
  const optAutoFallback = document.getElementById("opt-auto-fallback");
  const optSponsorBlock = document.getElementById("opt-sponsorblock");
  const optTheme = document.getElementById("opt-theme");
  const optHideYt = document.getElementById("opt-hide-yt");
  const optMergeShort = document.getElementById("opt-merge-short");
  const optAutoPause = document.getElementById("opt-auto-pause");

  const pvWhisperLang = document.getElementById("pv-whisper-lang");
  const srtSrcLang = document.getElementById("srt-src-lang");

  populateLangSelect(optTargetLang, "Auto (Theo IP quốc gia / Trình duyệt)");
  populateLangSelect(pvWhisperLang, "Auto Detect");
  populateLangSelect(srtSrcLang, "Auto Detect");

  const navItems = document.querySelectorAll(".nav-item");
  const sections = document.querySelectorAll(".tab-section");
  function switchTab(tabId) {
    navItems.forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
    sections.forEach((s) => s.classList.toggle("active", s.id === `tab-${tabId}`));
    if (tabId === "backup") refreshCacheStats();
  }
  navItems.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  document.getElementById("pill-provider")?.addEventListener("click", () => switchTab("providers"));
  document.getElementById("pill-geo")?.addEventListener("click", () => refreshGeoProfile(true));
  document.getElementById("btn-refresh-geo")?.addEventListener("click", () => refreshGeoProfile(true));

  document.getElementById("nav-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    navItems.forEach((btn) => {
      btn.style.display = !q || btn.textContent.toLowerCase().includes(q) ? "flex" : "none";
    });
  });

  function applyTheme() {
    document.body.className = settings.theme === "classic" ? "theme-classic" : "theme-starlight";
  }

  function updateOverviewBanner() {
    document.getElementById("ov-provider-name").textContent = PROVIDER_LABELS[settings.provider] || settings.provider;
    const effCode = geoResolved?.effectiveTargetLang || (settings.targetLang === "auto" ? "vi" : settings.targetLang);
    const effInfo = DTLang.getLangInfo(effCode);
    const prefix = settings.targetLang === "auto" ? "Auto" : "Manual";
    document.getElementById("ov-lang-name").textContent = `${prefix} → ${effInfo.nativeName}`;

    const geoEl = document.getElementById("ov-geo-name");
    if (geoEl) {
      if (geoResolved?.countryCode) {
        const skipTxt = settings.autoSkipNativeLang ? "Tự ẩn ON" : "Tự ẩn OFF";
        geoEl.textContent = `${geoResolved.countryCode} • ${skipTxt}`;
      } else {
        geoEl.textContent = settings.autoSkipNativeLang ? "Locale • Tự ẩn ON" : "Tự ẩn OFF";
      }
    }
  }

  async function refreshGeoProfile(force = false) {
    const geoEl = document.getElementById("ov-geo-name");
    if (force && geoEl) geoEl.textContent = "Đang dò IP...";
    try {
      const res = await api.runtime.sendMessage({
        type: "GET_GEO_PROFILE",
        forceRefresh: force,
        targetLang: settings.targetLang || "auto"
      });
      if (res?.success && res.resolved) {
        geoResolved = res.resolved;
        updateOverviewBanner();
        if (force) showToast(`IP: ${geoResolved.countryCode || "Browser"} → ${DTLang.getLangInfo(geoResolved.effectiveTargetLang).nativeName}`);
      }
    } catch {}
  }

  function saveSettings(msg) {
    api.storage.local.set({ ltSettings: settings });
    window.applyDtI18n(settings.uiLang);
    refreshGeoProfile(false);
    updateOverviewBanner();
    applyTheme();
    showToast(msg);
  }

  [optUiLang, optTargetLang, optAutoSkip, optAutoFallback, optSponsorBlock, optTheme, optHideYt, optMergeShort, optAutoPause].forEach((el) => {
    if (!el) return;
    el.addEventListener("change", () => {
      settings.uiLang = optUiLang.value;
      settings.targetLang = optTargetLang.value;
      settings.autoSkipNativeLang = optAutoSkip.value === "true";
      settings.autoFallback = optAutoFallback.value === "true";
      settings.sponsorBlockIntro = optSponsorBlock.value === "true";
      settings.theme = optTheme.value;
      settings.autoHideYtSubs = optHideYt.value === "true";
      settings.mergeShortSubs = optMergeShort.value === "true";
      settings.defaultAutoPause = optAutoPause.value === "true";
      saveSettings();
      renderVocab();
    });
  });

  // --- APPEARANCE & LIVE PREVIEW ---
  const apStyle = document.getElementById("ap-style");
  const apSubOrder = document.getElementById("ap-sub-order");
  const apControlDodge = document.getElementById("ap-control-dodge");
  const apMode = document.getElementById("ap-mode");
  const apOrigSize = document.getElementById("ap-orig-size");
  const apTransSize = document.getElementById("ap-trans-size");
  const apOrigColor = document.getElementById("ap-orig-color");
  const apTransColor = document.getElementById("ap-trans-color");
  const apOpacity = document.getElementById("ap-opacity");
  const apBottom = document.getElementById("ap-bottom");
  const apMaxWidth = document.getElementById("ap-max-width");
  const apGlowMode = document.getElementById("ap-glow-mode");
  const apGlowSpeed = document.getElementById("ap-glow-speed");
  const apGlowColor = document.getElementById("ap-glow-color");
  const glowSwatches = document.querySelectorAll(".glow-swatch");

  function hexToRgbStr(hex) {
    const h = String(hex || "#7ef7d6").replace("#", "").trim();
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return "126, 247, 214";
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  const pvBox = document.getElementById("preview-overlay");
  const pvOrig = document.getElementById("pv-orig");
  const pvTrans = document.getElementById("pv-trans");

  function renderPreview() {
    document.getElementById("ap-orig-size-val").textContent = `${appearance.origSize}px`;
    document.getElementById("ap-trans-size-val").textContent = `${appearance.transSize}px`;
    document.getElementById("ap-opacity-val").textContent = `${appearance.bgOpacity}%`;
    document.getElementById("ap-bottom-val").textContent = `${appearance.bottomOffset}px`;
    document.getElementById("ap-width-val").textContent = `${appearance.maxWidth || 82}%`;
    const spVal = document.getElementById("ap-glow-speed-val");
    const spd = Math.max(0.5, Math.min(3.0, parseFloat(appearance.glowSpeed) || 1.0));
    if (spVal) spVal.textContent = `${spd.toFixed(1)}x`;

    pvBox.style.maxWidth = `${appearance.maxWidth || 82}%`;
    pvBox.style.display = "flex";
    pvBox.style.flexDirection = appearance.subOrder === "trans-first" ? "column-reverse" : "column";
    pvBox.style.gap = "2px";

    const op = appearance.bgOpacity / 100;
    const st = appearance.overlayStyle || "cinema";
    if (st === "outline") {
      pvBox.style.background = "transparent";
      pvBox.style.border = "none";
      pvBox.style.boxShadow = "none";
      pvBox.style.backdropFilter = "none";
    } else if (st === "cinema" || st === "below") {
      pvBox.style.background = `rgba(8, 12, 22, ${op})`;
      pvBox.style.border = "none";
      pvBox.style.boxShadow = "none";
      pvBox.style.backdropFilter = "blur(3px)";
    } else if (st === "frosted") {
      pvBox.style.background = `rgba(10, 15, 28, ${op})`;
      pvBox.style.border = "1px solid rgba(255,255,255,0.14)";
      pvBox.style.boxShadow = "0 4px 16px rgba(0,0,0,0.35)";
      pvBox.style.backdropFilter = "blur(12px)";
    } else {
      pvBox.style.background = `rgba(14, 20, 36, ${op})`;
      pvBox.style.border = op > 0.08 ? `1px solid rgba(216, 180, 103, ${Math.min(0.48, op * 0.55)})` : "none";
      pvBox.style.boxShadow = "0 6px 20px rgba(5,8,18,0.5)";
      pvBox.style.backdropFilter = "none";
    }

    pvBox.style.bottom = st === "below"
      ? "8px"
      : `${Math.min(130, Math.max(10, Math.round(appearance.bottomOffset * 0.65)))}px`;

    pvOrig.style.fontSize = `${appearance.origSize}px`;
    pvOrig.style.color = appearance.origColor;
    pvOrig.style.display = appearance.displayMode === "trans" ? "none" : "block";

    pvTrans.style.fontSize = `${appearance.transSize}px`;
    pvTrans.style.color = appearance.transColor;
    pvTrans.style.display = appearance.displayMode === "orig" ? "none" : "block";

    const gm = appearance.glowMode || "none";
    pvBox.classList.toggle("pv-glow-wave", gm === "wave");
    pvBox.style.setProperty("--pv-wave-dur", `${(2.8 / spd).toFixed(2)}s`);
    const gc = appearance.glowColor || "#7ef7d6";
    pvBox.style.setProperty("--pv-glow-color", gc);
    pvBox.style.setProperty("--pv-glow-rgb", hexToRgbStr(gc));
    glowSwatches.forEach((sw) => sw.classList.toggle("active", (sw.dataset.color || "").toLowerCase() === gc.toLowerCase()));
  }

  function fillAppearance() {
    if (apStyle) apStyle.value = appearance.overlayStyle || "cinema";
    if (apSubOrder) apSubOrder.value = appearance.subOrder || "orig-first";
    if (apControlDodge) apControlDodge.value = String(appearance.autoControlDodge !== false);
    apMode.value = appearance.displayMode || "both";
    apOrigSize.value = appearance.origSize || 15;
    apTransSize.value = appearance.transSize || 14;
    apOrigColor.value = appearance.origColor || "#f4f7fc";
    apTransColor.value = appearance.transColor || "#fde68a";
    apOpacity.value = appearance.bgOpacity ?? 32;
    apBottom.value = appearance.bottomOffset ?? 48;
    if (apMaxWidth) apMaxWidth.value = appearance.maxWidth || 70;
    if (apGlowMode) apGlowMode.value = appearance.glowMode === "spotify" ? "lyric" : (appearance.glowMode || "none");
    if (apGlowSpeed) apGlowSpeed.value = appearance.glowSpeed || 1.0;
    if (apGlowColor) apGlowColor.value = appearance.glowColor || "#7ef7d6";
    renderPreview();
  }

  function onAppearanceChange() {
    appearance = {
      ...appearance,
      overlayStyle: apStyle ? apStyle.value : "cinema",
      subOrder: apSubOrder ? apSubOrder.value : "orig-first",
      autoControlDodge: apControlDodge ? apControlDodge.value === "true" : true,
      displayMode: apMode.value,
      origSize: parseInt(apOrigSize.value, 10),
      transSize: parseInt(apTransSize.value, 10),
      origColor: apOrigColor.value,
      transColor: apTransColor.value,
      bgOpacity: parseInt(apOpacity.value, 10),
      bottomOffset: parseInt(apBottom.value, 10),
      maxWidth: apMaxWidth ? parseInt(apMaxWidth.value, 10) : 82,
      glowMode: apGlowMode ? apGlowMode.value : "none",
      glowSpeed: apGlowSpeed ? parseFloat(apGlowSpeed.value) : 1.0,
      glowColor: apGlowColor ? apGlowColor.value : "#7ef7d6",
      v3Migrated: true,
      v31Migrated: true
    };
    renderPreview();
    api.storage.local.set({ ltAppearance: appearance });
  }

  glowSwatches.forEach((sw) => sw.addEventListener("click", () => { if (apGlowColor && sw.dataset.color) { apGlowColor.value = sw.dataset.color; onAppearanceChange(); } }));
  [apStyle, apSubOrder, apControlDodge, apMode, apOrigSize, apTransSize, apOrigColor, apTransColor, apOpacity, apBottom, apMaxWidth, apGlowMode, apGlowSpeed, apGlowColor].forEach((el) => {
    if (!el) return;
    el.addEventListener("input", onAppearanceChange);
    el.addEventListener("change", onAppearanceChange);
  });

  document.getElementById("ap-reset").addEventListener("click", () => {
    appearance = { ...DEFAULT_APPEARANCE };
    fillAppearance();
    api.storage.local.set({ ltAppearance: appearance });
    showToast();
  });

  // --- PROVIDERS ---
  const pvProvider = document.getElementById("pv-provider");
  const pvMymemoryEmail = document.getElementById("pv-mymemory-email");
  const pvGeminiKey = document.getElementById("pv-gemini-key");
  const pvGeminiModel = document.getElementById("pv-gemini-model");
  const pvGroqKey = document.getElementById("pv-groq-key");
  const pvGroqModel = document.getElementById("pv-groq-model");
  const pvOllamaUrl = document.getElementById("pv-ollama-url");
  const pvOllamaModel = document.getElementById("pv-ollama-model");
  const pvCustomUrl = document.getElementById("pv-custom-url");
  const pvCustomKey = document.getElementById("pv-custom-key");
  const pvCustomModel = document.getElementById("pv-custom-model");
  const pvWhisperMode = document.getElementById("pv-whisper-mode");
  const pvWhisperUrl = document.getElementById("pv-whisper-url");

  function collectProviders() {
    settings.provider = pvProvider.value;
    settings.mymemoryEmail = pvMymemoryEmail ? pvMymemoryEmail.value.trim() : "";
    settings.geminiKey = pvGeminiKey.value.trim();
    settings.geminiModel = pvGeminiModel.value.trim() || "gemini-2.5-flash";
    settings.groqKey = pvGroqKey.value.trim();
    settings.groqModel = pvGroqModel.value.trim() || "llama-3.3-70b-versatile";
    settings.ollamaUrl = pvOllamaUrl.value.trim() || "http://localhost:11434";
    settings.ollamaModel = pvOllamaModel.value.trim() || "qwen2.5:7b";
    settings.customUrl = pvCustomUrl.value.trim();
    settings.customKey = pvCustomKey.value.trim();
    settings.customModel = pvCustomModel.value.trim();
    if (pvWhisperMode) settings.whisperMode = pvWhisperMode.value;
    if (pvWhisperLang) settings.whisperLang = pvWhisperLang.value;
    if (pvWhisperUrl) settings.whisperLocalUrl = pvWhisperUrl.value.trim();
  }

  document.getElementById("btn-save-providers").addEventListener("click", () => {
    collectProviders();
    saveSettings();
  });

  document.getElementById("btn-test-provider").addEventListener("click", () => {
    collectProviders();
    const resEl = document.getElementById("test-result");
    resEl.style.color = "var(--accent)";
    resEl.textContent = "...";
    api.runtime.sendMessage(
      { type: "TEST_TRANSLATE", texts: ["I've got to get away and let you go"], settings },
      (res) => {
        if (res?.success) {
          const fb = res.fallbackUsed ? ` [Fallback: ${res.fallbackUsed}]` : "";
          resEl.textContent = `✔ [${res.targetLang}] "${res.translations[0]}"${fb}`;
        } else {
          resEl.style.color = "#ff8fa3";
          resEl.textContent = `✘ ${res?.error || "Error"}`;
        }
      }
    );
  });

  // --- PROMPTS ---
  const prCustomPrompt = document.getElementById("pr-custom-prompt");
  document.getElementById("btn-save-prompt").addEventListener("click", () => {
    settings.customPrompt = prCustomPrompt.value.trim();
    saveSettings();
  });
  document.getElementById("btn-reset-prompt").addEventListener("click", () => {
    settings.customPrompt = "";
    prCustomPrompt.value = "";
    saveSettings();
  });

  // --- VOCAB ---
  async function renderVocab() {
    const container = document.getElementById("vocab-list");
    const res = await api.storage.local.get("ltSavedWords");
    const list = Array.isArray(res?.ltSavedWords) ? res.ltSavedWords : [];
    container.textContent = "";

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "provider-card";
      empty.textContent = window.dtT(settings.uiLang, "vb_empty");
      container.appendChild(empty);
      return;
    }

    list.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "vocab-item";
      const left = document.createElement("div");
      const top = document.createElement("div");
      const w = document.createElement("span");
      w.className = "vocab-word";
      w.textContent = item.word;
      top.appendChild(w);
      if (item.phonetic) {
        const ph = document.createElement("span");
        ph.className = "vocab-phon";
        ph.textContent = `/${item.phonetic}/`;
        top.appendChild(ph);
      }
      const mean = document.createElement("div");
      mean.className = "vocab-mean";
      mean.textContent = item.meaning;
      left.append(top, mean);
      if (item.sentence) {
        const sent = document.createElement("div");
        sent.className = "vocab-sent";
        sent.textContent = `"${item.sentence}"`;
        left.appendChild(sent);
      }
      const btns = document.createElement("div");
      btns.className = "vocab-btns";
      const speak = document.createElement("button");
      speak.className = "pill-btn";
      speak.textContent = "🔊";
      speak.addEventListener("click", () => window.speechSynthesis.speak(new SpeechSynthesisUtterance(item.word)));
      const del = document.createElement("button");
      del.className = "pill-btn danger";
      del.textContent = "✕";
      del.addEventListener("click", async () => {
        list.splice(idx, 1);
        await api.storage.local.set({ ltSavedWords: list });
        renderVocab();
      });
      btns.append(speak, del);
      card.append(left, btns);
      container.appendChild(card);
    });
  }

  document.getElementById("btn-clear-vocab").addEventListener("click", async () => {
    await api.storage.local.set({ ltSavedWords: [] });
    renderVocab();
  });

  document.getElementById("btn-export-csv").addEventListener("click", async () => {
    const res = await api.storage.local.get("ltSavedWords");
    const list = res?.ltSavedWords || [];
    const csvRows = ["Word,Phonetic,Meaning,Sentence"];
    list.forEach((x) => {
      const esc = (s) => `"${String(s || "").replace(/"/g, '""')}"`;
      csvRows.push([esc(x.word), esc(x.phonetic), esc(x.meaning), esc(x.sentence)].join(","));
    });
    downloadFile("duaztube-pro-vocab.csv", "\uFEFF" + csvRows.join("\n"), "text/csv;charset=utf-8");
  });

  // --- CACHE & BACKUP ---
  async function refreshCacheStats() {
    const badge = document.getElementById("cache-count-badge");
    if (!badge) return;
    try {
      const res = await api.runtime.sendMessage({ type: "CACHE_STATS" });
      badge.textContent = `Đã lưu: ${(res?.count || 0).toLocaleString()} câu dịch (IndexedDB)`;
    } catch {
      badge.textContent = "0 câu";
    }
  }

  document.getElementById("btn-clear-cache")?.addEventListener("click", async () => {
    await api.runtime.sendMessage({ type: "CACHE_CLEAR" });
    await refreshCacheStats();
    showToast("Đã xóa toàn bộ bộ nhớ đệm dịch!");
  });

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportAllJson() {
    const all = await api.storage.local.get(["ltSettings", "ltAppearance", "ltSavedWords"]);
    downloadFile("duaztube-pro-backup.json", JSON.stringify(all, null, 2), "application/json");
  }

  const fileInput = document.getElementById("file-import");
  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await api.storage.local.set(data);
      await loadAll();
      showToast();
    } catch {
      showToast("Invalid JSON");
    }
  });

  document.getElementById("btn-quick-export").addEventListener("click", exportAllJson);
  document.getElementById("btn-export-json").addEventListener("click", exportAllJson);
  document.getElementById("btn-quick-import").addEventListener("click", () => fileInput.click());
  document.getElementById("btn-import-json").addEventListener("click", () => fileInput.click());

  // --- SRT IMPORT ---
  const srtFileInput = document.getElementById("srt-file-input");
  const srtRawText = document.getElementById("srt-raw-text");
  const srtStatus = document.getElementById("srt-status");

  srtFileInput?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (f) srtRawText.value = await f.text();
  });

  document.getElementById("btn-apply-srt")?.addEventListener("click", async () => {
    const rawText = srtRawText.value.trim();
    if (!rawText) { srtStatus.style.color = "#ff8fa3"; srtStatus.textContent = "Empty file."; return; }
    const tabs = await api.tabs.query({
      url: [
        "*://*.youtube.com/watch*",
        "*://*.youtube.com/shorts/*",
        "*://music.youtube.com/*",
        "*://*.bilibili.com/video/*",
        "*://*.bilibili.com/bangumi/play/*"
      ]
    });
    if (!tabs || tabs.length === 0) { srtStatus.style.color = "#ff8fa3"; srtStatus.textContent = "No YouTube or Bilibili video tab found."; return; }
    const targetTab = tabs.find((t) => t.active) || tabs[0];
    try {
      const res = await api.tabs.sendMessage(targetTab.id, { type: "LOAD_CUSTOM_SUBS", rawText, sourceLang: srtSrcLang.value });
      if (res?.success) { srtStatus.style.color = "var(--accent)"; srtStatus.textContent = `✔ Loaded ${res.count} lines!`; }
      else { srtStatus.style.color = "#ff8fa3"; srtStatus.textContent = res?.error || "Error"; }
    } catch {
      srtStatus.style.color = "#ff8fa3";
      srtStatus.textContent = "Please reload the video tab.";
    }
  });

  // --- LOAD ALL ---
  async function loadAll() {
    const stored = await api.storage.local.get(["ltSettings", "ltAppearance"]);
    if (stored?.ltSettings) {
      settings = { ...DEFAULT_SETTINGS, ...stored.ltSettings };
      if (settings.theme === "frieren") settings.theme = "starlight";
    }
    if (stored?.ltAppearance) {
      appearance = { ...DEFAULT_APPEARANCE, ...stored.ltAppearance };
      if (!stored.ltAppearance.v31Migrated) {
        if (appearance.origSize >= 19) appearance.origSize = 15;
        if (appearance.transSize >= 15) appearance.transSize = 14;
        if (appearance.maxWidth >= 80) appearance.maxWidth = 70;
        if (appearance.bottomOffset === 56 || appearance.bottomOffset === 58) appearance.bottomOffset = 48;
        if (appearance.bgOpacity === 36) appearance.bgOpacity = 32;
        appearance.v31Migrated = true;
        api.storage.local.set({ ltAppearance: appearance });
      }
    }

    optUiLang.value = settings.uiLang || "vi";
    optTargetLang.value = settings.targetLang || "auto";
    optAutoSkip.value = String(settings.autoSkipNativeLang !== false);
    optAutoFallback.value = String(settings.autoFallback !== false);
    optSponsorBlock.value = String(settings.sponsorBlockIntro !== false);
    optTheme.value = settings.theme;
    optHideYt.value = String(settings.autoHideYtSubs);
    optMergeShort.value = String(settings.mergeShortSubs);
    optAutoPause.value = String(settings.defaultAutoPause);

    pvProvider.value = settings.provider;
    if (pvMymemoryEmail) pvMymemoryEmail.value = settings.mymemoryEmail || "";
    pvGeminiKey.value = settings.geminiKey;
    pvGeminiModel.value = settings.geminiModel;
    pvGroqKey.value = settings.groqKey;
    pvGroqModel.value = settings.groqModel;
    pvOllamaUrl.value = settings.ollamaUrl;
    pvOllamaModel.value = settings.ollamaModel;
    pvCustomUrl.value = settings.customUrl;
    pvCustomKey.value = settings.customKey;
    pvCustomModel.value = settings.customModel;
    if (pvWhisperMode) pvWhisperMode.value = settings.whisperMode || "groq";
    if (pvWhisperLang) pvWhisperLang.value = settings.whisperLang || "auto";
    if (pvWhisperUrl) pvWhisperUrl.value = settings.whisperLocalUrl || "http://localhost:8000/v1/audio/transcriptions";
    prCustomPrompt.value = settings.customPrompt || "";

    window.applyDtI18n(settings.uiLang || "vi");
    applyTheme();
    await refreshGeoProfile(false);
    updateOverviewBanner();
    fillAppearance();
    renderVocab();
    refreshCacheStats();
  }

  if (window.location.hash === "#srt") switchTab("srt");

  // Live preview glow animation loop
  const previewWords = "Learning a new language opens up a whole new world.".split(" ");
  pvOrig.textContent = "";
  const pvWordSpans = previewWords.map((w, i) => {
    const sp = document.createElement("span");
    sp.className = "pv-word";
    sp.textContent = (i > 0 ? " " : "") + w;
    pvOrig.appendChild(sp);
    return sp;
  });
  let pvStep = 0;
  let pvLastTick = 0;
  function tickPreview() {
    const gm = appearance.glowMode || "none";
    const on = gm !== "none";
    pvBox.classList.toggle("pv-glow-on", on);

    if (!on) {
      pvWordSpans.forEach((s) => s.classList.remove("pv-dim", "pv-sung", "pv-now"));
      pvStep = 0;
    } else {
      const now = performance.now();
      const stepMs = 340 / Math.max(0.5, parseFloat(appearance.glowSpeed) || 1.0);
      if (now - pvLastTick >= stepMs) {
        pvLastTick = now;
        pvWordSpans.forEach((s, i) => {
          s.classList.toggle("pv-sung", i < pvStep);
          s.classList.toggle("pv-now", i === pvStep);
          s.classList.toggle("pv-dim", i > pvStep);
        });
        pvStep = (pvStep + 1) % pvWordSpans.length;
      }
    }
    requestAnimationFrame(tickPreview);
  }
  requestAnimationFrame(tickPreview);

  loadAll();
})();
