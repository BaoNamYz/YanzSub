(function () {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;
  const DTLang = globalThis.DTLang;

  const DEFAULT_SETTINGS = {
    uiLang: "vi",
    provider: "google",
    targetLang: "auto",
    autoSkipNativeLang: true,
    geminiKey: "",
    groqKey: ""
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

  let settings = { ...DEFAULT_SETTINGS };
  let appearance = { ...DEFAULT_APPEARANCE };
  let activeTabId = null;
  let currentSite = "other";

  function getSiteEmptyKeys() {
    if (currentSite === "youtube" || currentSite === "ytmusic") return { opt: "opt_not_yt_only", msg: "msg_open_yt_only" };
    if (currentSite === "bilibili") return { opt: "opt_not_bili", msg: "msg_open_bili" };
    return { opt: "opt_not_yt", msg: "msg_open_yt" };
  }

  let pageState = {
    isWatchPage: false,
    enabled: true,
    autoSkipped: false,
    autoSkipReason: "",
    detectedVideoLang: "",
    userLocale: null,
    autoPause: false,
    loopCurrent: false,
    aiAsrActive: false,
    isLrclibActive: false,
    lyricsCandidates: [],
    activeLyricsCandidateId: "",
    lrcOffsetMs: 0,
    videoTitle: "",
    tracks: [],
    currentTrackIndex: 0,
    subtitles: [],
    activeIndex: -1
  };

  const geoBar = document.getElementById("geo-bar");
  const geoInfo = document.getElementById("geo-info");
  const btnForceEnable = document.getElementById("btn-force-enable");

  const btnEnable = document.getElementById("btn-enable");
  const btnAutoPause = document.getElementById("btn-autopause");
  const btnLoop = document.getElementById("btn-loop");
  const btnPrev = document.getElementById("btn-prev");
  const btnReplay = document.getElementById("btn-replay");
  const btnNext = document.getElementById("btn-next");
  const trackSelect = document.getElementById("track-select");
  const btnLyrics = document.getElementById("btn-lyrics");
  const lyricsPanel = document.getElementById("lyrics-panel");
  const lrcQuery = document.getElementById("lrc-query");
  const btnLrcSearch = document.getElementById("btn-lrc-search");
  const lrcSourceWrap = document.getElementById("lrc-source-wrap");
  const lrcCandidateSelect = document.getElementById("lrc-candidate-select");
  const valLrcOffset = document.getElementById("val-lrc-offset");
  const btnOffM1000 = document.getElementById("btn-off-m1000");
  const btnOffM500 = document.getElementById("btn-off-m500");
  const btnOffReset = document.getElementById("btn-off-reset");
  const btnOffP500 = document.getElementById("btn-off-p500");
  const btnOffP1000 = document.getElementById("btn-off-p1000");
  const btnAiAsr = document.getElementById("btn-ai-asr");
  const btnOpenSrt = document.getElementById("btn-open-srt");
  const translatorSelect = document.getElementById("translator-select");
  const btnAppearance = document.getElementById("btn-appearance");
  const btnGear = document.getElementById("btn-gear");
  const btnDownload = document.getElementById("btn-download");
  const downloadPanel = document.getElementById("download-panel");
  const dlFormat = document.getElementById("dl-format");
  const btnDoDownload = document.getElementById("btn-do-download");
  const btnRetranslate = document.getElementById("btn-retranslate");
  const appearancePanel = document.getElementById("appearance-panel");
  const btnResetAppearance = document.getElementById("btn-reset-appearance");
  const statusBanner = document.getElementById("status-banner");
  const subList = document.getElementById("sub-list");

  const appOverlayStyle = document.getElementById("app-overlay-style");
  const appSubOrder = document.getElementById("app-sub-order");
  const appDisplayMode = document.getElementById("app-display-mode");
  const appOrigSize = document.getElementById("app-orig-size");
  const appTransSize = document.getElementById("app-trans-size");
  const appOrigColor = document.getElementById("app-orig-color");
  const appTransColor = document.getElementById("app-trans-color");
  const appBgOpacity = document.getElementById("app-bg-opacity");
  const appBottom = document.getElementById("app-bottom");
  const appMaxWidth = document.getElementById("app-max-width");
  const appGlowMode = document.getElementById("app-glow-mode");
  const appGlowSpeed = document.getElementById("app-glow-speed");
  const appGlowColor = document.getElementById("app-glow-color");

  const valOrigSize = document.getElementById("val-orig-size");
  const valTransSize = document.getElementById("val-trans-size");
  const valBgOpacity = document.getElementById("val-bg-opacity");
  const valBottom = document.getElementById("val-bottom");
  const valMaxWidth = document.getElementById("val-max-width");
  const valGlowSpeed = document.getElementById("val-glow-speed");

  function t(key) {
    return window.dtT(settings.uiLang, key);
  }

  async function sendToTab(msg) {
    if (!activeTabId) return null;
    try {
      return await api.tabs.sendMessage(activeTabId, msg);
    } catch {
      return null;
    }
  }

  function showStatus(msg, isError = false) {
    if (!msg) {
      statusBanner.style.display = "none";
      return;
    }
    statusBanner.textContent = msg;
    statusBanner.className = isError ? "lt-status-error" : "lt-status-info";
    statusBanner.style.display = "block";
  }

  function renderGeoBar() {
    if (!geoBar || !geoInfo) return;
    const loc = pageState.userLocale;
    const cc = loc?.countryCode || "";
    const targetInfo = DTLang.getLangInfo(loc?.effectiveTargetLang || settings.targetLang || "auto");
    const vidInfo = pageState.detectedVideoLang ? DTLang.getLangInfo(pageState.detectedVideoLang) : null;

    if (pageState.autoSkipped) {
      geoBar.classList.add("skipped");
      geoInfo.textContent = `🌐 ${cc ? cc + " • " : ""}${targetInfo.nativeName} khớp video — Tự ẩn phụ đề`;
      btnForceEnable.style.display = "inline-block";
    } else {
      geoBar.classList.remove("skipped");
      const left = cc ? `🌐 IP ${cc} → ${targetInfo.nativeName}` : `🌐 Đích: ${targetInfo.nativeName}`;
      const right = vidInfo && vidInfo.code !== "auto" ? ` | Video: ${vidInfo.nativeName}` : "";
      geoInfo.textContent = left + right;
      btnForceEnable.style.display = "none";
    }
  }

  btnForceEnable?.addEventListener("click", async () => {
    await sendToTab({ type: "FORCE_ENABLE_VIDEO" });
    pageState.autoSkipped = false;
    pageState.enabled = true;
    renderGeoBar();
    renderToggleButtons();
  });

  function renderLyricsCandidates() {
    if (!lrcSourceWrap || !lrcCandidateSelect) return;
    const list = pageState.lyricsCandidates || [];
    if (list.length <= 1) {
      lrcSourceWrap.style.display = "none";
      return;
    }
    lrcSourceWrap.style.display = "block";
    lrcCandidateSelect.textContent = "";
    list.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id || c.source;
      const label = [c.source, c.artistName && c.trackName ? `${c.artistName} - ${c.trackName}` : c.trackName].filter(Boolean).join(" • ");
      opt.textContent = label;
      lrcCandidateSelect.appendChild(opt);
    });
    if (pageState.activeLyricsCandidateId) lrcCandidateSelect.value = pageState.activeLyricsCandidateId;
  }

  lrcCandidateSelect?.addEventListener("change", async () => {
    const res = await sendToTab({ type: "SELECT_LYRICS_CANDIDATE", candidateId: lrcCandidateSelect.value });
    if (res?.success) {
      pageState.activeLyricsCandidateId = res.activeCandidateId || lrcCandidateSelect.value;
      updateOffsetDisplay(res.lrcOffsetMs || 0);
    }
  });

  function updateOffsetDisplay(ms) {
    const sec = (Number(ms) || 0) / 1000;
    if (valLrcOffset) valLrcOffset.textContent = (sec > 0 ? "+" : "") + sec.toFixed(1) + "s";
  }

  function fillAppearanceInputs() {
    if (appOverlayStyle) appOverlayStyle.value = appearance.overlayStyle || "cinema";
    if (appSubOrder) appSubOrder.value = appearance.subOrder || "orig-first";
    appDisplayMode.value = appearance.displayMode || "both";
    appOrigSize.value = appearance.origSize || 15;
    appTransSize.value = appearance.transSize || 14;
    appOrigColor.value = appearance.origColor || "#f4f7fc";
    appTransColor.value = appearance.transColor || "#fde68a";
    appBgOpacity.value = appearance.bgOpacity ?? 32;
    appBottom.value = appearance.bottomOffset ?? 48;
    appMaxWidth.value = appearance.maxWidth || 70;
    appGlowMode.value = appearance.glowMode === "spotify" ? "lyric" : (appearance.glowMode || "none");
    appGlowSpeed.value = appearance.glowSpeed || 1.0;
    if (appGlowColor) appGlowColor.value = appearance.glowColor || "#7ef7d6";

    valOrigSize.textContent = (appearance.origSize || 15) + "px";
    valTransSize.textContent = (appearance.transSize || 14) + "px";
    valBgOpacity.textContent = (appearance.bgOpacity ?? 32) + "%";
    valBottom.textContent = (appearance.bottomOffset ?? 48) + "px";
    valMaxWidth.textContent = (appearance.maxWidth || 70) + "%";
    valGlowSpeed.textContent = Number(appearance.glowSpeed || 1.0).toFixed(1) + "x";
  }

  function readAndBroadcastAppearance() {
    appearance = {
      ...appearance,
      overlayStyle: appOverlayStyle ? appOverlayStyle.value : "cinema",
      subOrder: appSubOrder ? appSubOrder.value : "orig-first",
      displayMode: appDisplayMode.value,
      origSize: parseInt(appOrigSize.value, 10),
      transSize: parseInt(appTransSize.value, 10),
      origColor: appOrigColor.value,
      transColor: appTransColor.value,
      bgOpacity: parseInt(appBgOpacity.value, 10),
      bottomOffset: parseInt(appBottom.value, 10),
      maxWidth: parseInt(appMaxWidth.value, 10),
      glowMode: appGlowMode.value,
      glowSpeed: parseFloat(appGlowSpeed.value),
      glowColor: appGlowColor ? appGlowColor.value : "#7ef7d6",
      v3Migrated: true,
      v31Migrated: true
    };
    valOrigSize.textContent = appearance.origSize + "px";
    valTransSize.textContent = appearance.transSize + "px";
    valBgOpacity.textContent = appearance.bgOpacity + "%";
    valBottom.textContent = appearance.bottomOffset + "px";
    valMaxWidth.textContent = appearance.maxWidth + "%";
    valGlowSpeed.textContent = appearance.glowSpeed.toFixed(1) + "x";

    api.storage.local.set({ ltAppearance: appearance });
    sendToTab({ type: "APPEARANCE_UPDATED", appearance });
  }

  [appOverlayStyle, appSubOrder, appDisplayMode, appOrigSize, appTransSize, appOrigColor, appTransColor, appBgOpacity, appBottom, appMaxWidth, appGlowMode, appGlowSpeed, appGlowColor].forEach((el) => {
    if (!el) return;
    el.addEventListener("input", readAndBroadcastAppearance);
    el.addEventListener("change", readAndBroadcastAppearance);
  });

  btnResetAppearance.addEventListener("click", () => {
    appearance = { ...DEFAULT_APPEARANCE };
    fillAppearanceInputs();
    api.storage.local.set({ ltAppearance: appearance });
    sendToTab({ type: "APPEARANCE_UPDATED", appearance });
  });

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function renderToggleButtons() {
    const isActive = pageState.enabled && !pageState.autoSkipped;
    btnEnable.textContent = isActive ? t("btn_on") : t("btn_off");
    btnEnable.classList.toggle("active", isActive);
    btnAutoPause.classList.toggle("active", pageState.autoPause);
    btnLoop.classList.toggle("active", pageState.loopCurrent);
    if (btnAiAsr) btnAiAsr.classList.toggle("active", !!pageState.aiAsrActive);
    if (btnLyrics) btnLyrics.classList.toggle("active", !!pageState.isLrclibActive || lyricsPanel?.style.display === "block");
  }

  function renderTracks() {
    trackSelect.textContent = "";
    if (!pageState.tracks || pageState.tracks.length === 0) {
      const opt = document.createElement("option");
      opt.textContent = pageState.isWatchPage ? t("opt_no_sub") : t(getSiteEmptyKeys().opt);
      trackSelect.appendChild(opt);
      trackSelect.disabled = true;
      return;
    }
    trackSelect.disabled = false;
    pageState.tracks.forEach((tr, i) => {
      const opt = document.createElement("option");
      opt.value = i;
      opt.textContent = tr.name;
      trackSelect.appendChild(opt);
    });
    trackSelect.value = pageState.currentTrackIndex;
  }

  function renderSubtitles() {
    subList.textContent = "";
    if (!pageState.isWatchPage) {
      const div = document.createElement("div");
      div.className = "lt-empty";
      div.textContent = t(getSiteEmptyKeys().msg);
      subList.appendChild(div);
      return;
    }
    if (pageState.autoSkipped) {
      const div = document.createElement("div");
      div.className = "lt-empty";
      div.textContent = pageState.autoSkipReason || "Video trùng ngôn ngữ của bạn — phụ đề đang tự ẩn để thoáng màn hình.";
      subList.appendChild(div);
      return;
    }
    if (!pageState.subtitles || pageState.subtitles.length === 0) {
      const div = document.createElement("div");
      div.className = "lt-empty";
      div.textContent = pageState.tracks.length > 0 ? t("msg_loading_sub") : t("msg_no_sub");
      subList.appendChild(div);
      return;
    }
    const frag = document.createDocumentFragment();
    pageState.subtitles.forEach((sub, index) => {
      const item = document.createElement("div");
      item.className = "lt-sub-item" + (index === pageState.activeIndex ? " active" : "");
      item.dataset.index = index;

      const timeSpan = document.createElement("span");
      timeSpan.className = "lt-sub-time";
      timeSpan.textContent = formatTime(sub.startMs / 1000);

      const contentDiv = document.createElement("div");
      const origP = document.createElement("div");
      origP.className = "lt-sub-orig";
      origP.textContent = sub.text;

      const transP = document.createElement("div");
      transP.className = "lt-sub-trans";
      transP.textContent = sub.trans || "...";

      contentDiv.append(origP, transP);
      item.append(timeSpan, contentDiv);
      item.addEventListener("click", () => sendToTab({ type: "SEEK_TO", startMs: sub.startMs }));
      frag.appendChild(item);
    });
    subList.appendChild(frag);

    if (pageState.activeIndex !== -1) {
      subList.querySelector(`.lt-sub-item[data-index="${pageState.activeIndex}"]`)?.scrollIntoView({ behavior: "instant", block: "center" });
    }
  }

  function highlightActive(idx) {
    pageState.activeIndex = idx;
    subList.querySelector(".lt-sub-item.active")?.classList.remove("active");
    if (idx !== -1) {
      const el = subList.querySelector(`.lt-sub-item[data-index="${idx}"]`);
      if (el) {
        el.classList.add("active");
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  function closeAllPanelsExcept(keepPanel) {
    if (lyricsPanel && keepPanel !== lyricsPanel) lyricsPanel.style.display = "none";
    if (appearancePanel && keepPanel !== appearancePanel) {
      appearancePanel.style.display = "none";
      btnAppearance.classList.remove("active");
    }
    if (downloadPanel && keepPanel !== downloadPanel) {
      downloadPanel.style.display = "none";
      btnDownload.classList.remove("active");
    }
  }

  async function triggerLrclibFetch(customQuery = "") {
    if (!pageState.isWatchPage) {
      showStatus(t(getSiteEmptyKeys().msg), true);
      return;
    }
    if (btnLrcSearch) btnLrcSearch.disabled = true;
    showStatus("🎵 Đang đua tìm lời bài hát từ 4 nguồn...", false);
    const res = await sendToTab({ type: "LOAD_LRCLIB", customQuery });
    if (btnLrcSearch) btnLrcSearch.disabled = false;
    if (res?.success) {
      pageState.isLrclibActive = true;
      pageState.autoSkipped = false;
      pageState.lrcOffsetMs = res.lrcOffsetMs || 0;
      pageState.lyricsCandidates = res.candidates || [];
      pageState.activeLyricsCandidateId = res.activeCandidateId || "";
      updateOffsetDisplay(pageState.lrcOffsetMs);
      renderLyricsCandidates();
      renderGeoBar();
      if (lrcQuery && !customQuery && res.artistName && res.trackName) {
        lrcQuery.value = `${res.artistName} - ${res.trackName}`;
      }
      renderToggleButtons();
    } else if (res?.error) {
      showStatus(res.error, true);
    }
  }

  if (btnLyrics && lyricsPanel) {
    btnLyrics.addEventListener("click", () => {
      const show = lyricsPanel.style.display === "none";
      closeAllPanelsExcept(show ? lyricsPanel : null);
      lyricsPanel.style.display = show ? "block" : "none";
      if (show) {
        if (lrcQuery && !lrcQuery.value && pageState.videoTitle) lrcQuery.value = pageState.videoTitle;
        updateOffsetDisplay(pageState.lrcOffsetMs || 0);
        renderLyricsCandidates();
        if (!pageState.isLrclibActive && pageState.isWatchPage) triggerLrclibFetch("");
      }
      renderToggleButtons();
    });
  }

  if (btnLrcSearch && lrcQuery) {
    btnLrcSearch.addEventListener("click", () => triggerLrclibFetch(lrcQuery.value.trim()));
    lrcQuery.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); triggerLrclibFetch(lrcQuery.value.trim()); }
    });
  }

  async function shiftOffset(deltaMs, reset = false) {
    const res = await sendToTab({ type: "SHIFT_SUB_OFFSET", deltaMs, reset });
    if (res?.success) {
      pageState.lrcOffsetMs = res.lrcOffsetMs || 0;
      updateOffsetDisplay(pageState.lrcOffsetMs);
    }
  }

  btnOffM1000?.addEventListener("click", () => shiftOffset(-1000));
  btnOffM500?.addEventListener("click", () => shiftOffset(-500));
  btnOffReset?.addEventListener("click", () => shiftOffset(0, true));
  btnOffP500?.addEventListener("click", () => shiftOffset(500));
  btnOffP1000?.addEventListener("click", () => shiftOffset(1000));

  btnEnable.addEventListener("click", () => {
    if (pageState.autoSkipped) {
      pageState.autoSkipped = false;
      pageState.enabled = true;
      renderGeoBar();
      renderToggleButtons();
      sendToTab({ type: "FORCE_ENABLE_VIDEO" });
      return;
    }
    pageState.enabled = !pageState.enabled;
    renderToggleButtons();
    sendToTab({ type: "TOGGLE_STATE", key: "enabled", value: pageState.enabled });
  });
  btnAutoPause.addEventListener("click", () => {
    pageState.autoPause = !pageState.autoPause;
    renderToggleButtons();
    sendToTab({ type: "TOGGLE_STATE", key: "autoPause", value: pageState.autoPause });
  });
  btnLoop.addEventListener("click", () => {
    pageState.loopCurrent = !pageState.loopCurrent;
    renderToggleButtons();
    sendToTab({ type: "TOGGLE_STATE", key: "loopCurrent", value: pageState.loopCurrent });
  });
  btnPrev.addEventListener("click", () => sendToTab({ type: "JUMP_SUB", offset: -1 }));
  btnReplay.addEventListener("click", () => sendToTab({ type: "REPLAY_TOGGLE" }));
  btnNext.addEventListener("click", () => sendToTab({ type: "JUMP_SUB", offset: 1 }));

  trackSelect.addEventListener("change", () => {
    pageState.currentTrackIndex = parseInt(trackSelect.value, 10);
    pageState.isLrclibActive = false;
    pageState.autoSkipped = false;
    pageState.lrcOffsetMs = 0;
    updateOffsetDisplay(0);
    renderGeoBar();
    renderToggleButtons();
    sendToTab({ type: "SELECT_TRACK", index: pageState.currentTrackIndex });
  });

  btnAiAsr?.addEventListener("click", () => sendToTab({ type: "TOGGLE_AI_ASR" }));
  btnOpenSrt?.addEventListener("click", () => {
    api.tabs.create({ url: api.runtime.getURL("options.html#srt") });
    window.close();
  });

  translatorSelect.addEventListener("change", () => {
    settings.provider = translatorSelect.value;
    api.storage.local.set({ ltSettings: settings });
    const needsKey = (settings.provider === "gemini" && !settings.geminiKey) || (settings.provider === "groq" && !settings.groqKey);
    if (needsKey) {
      api.runtime.openOptionsPage();
      window.close();
    } else {
      sendToTab({ type: "SETTINGS_UPDATED", settings, retranslate: true });
    }
  });

  btnAppearance.addEventListener("click", () => {
    const show = appearancePanel.style.display === "none";
    closeAllPanelsExcept(show ? appearancePanel : null);
    appearancePanel.style.display = show ? "block" : "none";
    btnAppearance.classList.toggle("active", show);
    renderToggleButtons();
  });

  btnDownload?.addEventListener("click", () => {
    const show = downloadPanel.style.display === "none";
    closeAllPanelsExcept(show ? downloadPanel : null);
    downloadPanel.style.display = show ? "block" : "none";
    btnDownload.classList.toggle("active", show);
    renderToggleButtons();
  });

  btnDoDownload?.addEventListener("click", async () => {
    if (!pageState.subtitles || pageState.subtitles.length === 0) {
      showStatus(t("msg_no_sub"), true);
      return;
    }
    const res = await sendToTab({ type: "DOWNLOAD_SUBS", format: dlFormat.value });
    if (res?.success) {
      downloadPanel.style.display = "none";
      btnDownload.classList.remove("active");
    }
  });

  btnGear.addEventListener("click", () => {
    api.runtime.openOptionsPage();
    window.close();
  });

  btnRetranslate.addEventListener("click", () => sendToTab({ type: "RETRANSLATE" }));

  api.runtime.onMessage.addListener((msg) => {
    if (msg.type === "LT_ASR_STATE") {
      pageState.aiAsrActive = msg.active;
      renderToggleButtons();
    } else if (msg.type === "LT_ENABLED_STATE") {
      pageState.enabled = !!msg.enabled;
      if (msg.autoSkipped !== undefined) pageState.autoSkipped = !!msg.autoSkipped;
      renderGeoBar();
      renderToggleButtons();
    } else if (msg.type === "LT_AUTO_SKIP_STATE") {
      pageState.autoSkipped = !!msg.autoSkipped;
      pageState.autoSkipReason = msg.autoSkipReason || "";
      if (msg.detectedVideoLang) pageState.detectedVideoLang = msg.detectedVideoLang;
      if (msg.userLocale) pageState.userLocale = msg.userLocale;
      renderGeoBar();
      renderToggleButtons();
      renderSubtitles();
    } else if (msg.type === "LT_POPUP_ACTIVE") {
      highlightActive(msg.activeIndex);
    } else if (msg.type === "LT_POPUP_PATCH_INDICES") {
      const indices = msg.indices || [];
      (msg.translations || []).forEach((tr, k) => {
        const subIdx = indices[k];
        if (subIdx === undefined) return;
        if (pageState.subtitles[subIdx]) pageState.subtitles[subIdx].trans = tr;
        const node = subList.querySelector(`.lt-sub-item[data-index="${subIdx}"] .lt-sub-trans`);
        if (node) node.textContent = tr || "...";
      });
    } else if (msg.type === "LT_POPUP_SYNC") {
      pageState.subtitles = msg.subtitles || [];
      pageState.activeIndex = msg.activeIndex ?? -1;
      if (msg.autoSkipped !== undefined) pageState.autoSkipped = !!msg.autoSkipped;
      if (msg.detectedVideoLang) pageState.detectedVideoLang = msg.detectedVideoLang;
      if (msg.currentTrackIndex !== undefined && msg.currentTrackIndex !== pageState.currentTrackIndex) {
        pageState.currentTrackIndex = msg.currentTrackIndex;
        renderTracks();
      }
      renderGeoBar();
      renderSubtitles();
    } else if (msg.type === "LT_POPUP_STATUS") {
      showStatus(msg.statusMsg, msg.statusIsError);
    } else if (msg.type === "LT_POPUP_FULL_REFRESH") {
      pageState.tracks = msg.tracks || [];
      pageState.currentTrackIndex = msg.currentTrackIndex || 0;
      pageState.subtitles = msg.subtitles || [];
      pageState.activeIndex = -1;
      if (msg.autoSkipped !== undefined) pageState.autoSkipped = !!msg.autoSkipped;
      if (msg.autoSkipReason !== undefined) pageState.autoSkipReason = msg.autoSkipReason;
      if (msg.detectedVideoLang !== undefined) pageState.detectedVideoLang = msg.detectedVideoLang;
      if (msg.userLocale) pageState.userLocale = msg.userLocale;
      renderGeoBar();
      renderToggleButtons();
      renderTracks();
      renderSubtitles();
    }
  });

  (async function init() {
    const stored = await api.storage.local.get(["ltSettings", "ltAppearance"]);
    if (stored?.ltSettings) settings = { ...DEFAULT_SETTINGS, ...stored.ltSettings };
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

    window.applyDtI18n(settings.uiLang || "vi");
    translatorSelect.value = settings.provider;
    fillAppearanceInputs();

    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    activeTabId = tabs[0]?.id || null;
    const tabUrl = tabs[0]?.url || "";
    if (tabUrl.includes("music.youtube.com")) currentSite = "ytmusic";
    else if (tabUrl.includes("youtube.com")) currentSite = "youtube";
    else if (tabUrl.includes("bilibili.com")) currentSite = "bilibili";

    const remote = await sendToTab({ type: "GET_STATE" });
    if (remote) {
      pageState = remote;
      if (remote.site) currentSite = remote.site;
      if (lrcQuery && remote.videoTitle) lrcQuery.value = remote.videoTitle;
      updateOffsetDisplay(remote.lrcOffsetMs || 0);
      showStatus(remote.statusMsg, remote.statusIsError);
    } else {
      pageState.isWatchPage = false;
      try {
        const geoRes = await api.runtime.sendMessage({ type: "GET_GEO_PROFILE", targetLang: settings.targetLang || "auto" });
        if (geoRes?.success) pageState.userLocale = geoRes.resolved;
      } catch {}
    }

    renderGeoBar();
    renderToggleButtons();
    renderTracks();
    renderLyricsCandidates();
    renderSubtitles();
  })();
})();
