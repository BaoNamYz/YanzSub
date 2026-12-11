(function () {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;
  const DTLang = globalThis.DTLang;
  const IS_BILI = location.hostname.includes("bilibili.com");
  const IS_YT_MUSIC = location.hostname === "music.youtube.com";
  const IS_YT = location.hostname.includes("youtube.com");

  function storageGet(keys) {
    if (typeof browser !== "undefined" && browser.storage?.local?.get) {
      return browser.storage.local.get(keys);
    }
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  function storageSet(obj) {
    if (typeof browser !== "undefined" && browser.storage?.local?.set) {
      return browser.storage.local.set(obj);
    }
    return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
  }

  const DEFAULT_SETTINGS = {
    uiLang: "vi",
    provider: "google",
    targetLang: "auto",           // Auto from Geo-IP + browser locale (VN -> vi, JP -> ja, US -> en, etc.)
    autoSkipNativeLang: true,     // Auto-skip subtitles when video matches user's IP/native language worldwide
    autoFallback: true,           // Fallback to Google/Bing if AI hits 429/timeout
    sponsorBlockIntro: true,      // Auto-compensate MV intros via SponsorBlock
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
    overlayStyle: "cinema",       // "cinema" | "outline" | "frosted" | "classic" | "below"
    subOrder: "orig-first",       // "orig-first" | "trans-first"
    displayMode: "both",          // "both" | "orig" | "trans"
    origSize: 15,
    transSize: 14,
    origColor: "#f4f7fc",
    transColor: "#fde68a",
    bgOpacity: 32,                // Light unobtrusive cinema tint
    bottomOffset: 48,
    maxWidth: 70,
    autoControlDodge: true,       // Drop cleanly to bottom edge when controls hide
    glowMode: "none",
    glowSpeed: 1.0,
    glowColor: "#7ef7d6",
    customPos: null,              // { xPct, yPct } when dragged by user
    v3Migrated: true,
    v31Migrated: true
  };

  const state = {
    enabled: true,
    autoSkipped: false,
    autoSkipReason: "",
    manualOverrideVideoId: null,
    autoPause: false,
    loopCurrent: false,
    tracks: [],
    currentTrackIndex: 0,
    subtitles: [],
    rawJson3: null,
    activeIndex: -1,
    pausedAtIndex: -1,
    videoEl: null,
    currentVideoId: null,
    currentVideoTitle: "",
    currentChannel: "",
    defaultAudioLang: "",
    currentLang: IS_BILI ? "zh-CN" : "auto",
    detectedVideoLang: "",
    userLocale: null,
    geoProfile: null,
    translateRunId: 0,
    isTranslating: false,
    aiAsrActive: false,
    isLrclibActive: false,
    lyricsCandidates: [],
    activeLyricsCandidateId: "",
    lrcOffsetMs: 0,
    statusMsg: "",
    statusIsError: false,
    ytDomSubActive: false,
    biliDomSubActive: false,
    settings: { ...DEFAULT_SETTINGS },
    appearance: { ...DEFAULT_APPEARANCE }
  };

  function sendBgMessage(payload) {
    if (typeof browser !== "undefined" && browser.runtime?.sendMessage) {
      return browser.runtime.sendMessage(payload);
    }
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(res);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function notifyPopup(payload) {
    try {
      const p = api.runtime.sendMessage(payload);
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {}
  }

  function setStatus(msg, isError = false) {
    state.statusMsg = msg;
    state.statusIsError = isError;
    updatePlayerToggleBtn();
    notifyPopup({ type: "LT_POPUP_STATUS", statusMsg: msg, statusIsError: isError });
  }

  function cancelActiveTranslation() {
    state.translateRunId++;
    state.isTranslating = false;
  }

  function getEffectiveTargetLang() {
    if (state.userLocale?.effectiveTargetLang) return state.userLocale.effectiveTargetLang;
    const cfg = DTLang.normalizeLangCode(state.settings.targetLang);
    if (cfg && cfg !== "auto") return cfg;
    return DTLang.normalizeLangCode(navigator.language || "en") || "en";
  }

  async function refreshUserLocale(forceRefresh = false) {
    try {
      const res = await sendBgMessage({
        type: "GET_GEO_PROFILE",
        forceRefresh,
        targetLang: state.settings.targetLang || "auto"
      });
      if (res?.success && res.resolved) {
        state.geoProfile = res.profile;
        state.userLocale = res.resolved;
        return state.userLocale;
      }
    } catch {}
    state.userLocale = DTLang.resolveUserLocale(null, navigator.language || "en", state.settings.targetLang || "auto");
    return state.userLocale;
  }

  const localeReadyPromise = (async () => {
    try {
      const res = await storageGet(["ltSettings", "ltAppearance"]);
      if (res?.ltSettings) {
        state.settings = { ...DEFAULT_SETTINGS, ...res.ltSettings };
        state.autoPause = !!state.settings.defaultAutoPause;
      }
      if (res?.ltAppearance) {
        const app = { ...DEFAULT_APPEARANCE, ...res.ltAppearance };
        let dirty = false;
        if (!res.ltAppearance.v3Migrated) {
          app.overlayStyle = app.overlayStyle || "cinema";
          app.bgOpacity = res.ltAppearance.bgOpacity === 82 ? 32 : (app.bgOpacity ?? 32);
          app.v3Migrated = true;
          dirty = true;
        }
        if (!res.ltAppearance.v31Migrated) {
          if (app.origSize >= 19) app.origSize = 15;
          if (app.transSize >= 15) app.transSize = 14;
          if (app.maxWidth >= 80) app.maxWidth = 70;
          if (app.bottomOffset === 56 || app.bottomOffset === 58) app.bottomOffset = 48;
          if (app.bgOpacity === 36) app.bgOpacity = 32;
          app.v31Migrated = true;
          dirty = true;
        }
        if (dirty) storageSet({ ltAppearance: app });
        state.appearance = app;
      } else {
        storageSet({ ltAppearance: { ...DEFAULT_APPEARANCE } });
      }
    } catch {}
    await refreshUserLocale(false);
    applyAppearanceToOverlay();
  })();

  api.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local") return;
    if (changes.ltAppearance?.newValue) {
      state.appearance = { ...DEFAULT_APPEARANCE, ...changes.ltAppearance.newValue };
      applyAppearanceToOverlay();
      remountOverlayForStyle();
      if (state.activeIndex !== -1 && isOverlayAllowed()) renderOverlay(state.subtitles[state.activeIndex]);
    }
    if (changes.ltSettings?.newValue) {
      const oldS = state.settings;
      const newS = { ...DEFAULT_SETTINGS, ...changes.ltSettings.newValue };
      state.settings = newS;
      await refreshUserLocale(false);
      syncNativeSubVisibility();

      if (oldS.autoSkipNativeLang !== newS.autoSkipNativeLang || oldS.targetLang !== newS.targetLang) {
        state.manualOverrideVideoId = null;
        await reevaluateAutoSkipForCurrentVideo();
      }

      if (IS_YT && !state.isLrclibActive && oldS.mergeShortSubs !== newS.mergeShortSubs && state.rawJson3) {
        cancelActiveTranslation();
        state.subtitles = parseJson3Events(state.rawJson3);
        state.activeIndex = -1;
        state.pausedAtIndex = -1;
        if (!state.autoSkipped) retranslateAll();
      } else if (
        !state.autoSkipped &&
        (oldS.provider !== newS.provider || oldS.targetLang !== newS.targetLang || oldS.customPrompt !== newS.customPrompt) &&
        state.subtitles.length > 0
      ) {
        retranslateAll();
      }
    }
  });

  // ============================================================
  // DOM / PLAYER HELPERS (YOUTUBE WATCH, SHORTS, MUSIC, BILIBILI)
  // ============================================================
  let overlayEl = null;
  let belowDockEl = null;
  let popupEl = null;
  let syncRafId = null;
  let activeWordEls = [];
  let lastGlowWordIdx = -2;
  let activeUsesRealTiming = false;
  let asrLoopTimer = null;
  let currentRecorder = null;
  let playerToggleBtn = null;
  let playerToggleImg = null;
  let playerToggleSlash = null;
  let playerToggleBar = null;
  let controlsObserver = null;
  let resizeObserver = null;
  let observedPlayerEl = null;

  let ytObservedCaptionWrap = null;
  let ytDomObserver = null;
  let lastYtDomText = "";
  let ytDomDebounceTimer = null;
  const ytDomCache = new Map();

  let biliObservedWrap = null;
  let biliDomObserver = null;
  let lastBiliUrl = location.href;
  let lastBiliDomText = "";
  const biliFetchedUrls = new Set();
  const biliDomCache = new Map();

  function isShortsPage() {
    return IS_YT && window.location.pathname.startsWith("/shorts/");
  }

  function isWatchPage() {
    if (IS_YT) {
      return window.location.pathname === "/watch" || isShortsPage() || IS_YT_MUSIC;
    }
    if (IS_BILI) {
      return /\/(video|bangumi\/play|list|festival|medialist|watchlater|cheese\/play)\//.test(location.pathname);
    }
    return false;
  }

  function isFullscreen() {
    if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement) return true;
    if (IS_YT) {
      if (document.querySelector("ytd-watch-flexy[fullscreen]")) return true;
      const pc = observedPlayerEl || document.querySelector("ytd-watch-flexy #movie_player") || document.getElementById("movie_player");
      if (pc?.classList?.contains("ytp-fullscreen")) return true;
    }
    if (IS_BILI) {
      if (document.querySelector(".bpx-state-full, .bpx-state-web-full, .mode-fullscreen, .mode-webfullscreen")) return true;
    }
    return false;
  }

  function isVisibleBox(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 50 && r.height > 50;
  }

  function getVideoElement() {
    if (IS_YT) {
      if (isShortsPage()) {
        return (
          document.querySelector("ytd-reel-video-renderer[is-active] video") ||
          document.querySelector("#shorts-player video") ||
          document.querySelector("video.html5-main-video")
        );
      }
      const watchVids = [
        document.querySelector("ytd-watch-flexy #movie_player video.html5-main-video"),
        document.querySelector("#player-full-bleed-container video.html5-main-video"),
        ...document.querySelectorAll("video.html5-main-video"),
        ...document.querySelectorAll("video")
      ].filter(Boolean);
      const visiblePlaying = watchVids.find((v) => isVisibleBox(v) && !v.paused);
      if (visiblePlaying) return visiblePlaying;
      const visible = watchVids.find((v) => isVisibleBox(v));
      return visible || watchVids[0] || null;
    }
    if (IS_BILI) {
      return document.querySelector(".bpx-player-video-wrap video, .bilibili-player-video video, video");
    }
    return null;
  }

  function getPlayerContainer() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
    if (IS_YT) {
      if (isShortsPage()) {
        const sCandidates = [
          state.videoEl?.closest?.(".html5-video-player"),
          document.querySelector("ytd-reel-video-renderer[is-active] #shorts-player"),
          document.querySelector("#shorts-player"),
          document.querySelector("ytd-reel-video-renderer[is-active] #player-container"),
          document.getElementById("movie_player")
        ].filter(Boolean);
        return sCandidates.find(isVisibleBox) || sCandidates[0] || null;
      }

      const activeVid = getVideoElement();
      const vidPlayer = activeVid?.closest?.(".html5-video-player");
      if (vidPlayer && isVisibleBox(vidPlayer)) return vidPlayer;

      const candidates = [
        document.querySelector("ytd-watch-flexy #movie_player"),
        document.querySelector("#player-full-bleed-container #movie_player"),
        document.querySelector("#player-container #movie_player"),
        ...document.querySelectorAll("#movie_player, .html5-video-player"),
        document.querySelector("#player.ytmusic-player-page")
      ].filter(Boolean);
      const visible = candidates.find(isVisibleBox);
      if (visible) return visible;
      if (fsEl && fsEl.tagName !== "VIDEO") return fsEl;
      return candidates[0] || null;
    }
    if (IS_BILI) {
      const candidates = [
        fsEl && fsEl.tagName !== "VIDEO" ? (fsEl.querySelector?.(".bpx-player-video-area") || fsEl) : null,
        document.querySelector(".bpx-player-video-area"),
        document.querySelector(".bilibili-player-video-area"),
        document.querySelector(".bpx-player-container")
      ].filter(Boolean);
      return candidates.find(isVisibleBox) || candidates[0] || null;
    }
    return null;
  }

  function isOverlayAllowed() {
    return Boolean(state.enabled && !state.autoSkipped);
  }

  function hasActiveDuazSubs() {
    return state.subtitles.length > 0 || state.ytDomSubActive || state.biliDomSubActive;
  }

  function syncNativeSubVisibility() {
    const shouldHide = isOverlayAllowed() && state.settings.autoHideYtSubs && hasActiveDuazSubs();
    document.body?.classList.toggle("lt-hide-yt-subs", shouldHide);
    document.body?.classList.toggle("lt-is-shorts", isShortsPage());
  }

  function getVideoMusicMeta() {
    const titleEl =
      document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ||
      document.querySelector("#title h1 yt-formatted-string") ||
      document.querySelector("ytmusic-player-bar .title") ||
      document.querySelector("h1.video-title") ||
      document.querySelector(".video-title");
    const title = (state.currentVideoTitle || titleEl?.textContent || document.title || "")
      .replace(/^\(\d+\)\s*/, "")
      .replace(/\s*-\s*YouTube$/i, "")
      .replace(/_哔哩哔哩_bilibili$/i, "")
      .trim();

    const chEl =
      document.querySelector("#owner #channel-name a") ||
      document.querySelector("ytd-video-owner-renderer ytd-channel-name a") ||
      document.querySelector("ytmusic-player-bar .byline a") ||
      document.querySelector(".up-name");
    const channel = (state.currentChannel || chEl?.textContent || "").replace(/\s*-\s*Topic$/i, "").trim();

    const v = state.videoEl || getVideoElement();
    const duration = v && Number.isFinite(v.duration) ? Math.round(v.duration) : 0;
    const videoId = IS_YT
      ? (isShortsPage() ? location.pathname.split("/shorts/")[1]?.split(/[/?#]/)[0] : new URLSearchParams(window.location.search).get("v")) || state.currentVideoId || ""
      : (state.currentVideoId || location.pathname);
    return { videoId, title, channel, duration };
  }

  // ============================================================
  // SMART GEO-IP + NATIVE LANGUAGE AUTO-SKIP ENGINE
  // ============================================================
  async function detectLangViaBg(sampleText) {
    const cleaned = String(sampleText || "").trim();
    if (cleaned.length < 3) return { lang: "", confidence: 0 };
    const localHeur = DTLang.detectLanguageHeuristic(cleaned);
    if (localHeur.lang && localHeur.confidence >= 0.92) return localHeur;
    try {
      const res = await sendBgMessage({ type: "DETECT_LANGUAGE", text: cleaned });
      if (res?.success && res.lang) return { lang: res.lang, confidence: res.confidence || 0 };
    } catch {}
    return localHeur;
  }

  function applyAutoSkipState(shouldSkip, reason, detectedLang) {
    state.autoSkipped = shouldSkip;
    state.autoSkipReason = reason || "";
    if (detectedLang && detectedLang !== "auto") state.detectedVideoLang = detectedLang;

    if (shouldSkip) {
      cancelActiveTranslation();
      if (overlayEl) overlayEl.style.display = "none";
      if (belowDockEl) belowDockEl.style.display = "none";
      setStatus(reason, false);
    } else {
      if (belowDockEl && shouldUseBelowDock()) belowDockEl.style.display = "flex";
    }
    syncNativeSubVisibility();
    updatePlayerToggleBtn();
    notifyPopup({
      type: "LT_AUTO_SKIP_STATE",
      autoSkipped: state.autoSkipped,
      autoSkipReason: state.autoSkipReason,
      detectedVideoLang: state.detectedVideoLang,
      userLocale: state.userLocale
    });
  }

  async function evaluateAndApplyAutoSkip({ subSampleText = "", trackLang = "", audioLang = "", title = "" }) {
    await localeReadyPromise;
    const vid = state.currentVideoId || getVideoMusicMeta().videoId;

    // User manually forced subtitles ON for this video -> never auto-skip
    if (vid && state.manualOverrideVideoId === vid) {
      applyAutoSkipState(false, "", state.detectedVideoLang);
      return { shouldSkip: false, videoLang: state.detectedVideoLang || trackLang || "auto" };
    }

    const subDet = subSampleText ? await detectLangViaBg(subSampleText) : { lang: "", confidence: 0 };
    const titleDet = !subDet.lang && title ? await detectLangViaBg(title) : { lang: "", confidence: 0 };

    const decision = DTLang.evaluateAutoSkip({
      userLocale: state.userLocale,
      autoSkipNativeLang: state.settings.autoSkipNativeLang !== false,
      detectedSubLang: subDet.lang,
      detectedSubConfidence: subDet.confidence,
      trackLang,
      audioLang,
      titleLang: titleDet.lang,
      titleConfidence: titleDet.confidence
    });

    if (decision.shouldSkip) {
      const langInfo = DTLang.getLangInfo(decision.videoLang);
      const cc = decision.matchedCountry ? `${decision.matchedCountry}/` : "";
      const reason = `🌐 Tự ẩn phụ đề (${cc}${langInfo.nativeName} khớp ngôn ngữ video) — bấm logo để bật thủ công`;
      applyAutoSkipState(true, reason, decision.videoLang);
    } else {
      applyAutoSkipState(false, "", decision.videoLang);
    }
    return decision;
  }

  async function reevaluateAutoSkipForCurrentVideo() {
    if (!isWatchPage()) return;
    const sample = DTLang.sampleSubtitlesEvenly(state.subtitles, 24);
    const curTrack = state.tracks[state.currentTrackIndex];
    const dec = await evaluateAndApplyAutoSkip({
      subSampleText: sample,
      trackLang: curTrack?.languageCode || "",
      audioLang: state.defaultAudioLang,
      title: state.currentVideoTitle || getVideoMusicMeta().title
    });
    if (!dec.shouldSkip && state.enabled) {
      if (state.subtitles.length > 0) {
        checkSubtitleTick();
        if (state.activeIndex !== -1) renderOverlay(state.subtitles[state.activeIndex]);
      } else if (IS_YT && state.tracks.length > 0) {
        window.postMessage({ type: "LT_ACTIVATE_DEFAULT_TRACK", track: state.tracks[state.currentTrackIndex] }, "*");
      }
    }
  }

  // ============================================================
  // PLAYER CONTROL BAR TOGGLE BUTTON
  // ============================================================
  const PLAYER_ICON_DATA_URI = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+CiAgPGRlZnM+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InlzLWJnIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMwYjQ2ZTUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiMxZDhjZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMzhiZGY4Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJ5cy1zaGluZSIgeDE9IjAiIHkxPSIwIiB4Mj0iMCIgeTI9IjEiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIiBzdG9wLW9wYWNpdHk9IjAuMjQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIiBzdG9wLW9wYWNpdHk9IjAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8ZmlsdGVyIGlkPSJ5cy1kcm9wIiB4PSItMTUlIiB5PSItMTUlIiB3aWR0aD0iMTMwJSIgaGVpZ2h0PSIxMzUlIj4KICAgICAgPGZlRHJvcFNoYWRvdyBkeD0iMCIgZHk9IjEuNSIgc3RkRGV2aWF0aW9uPSIxLjQiIGZsb29kLWNvbG9yPSIjMDYyMjcwIiBmbG9vZC1vcGFjaXR5PSIwLjM0Ii8+CiAgICA8L2ZpbHRlcj4KICA8L2RlZnM+CiAgPHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTUiIGZpbGw9InVybCgjeXMtYmcpIi8+CiAgPHBhdGggZD0iTTE1IDIgSDQ5IEExMyAxMyAwIDAgMSA2MiAxNSBWMjUgUTMyIDMzIDIgMjUgVjE1IEExMyAxMyAwIDAgMSAxNSAyIFoiIGZpbGw9InVybCgjeXMtc2hpbmUpIi8+CiAgPHJlY3QgeD0iMiIgeT0iMiIgd2lkdGg9IjYwIiBoZWlnaHQ9IjYwIiByeD0iMTMuNSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4yNiIgc3Ryb2tlLXdpZHRoPSIxLjgiLz4KICA8IS0tIENlbnRlcmVkIGdlb21ldHJpYyB3aGl0ZSBZIG1vbm9ncmFtIC0tPgogIDxwYXRoIGQ9Ik0xOS41IDE1IEwzMiAzMC41IEw0NC41IDE1IE0zMiAzMC41IEwzMiA0MS41IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iNi42IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbHRlcj0idXJsKCN5cy1kcm9wKSIvPgogIDwhLS0gQ2xlYW4gYnJlYXRoaW5nLXJvb20gc3BhcmsgdG9wLXJpZ2h0IC0tPgogIDxwYXRoIGQ9Ik01Mi41IDkuNSBMNTMuNCAxMS45IEw1NS44IDEyLjggTDUzLjQgMTMuNyBMNTIuNSAxNi4xIEw1MS42IDEzLjcgTDQ5LjIgMTIuOCBMNTEuNiAxMS45IFoiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC45NSIvPgogIDwhLS0gQ3Jpc3AgZHVhbC1zdWJ0aXRsZSBiYXJzIC0tPgogIDxyZWN0IHg9IjE0IiB5PSI0OC4yIiB3aWR0aD0iMzYiIGhlaWdodD0iNC4yIiByeD0iMi4xIiBmaWxsPSIjZmZmZmZmIiBmaWx0ZXI9InVybCgjeXMtZHJvcCkiLz4KICA8cmVjdCB4PSIyMSIgeT0iNTQuNiIgd2lkdGg9IjIyIiBoZWlnaHQ9IjMuMiIgcng9IjEuNiIgZmlsbD0iI2RiZWFmZSIgZmlsbC1vcGFjaXR5PSIwLjkyIi8+Cjwvc3ZnPg==";

  function updatePlayerToggleBtn() {
    if (!playerToggleBtn) return;
    const active = isOverlayAllowed();
    playerToggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    if (state.autoSkipped) {
      playerToggleBtn.title = `YanzSub: ${state.autoSkipReason || "Tự ẩn do cùng ngôn ngữ (Bấm để bật)"}`;
    } else if (state.statusIsError && state.statusMsg) {
      playerToggleBtn.title = `YanzSub: ${state.statusMsg}`;
    } else {
      playerToggleBtn.title = state.enabled
        ? "YanzSub: Đang bật phụ đề (Bấm để tắt)"
        : "YanzSub: Đang tắt phụ đề (Bấm để bật)";
    }
    if (playerToggleImg) {
      playerToggleImg.style.opacity = active ? "1" : (state.autoSkipped ? "0.62" : "0.4");
      playerToggleImg.style.filter = active ? "none" : (state.autoSkipped ? "saturate(45%)" : "grayscale(100%)");
    }
    if (playerToggleSlash) playerToggleSlash.style.display = (!state.enabled && !state.autoSkipped) ? "block" : "none";
    if (playerToggleBar) {
      playerToggleBar.style.opacity = active ? "1" : (state.autoSkipped ? "0.7" : "0");
      playerToggleBar.style.background = state.autoSkipped ? "#93c5fd" : "#38bdf8";
    }
  }

  function forceEnableCurrentVideo() {
    const vid = state.currentVideoId || getVideoMusicMeta().videoId;
    if (vid) state.manualOverrideVideoId = vid;
    state.enabled = true;
    state.autoSkipped = false;
    state.autoSkipReason = "";
    ensureOverlayUI();
    syncNativeSubVisibility();
    updatePlayerToggleBtn();
    setStatus("", false);

    if (state.subtitles.length > 0) {
      checkSubtitleTick();
      if (state.activeIndex !== -1) renderOverlay(state.subtitles[state.activeIndex]);
      const needsTrans = state.subtitles.some((s) => s.text && !s.trans);
      if (needsTrans) translateAllSubtitles(state.currentLang);
    } else if (IS_YT) {
      if (state.tracks.length > 0) {
        setStatus("Đang tải phụ đề từ YouTube...", false);
        window.postMessage({ type: "LT_ACTIVATE_DEFAULT_TRACK", track: state.tracks[state.currentTrackIndex] }, "*");
      }
      lastYtDomText = "";
      handleYtDomTextChange();
    } else if (IS_BILI) {
      lastBiliDomText = "";
      handleBiliDomTextChange();
    }

    notifyPopup({
      type: "LT_ENABLED_STATE",
      enabled: state.enabled,
      autoSkipped: false
    });
  }

  function setEnabledState(val) {
    if (val && state.autoSkipped) {
      forceEnableCurrentVideo();
      return;
    }
    state.enabled = !!val;
    if (!state.enabled) {
      if (overlayEl) overlayEl.style.display = "none";
      if (belowDockEl) belowDockEl.style.display = "none";
    } else {
      ensureOverlayUI();
      if (belowDockEl && shouldUseBelowDock()) belowDockEl.style.display = "flex";
      if (state.subtitles.length > 0) {
        checkSubtitleTick();
        if (state.activeIndex !== -1) renderOverlay(state.subtitles[state.activeIndex]);
      } else if (IS_YT) {
        lastYtDomText = "";
        handleYtDomTextChange();
      } else if (IS_BILI) {
        lastBiliDomText = "";
        handleBiliDomTextChange();
      }
    }
    syncNativeSubVisibility();
    updatePlayerToggleBtn();
    notifyPopup({ type: "LT_ENABLED_STATE", enabled: state.enabled, autoSkipped: state.autoSkipped });
  }

  function createPlayerToggleBtn() {
    const btn = document.createElement(IS_YT ? "button" : "div");
    if (IS_YT) btn.type = "button";
    else {
      btn.setAttribute("role", "button");
      btn.setAttribute("tabindex", "0");
    }
    btn.id = "lt-player-toggle-btn";
    btn.className = IS_YT ? "ytp-button lt-player-toggle-btn" : "bpx-player-ctrl-btn lt-player-toggle-btn";
    btn.style.cssText = IS_YT
      ? "position:relative;display:inline-flex;align-items:center;justify-content:center;vertical-align:top;cursor:pointer;background:transparent;border:none;padding:0;"
      : "position:relative;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:30px;height:26px;margin:0 6px;cursor:pointer;background:transparent;border:none;padding:0;vertical-align:middle;z-index:20;";

    const img = document.createElement("img");
    img.src = PLAYER_ICON_DATA_URI;
    img.alt = "YanzSub";
    img.draggable = false;
    img.style.cssText = IS_YT
      ? "width:22px;height:22px;border-radius:5px;object-fit:contain;pointer-events:none;transition:opacity 0.15s ease,filter 0.15s ease;"
      : "width:20px;height:20px;border-radius:5px;object-fit:contain;pointer-events:none;display:block;transition:opacity 0.15s ease,filter 0.15s ease;";

    const svgNS = "http://www.w3.org/2000/svg";
    const slashSvg = document.createElementNS(svgNS, "svg");
    slashSvg.setAttribute("viewBox", "0 0 24 24");
    slashSvg.setAttribute("width", IS_YT ? "24" : "22");
    slashSvg.setAttribute("height", IS_YT ? "24" : "22");
    slashSvg.style.cssText = "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;display:none;";

    const slashLine = document.createElementNS(svgNS, "line");
    slashLine.setAttribute("x1", "4");
    slashLine.setAttribute("y1", "20");
    slashLine.setAttribute("x2", "20");
    slashLine.setAttribute("y2", "4");
    slashLine.setAttribute("stroke", "#ff5c5c");
    slashLine.setAttribute("stroke-width", "2.4");
    slashLine.setAttribute("stroke-linecap", "round");
    slashSvg.appendChild(slashLine);

    const bar = document.createElement("span");
    bar.style.cssText = IS_YT
      ? "position:absolute;bottom:4px;left:50%;transform:translateX(-50%);width:18px;height:2.5px;border-radius:2px;background:#38bdf8;pointer-events:none;transition:opacity 0.15s ease;"
      : "position:absolute;bottom:0px;left:50%;transform:translateX(-50%);width:16px;height:2px;border-radius:2px;background:#38bdf8;pointer-events:none;transition:opacity 0.15s ease;";

    btn.append(img, slashSvg, bar);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (state.autoSkipped) forceEnableCurrentVideo();
      else setEnabledState(!state.enabled);
    });

    playerToggleImg = img;
    playerToggleSlash = slashSvg;
    playerToggleBar = bar;
    return btn;
  }

  function ensurePlayerToggleButton() {
    if (!isWatchPage()) return;
    let anchor = null;
    let container = null;
    if (IS_YT) {
      const player = getPlayerContainer() || document;
      anchor = player.querySelector(".ytp-subtitles-button");
      container = anchor?.parentNode || player.querySelector(".ytp-right-controls-left") || player.querySelector(".ytp-right-controls");
    } else if (IS_BILI) {
      container =
        document.querySelector(".bpx-player-control-bottom-right") ||
        document.querySelector(".squirtle-controller-wrap-right") ||
        document.querySelector(".bilibili-player-video-control-bottom-right");
      if (container) {
        anchor =
          container.querySelector(".bpx-player-ctrl-subtitle") ||
          container.querySelector('[aria-label*="字幕"]') ||
          container.querySelector(".bpx-player-ctrl-volume") ||
          container.querySelector(".bpx-player-ctrl-setting");
        while (anchor && anchor.parentNode && anchor.parentNode !== container) {
          anchor = anchor.parentNode;
        }
      }
    }
    if (!container) return;

    if (playerToggleBtn && playerToggleBtn.parentNode === container) {
      updatePlayerToggleBtn();
      return;
    }

    if (!playerToggleBtn) playerToggleBtn = createPlayerToggleBtn();
    if (anchor && anchor.parentNode === container) {
      container.insertBefore(playerToggleBtn, anchor);
    } else {
      container.prepend(playerToggleBtn);
    }
    updatePlayerToggleBtn();
  }

  // ============================================================
  // UNOBTRUSIVE CINEMA OVERLAY + BELOW-VIDEO DOCK + DRAG-TO-MOVE
  // ============================================================
  function hexToRgbStr(hex) {
    const h = String(hex || "#7ef7d6").replace("#", "").trim();
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return "126, 247, 214";
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  function shouldUseBelowDock() {
    return state.appearance.overlayStyle === "below" && !isFullscreen() && !isShortsPage() && !IS_YT_MUSIC;
  }

  function findBelowDockAnchor() {
    if (IS_YT) {
      return document.querySelector("#below") || document.querySelector("#primary-inner #player")?.nextElementSibling;
    }
    if (IS_BILI) {
      return document.querySelector("#arc_toolbar_report") || document.querySelector(".video-toolbar-container");
    }
    return null;
  }

  function ensureBelowDock() {
    if (!belowDockEl) {
      belowDockEl = document.createElement("div");
      belowDockEl.id = "lt-below-dock";
      belowDockEl.style.display = "none";
    }
    const anchor = findBelowDockAnchor();
    if (!anchor || !anchor.parentNode) return false;
    if (belowDockEl.parentNode !== anchor.parentNode) {
      if (IS_YT && anchor.id === "below") {
        anchor.prepend(belowDockEl);
      } else {
        anchor.parentNode.insertBefore(belowDockEl, anchor);
      }
    }
    return true;
  }

  function getOverlayMountHost() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
    if (fsEl) {
      // Mount directly inside the Fullscreen Top Layer host with position:fixed
      // so #movie_player's z-index:0 stacking context and overflow:hidden can NEVER clip or hide subtitles!
      if (fsEl === document.documentElement && document.body) {
        return { host: document.body, useFixed: true };
      }
      if (fsEl.tagName !== "VIDEO") {
        return { host: fsEl, useFixed: true };
      }
    }
    return { host: getPlayerContainer(), useFixed: false };
  }

  function remountOverlayForStyle() {
    if (!overlayEl) return;
    const inFs = isFullscreen();
    overlayEl.classList.toggle("lt-in-fullscreen", inFs);

    if (shouldUseBelowDock() && ensureBelowDock()) {
      overlayEl.classList.remove("lt-fullscreen-fixed");
      if (overlayEl.parentNode !== belowDockEl) belowDockEl.appendChild(overlayEl);
      belowDockEl.style.display = isOverlayAllowed() && overlayEl.style.display !== "none" ? "flex" : "none";
      overlayEl.classList.remove("lt-custom-pos");
      overlayEl.style.left = "";
      overlayEl.style.top = "";
    } else {
      if (belowDockEl) belowDockEl.style.display = "none";
      const { host, useFixed } = getOverlayMountHost();
      overlayEl.classList.toggle("lt-fullscreen-fixed", Boolean(useFixed));
      if (host && overlayEl.parentNode !== host) {
        host.appendChild(overlayEl);
      }
      applyCustomPosToOverlay();
    }
  }

  function applyCustomPosToOverlay() {
    if (!overlayEl) return;
    const pos = state.appearance.customPos;
    if (!shouldUseBelowDock() && pos && typeof pos.xPct === "number" && typeof pos.yPct === "number") {
      overlayEl.classList.add("lt-custom-pos");
      overlayEl.style.left = `${Math.max(8, Math.min(92, pos.xPct))}%`;
      overlayEl.style.top = `${Math.max(8, Math.min(92, pos.yPct))}%`;
    } else {
      overlayEl.classList.remove("lt-custom-pos");
      overlayEl.style.left = "";
      overlayEl.style.top = "";
    }
  }

  function updateResponsiveScale(playerEl) {
    if (!overlayEl) return;
    const inFs = isFullscreen();
    const w = (playerEl && playerEl.clientWidth) || (inFs ? window.innerWidth : 960);
    // Compact cinema scaling: ~0.86 small window, ~0.94 normal 960px, up to ~1.22 in 1080p/2K fullscreen
    const maxScale = inFs ? 1.24 : 1.08;
    const scale = Math.max(0.84, Math.min(maxScale, 0.86 + Math.max(0, w - 640) / 3600));
    overlayEl.style.setProperty("--lt-scale", scale.toFixed(3));
  }

  let lastKnownFullscreen = false;

  function updateControlsHiddenState() {
    if (!overlayEl || !observedPlayerEl) return;
    const nowFs = isFullscreen();
    if (nowFs !== lastKnownFullscreen) {
      lastKnownFullscreen = nowFs;
      remountOverlayForStyle();
      updateResponsiveScale(observedPlayerEl);
      ensurePopupHost();
    } else {
      overlayEl.classList.toggle("lt-in-fullscreen", nowFs);
    }
    if (!state.appearance.autoControlDodge) {
      overlayEl.classList.remove("lt-controls-hidden");
      return;
    }
    const hidden = IS_YT
      ? observedPlayerEl.classList.contains("ytp-autohide")
      : observedPlayerEl.classList.contains("bpx-state-no-cursor");
    overlayEl.classList.toggle("lt-controls-hidden", hidden);
  }

  function observePlayerChrome(playerEl) {
    if (!playerEl || observedPlayerEl === playerEl) return;
    observedPlayerEl = playerEl;

    if (controlsObserver) controlsObserver.disconnect();
    controlsObserver = new MutationObserver(updateControlsHiddenState);
    controlsObserver.observe(playerEl, { attributes: true, attributeFilter: ["class"] });
    updateControlsHiddenState();

    if (resizeObserver) resizeObserver.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => updateResponsiveScale(playerEl));
      resizeObserver.observe(playerEl);
    }
    updateResponsiveScale(playerEl);
  }

  let layoutSyncTimer = null;
  function onFullscreenOrLayoutChange() {
    const syncNow = () => {
      if (!isWatchPage()) return;
      const pc = getPlayerContainer();
      if (pc && pc !== observedPlayerEl) observePlayerChrome(pc);
      bindVideoEvents();
      if (overlayEl) {
        remountOverlayForStyle();
        updateResponsiveScale(pc || observedPlayerEl);
        updateControlsHiddenState();
        if (isOverlayAllowed() && state.activeIndex !== -1 && state.subtitles[state.activeIndex] && overlayEl.style.display === "none") {
          renderOverlay(state.subtitles[state.activeIndex]);
        }
      }
      ensurePopupHost();
    };
    syncNow();
    setTimeout(syncNow, 120);
    setTimeout(syncNow, 420);
  }

  document.addEventListener("fullscreenchange", onFullscreenOrLayoutChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenOrLayoutChange);
  document.addEventListener("mozfullscreenchange", onFullscreenOrLayoutChange);
  window.addEventListener("resize", () => {
    if (layoutSyncTimer) clearTimeout(layoutSyncTimer);
    layoutSyncTimer = setTimeout(onFullscreenOrLayoutChange, 120);
  });

  function applyAppearanceToOverlay() {
    if (!overlayEl) return;
    const a = state.appearance;
    const opacity = Math.max(0, Math.min(0.95, (a.bgOpacity ?? 32) / 100));
    const style = a.overlayStyle || "cinema";

    overlayEl.classList.remove("lt-style-cinema", "lt-style-outline", "lt-style-frosted", "lt-style-classic");
    overlayEl.classList.add(`lt-style-${style === "below" ? "cinema" : style}`);

    overlayEl.style.setProperty("--lt-orig-size", (a.origSize || 15) + "px");
    overlayEl.style.setProperty("--lt-trans-size", (a.transSize || 14) + "px");
    overlayEl.style.setProperty("--lt-orig-color", a.origColor || "#f4f7fc");
    overlayEl.style.setProperty("--lt-trans-color", a.transColor || "#fde68a");
    overlayEl.style.setProperty("--lt-bottom", (a.bottomOffset ?? 48) + "px");
    overlayEl.style.setProperty("--lt-max-width", (a.maxWidth ?? 70) + "%");
    overlayEl.style.setProperty("--lt-bg-alpha", String(opacity));

    const gm = a.glowMode || "none";
    const isGlow = gm === "lyric" || gm === "spotify" || gm === "wave";
    overlayEl.classList.toggle("lt-glow-on", isGlow);
    overlayEl.classList.toggle("lt-glow-wave", gm === "wave");
    const spd = Math.max(0.5, Math.min(3.0, parseFloat(a.glowSpeed) || 1.0));
    overlayEl.style.setProperty("--lt-wave-dur", (2.8 / spd).toFixed(2) + "s");
    const glowHex = a.glowColor || "#7ef7d6";
    overlayEl.style.setProperty("--lt-glow-color", glowHex);
    overlayEl.style.setProperty("--lt-glow-rgb", hexToRgbStr(glowHex));

    applyCustomPosToOverlay();
    updateControlsHiddenState();
  }

  function createMiniToolbar() {
    const bar = document.createElement("div");
    bar.className = "lt-mini-bar";

    const dragBtn = document.createElement("button");
    dragBtn.type = "button";
    dragBtn.className = "lt-mini-btn lt-mini-drag";
    dragBtn.textContent = "⠿";
    dragBtn.title = "Kéo di chuyển vị trí phụ đề (Double-click để căn giữa đáy)";

    let dragState = null;
    dragBtn.addEventListener("pointerdown", (e) => {
      if (shouldUseBelowDock()) return;
      e.preventDefault();
      e.stopPropagation();
      const player = getPlayerContainer();
      if (!overlayEl || (!player && !overlayEl.classList.contains("lt-fullscreen-fixed"))) return;
      const pRect = overlayEl.classList.contains("lt-fullscreen-fixed")
        ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
        : player.getBoundingClientRect();
      const oRect = overlayEl.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        pRect,
        offsetX: e.clientX - (oRect.left + oRect.width / 2),
        offsetY: e.clientY - (oRect.top + oRect.height / 2)
      };
      dragBtn.setPointerCapture(e.pointerId);
      overlayEl.classList.add("lt-dragging");
    });

    dragBtn.addEventListener("pointermove", (e) => {
      if (!dragState || !overlayEl) return;
      const cx = e.clientX - dragState.offsetX - dragState.pRect.left;
      const cy = e.clientY - dragState.offsetY - dragState.pRect.top;
      const xPct = Math.max(10, Math.min(90, (cx / dragState.pRect.width) * 100));
      const yPct = Math.max(10, Math.min(92, (cy / dragState.pRect.height) * 100));
      state.appearance.customPos = { xPct: Number(xPct.toFixed(1)), yPct: Number(yPct.toFixed(1)) };
      applyCustomPosToOverlay();
    });

    const endDrag = () => {
      if (!dragState) return;
      dragState = null;
      overlayEl?.classList.remove("lt-dragging");
      storageSet({ ltAppearance: state.appearance });
    };
    dragBtn.addEventListener("pointerup", endDrag);
    dragBtn.addEventListener("pointercancel", endDrag);
    dragBtn.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      state.appearance.customPos = null;
      applyCustomPosToOverlay();
      storageSet({ ltAppearance: state.appearance });
    });

    const dockBtn = document.createElement("button");
    dockBtn.type = "button";
    dockBtn.className = "lt-mini-btn";
    dockBtn.textContent = "⬓";
    dockBtn.title = "Chuyển giữa Trên video (Cinema) / Dưới video (0% che hình)";
    dockBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.appearance.overlayStyle = state.appearance.overlayStyle === "below" ? "cinema" : "below";
      applyAppearanceToOverlay();
      remountOverlayForStyle();
      storageSet({ ltAppearance: state.appearance });
    });

    const modeBtn = document.createElement("button");
    modeBtn.type = "button";
    modeBtn.className = "lt-mini-btn";
    modeBtn.textContent = "双";
    modeBtn.title = "Chuyển nhanh: Song ngữ / Chỉ dịch / Chỉ gốc";
    modeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const order = ["both", "trans", "orig"];
      const next = order[(order.indexOf(state.appearance.displayMode || "both") + 1) % order.length];
      state.appearance.displayMode = next;
      storageSet({ ltAppearance: state.appearance });
      if (state.activeIndex !== -1) renderOverlay(state.subtitles[state.activeIndex]);
    });

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "lt-mini-btn";
    minusBtn.textContent = "-0.5s";
    minusBtn.title = "Sớm hơn 0.5 giây";
    minusBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applySubOffset(state.lrcOffsetMs - 500);
    });

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "lt-mini-btn";
    plusBtn.textContent = "+0.5s";
    plusBtn.title = "Trễ hơn 0.5 giây";
    plusBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applySubOffset(state.lrcOffsetMs + 500);
    });

    const hideBtn = document.createElement("button");
    hideBtn.type = "button";
    hideBtn.className = "lt-mini-btn";
    hideBtn.textContent = "✕";
    hideBtn.title = "Tắt phụ đề";
    hideBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setEnabledState(false);
    });

    bar.append(dragBtn, dockBtn, modeBtn, minusBtn, plusBtn, hideBtn);
    return bar;
  }

  function ensurePopupHost() {
    if (!popupEl) return;
    const host = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.body;
    if (host && popupEl.parentNode !== host) {
      host.appendChild(popupEl);
    }
  }

  function ensureOverlayUI() {
    if (!document.body) return;

    if (!overlayEl) {
      overlayEl = document.createElement("div");
      overlayEl.id = "lt-overlay";
      overlayEl.style.display = "none";
    }
    applyAppearanceToOverlay();

    const playerContainer = getPlayerContainer();
    if (playerContainer) {
      observePlayerChrome(playerContainer);
    }
    remountOverlayForStyle();

    if (!popupEl) {
      popupEl = document.createElement("div");
      popupEl.id = "lt-dict-popup";
      popupEl.style.display = "none";
      document.body.appendChild(popupEl);
      document.addEventListener("click", (e) => {
        if (!popupEl.contains(e.target) && !e.target.classList.contains("lt-word")) {
          popupEl.style.display = "none";
        }
      });
    }
    ensurePopupHost();

    syncNativeSubVisibility();
    bindVideoEvents();
    ensurePlayerToggleButton();
  }

  function bindVideoEvents() {
    const v = getVideoElement();
    if (!v) return;
    if (state.videoEl !== v) state.videoEl = v;
    if (v.dataset.ltBound === "1") return;
    v.dataset.ltBound = "1";

    v.addEventListener("play", startSyncTimer);
    v.addEventListener("playing", startSyncTimer);
    v.addEventListener("pause", stopSyncTimer);
    v.addEventListener("ended", stopSyncTimer);
    v.addEventListener("seeked", onVideoSeeked);
    v.addEventListener("timeupdate", checkSubtitleTick);

    if (!v.paused) startSyncTimer();
  }

  function onVideoSeeked() {
    checkSubtitleTick();
    if (!state.videoEl || state.subtitles.length === 0 || state.aiAsrActive || state.autoSkipped) return;
    const ms = state.videoEl.currentTime * 1000;
    const idx = findNearestSubtitleIndex(ms);
    if (state.subtitles[idx] && !state.subtitles[idx].trans && !state.statusIsError) {
      translateAllSubtitles(state.currentLang, idx);
    }
  }

  function syncLoop() {
    if (!state.videoEl || state.videoEl.paused || state.videoEl.ended) {
      syncRafId = null;
      return;
    }
    checkSubtitleTick();
    syncRafId = requestAnimationFrame(syncLoop);
  }

  function startSyncTimer() {
    if (syncRafId !== null) return;
    checkSubtitleTick();
    syncRafId = requestAnimationFrame(syncLoop);
  }

  function stopSyncTimer() {
    if (syncRafId !== null) {
      cancelAnimationFrame(syncRafId);
      syncRafId = null;
    }
  }

  // ============================================================
  // TOKENIZATION, LRC/eLRC PARSING & LYRICS CANDIDATE SWITCHING
  // ============================================================
  function countSyllables(word) {
    const w = String(word || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z]/g, "");
    if (!w || w.length <= 3) return 1;
    const cleaned = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
    const m = cleaned.match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
  }

  function tokenizeSubtitleText(text) {
    const out = [];
    const re = /(\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)/gu;
    let m;
    while ((m = re.exec(text)) !== null) {
      const part = m[0];
      const isSpace = /^\s+$/.test(part);
      const isCjk = !isSpace && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/.test(part);
      out.push({ text: part, isSpace, isCjk });
    }
    return out;
  }

  function parseLrc(lrcText, videoDurationMs = 0) {
    if (!lrcText) return [];
    const lines = lrcText.replace(/\r\n?/g, "\n").split("\n");
    let globalOffsetMs = 0;
    const rawEntries = [];
    const timeRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const wordTagRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

    const tagToMs = (m1, m2, m3) => {
      const min = parseInt(m1, 10);
      const sec = parseInt(m2, 10);
      let ms = 0;
      if (m3) {
        if (m3.length === 1) ms = parseInt(m3, 10) * 100;
        else if (m3.length === 2) ms = parseInt(m3, 10) * 10;
        else ms = parseInt(m3, 10);
      }
      return Math.max(0, min * 60000 + sec * 1000 + ms - globalOffsetMs);
    };

    for (const rawLine of lines) {
      const offMatch = rawLine.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
      if (offMatch) {
        globalOffsetMs = parseInt(offMatch[1], 10) || 0;
        continue;
      }

      const times = [];
      let m;
      timeRe.lastIndex = 0;
      while ((m = timeRe.exec(rawLine)) !== null) times.push(tagToMs(m[1], m[2], m[3]));
      if (times.length === 0) continue;

      const bodyRaw = rawLine.replace(timeRe, "").replace(/^\s*v\d+:\s*/i, "");
      let words = null;

      if (wordTagRe.test(bodyRaw)) {
        wordTagRe.lastIndex = 0;
        const wList = [];
        const matches = [...bodyRaw.matchAll(wordTagRe)];
        for (let k = 0; k < matches.length; k++) {
          const wStart = tagToMs(matches[k][1], matches[k][2], matches[k][3]);
          const segStart = matches[k].index + matches[k][0].length;
          const segEnd = k + 1 < matches.length ? matches[k + 1].index : bodyRaw.length;
          const segText = bodyRaw.slice(segStart, segEnd).replace(/[♪♫]+/g, "").trim();
          if (segText) {
            tokenizeSubtitleText(segText).filter((tk) => !tk.isSpace).forEach((tk) => {
              wList.push({ text: tk.text, startMs: wStart });
            });
          }
        }
        if (wList.length > 0) words = wList;
      }

      const text = DTLang.cleanSubtitleText(bodyRaw.replace(wordTagRe, ""));
      for (const startMs of times) rawEntries.push({ startMs, text, words });
    }

    rawEntries.sort((a, b) => a.startMs - b.startMs);

    const subs = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const cur = rawEntries[i];
      if (!cur.text) continue;
      const next = rawEntries[i + 1];
      let endMs;
      if (next) {
        const gap = next.startMs - cur.startMs;
        endMs = gap > 8500 ? cur.startMs + 6000 : Math.max(cur.startMs + 350, next.startMs - 20);
      } else {
        endMs = videoDurationMs > cur.startMs + 500
          ? Math.min(videoDurationMs, cur.startMs + 6000)
          : cur.startMs + 5000;
      }
      subs.push({
        startMs: cur.startMs,
        endMs,
        origStartMs: cur.startMs,
        origEndMs: endMs,
        text: cur.text,
        trans: "",
        words: cur.words ? cur.words.map((w) => ({ ...w })) : null,
        origWords: cur.words ? cur.words.map((w) => ({ ...w })) : null
      });
    }
    return subs;
  }

  async function saveVideoOffset(videoId, offsetMs) {
    if (!videoId) return;
    try {
      const res = await storageGet("ltLyricsOffsets");
      const map = (res && typeof res.ltLyricsOffsets === "object" && res.ltLyricsOffsets) ? { ...res.ltLyricsOffsets } : {};
      if (offsetMs === 0) delete map[videoId];
      else map[videoId] = offsetMs;
      const keys = Object.keys(map);
      if (keys.length > 250) delete map[keys[0]];
      await storageSet({ ltLyricsOffsets: map });
    } catch {}
  }

  async function getSavedVideoOffset(videoId) {
    if (!videoId) return null;
    try {
      const res = await storageGet("ltLyricsOffsets");
      const map = res?.ltLyricsOffsets;
      if (map && typeof map[videoId] === "number") return map[videoId];
    } catch {}
    return null;
  }

  function applySubOffset(newOffsetMs, persist = true) {
    state.lrcOffsetMs = newOffsetMs;
    state.subtitles.forEach((s) => {
      if (s.origStartMs === undefined) s.origStartMs = s.startMs;
      if (s.origEndMs === undefined) s.origEndMs = s.endMs;
      s.startMs = Math.max(0, s.origStartMs + newOffsetMs);
      s.endMs = Math.max(s.startMs + 350, s.origEndMs + newOffsetMs);
      if (Array.isArray(s.origWords)) {
        s.words = s.origWords.map((w) => ({ text: w.text, startMs: Math.max(0, w.startMs + newOffsetMs) }));
      }
    });
    state.activeIndex = -1;
    state.pausedAtIndex = -1;
    checkSubtitleTick();
    notifyPopup({ type: "LT_POPUP_SYNC", subtitles: state.subtitles, activeIndex: state.activeIndex });
    if (persist) {
      const meta = getVideoMusicMeta();
      saveVideoOffset(meta.videoId, newOffsetMs);
    }
  }

  async function activateLyricsCandidate(candidate, meta) {
    const v = state.videoEl || getVideoElement();
    const durMs = v && Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0;

    let parsed = [];
    if (Array.isArray(candidate.structuredLines) && candidate.structuredLines.length > 0) {
      parsed = candidate.structuredLines.map((l) => ({
        startMs: l.startMs,
        endMs: l.endMs,
        origStartMs: l.startMs,
        origEndMs: l.endMs,
        text: l.text,
        trans: "",
        words: Array.isArray(l.words) ? l.words.map((w) => ({ ...w })) : null,
        origWords: Array.isArray(l.words) ? l.words.map((w) => ({ ...w })) : null
      }));
    } else {
      parsed = parseLrc(candidate.syncedLyrics, durMs);
    }

    if (parsed.length === 0) return { success: false, error: "Lời bài hát rỗng." };

    // Explicitly requested lyrics -> force active even if video was auto-skipped
    if (meta.videoId) state.manualOverrideVideoId = meta.videoId;
    state.enabled = true;
    state.autoSkipped = false;
    state.isLrclibActive = true;
    state.activeLyricsCandidateId = candidate.id || candidate.source;
    state.lrcOffsetMs = 0;
    state.subtitles = parsed;
    state.activeIndex = -1;
    state.pausedAtIndex = -1;
    resetYtDomState();
    syncNativeSubVisibility();
    if (!state.currentVideoId) state.currentVideoId = meta.videoId || location.href;

    const sample = DTLang.sampleSubtitlesEvenly(parsed, 24);
    const det = await detectLangViaBg(sample);
    state.currentLang = det.lang || "auto";
    state.detectedVideoLang = det.lang || "";

    const savedOffset = await getSavedVideoOffset(meta.videoId);
    let appliedOffset = 0;
    let offsetTag = "";
    if (savedOffset !== null && savedOffset !== 0) {
      appliedOffset = savedOffset;
      offsetTag = ` • Nhớ lệch ${(savedOffset > 0 ? "+" : "") + (savedOffset / 1000).toFixed(1)}s`;
    } else if (state.settings.sponsorBlockIntro !== false && candidate.autoOffsetMs > 0) {
      appliedOffset = candidate.autoOffsetMs;
      offsetTag = ` • Auto Intro +${(candidate.autoOffsetMs / 1000).toFixed(1)}s`;
    }

    ensureOverlayUI();
    if (appliedOffset !== 0) {
      applySubOffset(appliedOffset, false);
    } else {
      notifyPopup({ type: "LT_POPUP_SYNC", subtitles: state.subtitles, activeIndex: -1 });
      checkSubtitleTick();
    }

    const srcLabel = candidate.source || "Lyrics";
    const displayTitle = [candidate.artistName, candidate.trackName].filter(Boolean).join(" - ") || meta.title;
    setStatus(`🎵 [${srcLabel}] ${displayTitle}${offsetTag}`, false);

    // Only translate if lyric language differs from target language
    const targetLang = getEffectiveTargetLang();
    if (!DTLang.languagesMatch(state.currentLang, targetLang, { strictChinese: true })) {
      translateAllSubtitles(state.currentLang);
    }

    return {
      success: true,
      source: srcLabel,
      trackName: candidate.trackName,
      artistName: candidate.artistName,
      lrcOffsetMs: state.lrcOffsetMs,
      count: parsed.length,
      candidates: state.lyricsCandidates.map((c) => ({
        id: c.id,
        source: c.source,
        trackName: c.trackName,
        artistName: c.artistName,
        isWordSynced: !!c.isWordSynced
      })),
      activeCandidateId: state.activeLyricsCandidateId
    };
  }

  async function loadLrclibForCurrentVideo(customQuery = "") {
    stopAiAsr();
    cancelActiveTranslation();
    ensureOverlayUI();
    const meta = getVideoMusicMeta();
    setStatus("🎵 Đang đua tìm lời nhạc đa nguồn...", false);

    try {
      const res = await sendBgMessage({
        type: "FETCH_LRCLIB_LYRICS",
        videoId: meta.videoId,
        title: meta.title,
        channel: meta.channel,
        duration: meta.duration,
        customQuery: customQuery || "",
        sponsorBlockIntro: state.settings.sponsorBlockIntro !== false
      });

      if (!res?.success || (!res.syncedLyrics && !Array.isArray(res.structuredLines))) {
        const errMsg = res?.error || "Không tìm thấy lời đồng bộ.";
        setStatus(errMsg, true);
        return { success: false, error: errMsg };
      }

      state.lyricsCandidates = Array.isArray(res.candidates) && res.candidates.length > 0 ? res.candidates : [res];
      return await activateLyricsCandidate(state.lyricsCandidates[0], meta);
    } catch (err) {
      const msg = err?.message || "Lỗi kết nối kho lời bài hát.";
      setStatus(msg, true);
      return { success: false, error: msg };
    }
  }

  // ============================================================
  // BILIBILI SUPPORT
  // ============================================================
  async function loadBiliJsonData(jsonData) {
    if (!jsonData || !Array.isArray(jsonData.body)) return;
    const parsed = jsonData.body
      .map((item) => {
        const startMs = Math.round((Number(item.from) || 0) * 1000);
        const endMs = Math.max(startMs + 350, Math.round((Number(item.to) || (Number(item.from) || 0) + 2) * 1000));
        const text = DTLang.cleanSubtitleText(item.content || "");
        return { startMs, endMs, text, trans: biliDomCache.get(text) || "" };
      })
      .filter((c) => c.text)
      .sort((a, b) => a.startMs - b.startMs);

    for (let i = 0; i < parsed.length - 1; i++) {
      if (parsed[i].endMs >= parsed[i + 1].startMs) {
        parsed[i].endMs = Math.max(parsed[i].startMs + 250, parsed[i + 1].startMs - 10);
      }
    }
    if (parsed.length === 0) return;

    cancelActiveTranslation();
    ensureOverlayUI();
    state.isLrclibActive = false;
    state.biliDomSubActive = false;
    state.lrcOffsetMs = 0;
    state.currentVideoId = location.pathname;
    state.tracks = [{ languageCode: "zh-CN", name: "Bilibili Subtitle", isAuto: false }];
    state.currentTrackIndex = 0;
    state.subtitles = parsed;
    state.activeIndex = -1;
    state.pausedAtIndex = -1;
    syncNativeSubVisibility();

    const sample = DTLang.sampleSubtitlesEvenly(parsed, 24);
    const dec = await evaluateAndApplyAutoSkip({ subSampleText: sample, trackLang: "zh-CN", title: getVideoMusicMeta().title });
    state.currentLang = dec.videoLang && dec.videoLang !== "auto" ? dec.videoLang : "zh-CN";

    notifyPopup({
      type: "LT_POPUP_FULL_REFRESH",
      tracks: state.tracks,
      currentTrackIndex: 0,
      subtitles: state.subtitles,
      activeIndex: -1
    });

    if (!dec.shouldSkip) {
      checkSubtitleTick();
      translateAllSubtitles(state.currentLang);
    }
  }

  function readBiliSubFromDom() {
    if (!biliObservedWrap) return "";
    let nodes = biliObservedWrap.querySelectorAll(".bili-subtitle-x-subtitle-panel-major-group .bili-subtitle-x-subtitle-panel-text");
    if (!nodes.length) {
      nodes = biliObservedWrap.querySelectorAll(".bili-subtitle-x-subtitle-panel-text, .bpx-player-subtitle-panel-text, .bilibili-player-video-subtitle-item-text");
    }
    return DTLang.cleanSubtitleText(Array.from(nodes).map((el) => el.textContent.trim()).filter(Boolean).join(" "));
  }

  async function handleBiliDomTextChange() {
    if (state.subtitles.length > 0 || !isOverlayAllowed()) return;
    const text = readBiliSubFromDom();
    if (text === lastBiliDomText) return;
    lastBiliDomText = text;
    if (!text) {
      state.biliDomSubActive = false;
      syncNativeSubVisibility();
      renderOverlay(null);
      return;
    }

    state.biliDomSubActive = true;
    syncNativeSubVisibility();
    ensureOverlayUI();
    const cached = biliDomCache.get(text);
    if (cached) {
      renderOverlay({ startMs: 0, endMs: 4000, text, trans: cached });
      return;
    }
    renderOverlay({ startMs: 0, endMs: 4000, text, trans: "" });

    sendBgMessage({
      type: "TRANSLATE_BATCH",
      texts: [text],
      sourceLang: state.currentLang || "auto",
      targetLang: getEffectiveTargetLang(),
      settings: state.settings
    }).then((res) => {
      if (res?.success && res.translations?.[0]) {
        biliDomCache.set(text, res.translations[0]);
        if (lastBiliDomText === text) {
          updateOverlayTranslationOnly({ text, trans: res.translations[0] });
        }
      }
    }).catch(() => {});
  }

  function tickBiliObserver() {
    if (!IS_BILI || !isWatchPage()) return;
    if (location.href !== lastBiliUrl) {
      lastBiliUrl = location.href;
      cancelActiveTranslation();
      state.isLrclibActive = false;
      state.biliDomSubActive = false;
      state.lrcOffsetMs = 0;
      state.autoSkipped = false;
      state.subtitles = [];
      state.tracks = [];
      state.activeIndex = -1;
      lastBiliDomText = "";
      syncNativeSubVisibility();
      renderOverlay(null);
      window.postMessage({ type: "DT_BILI_RESCAN" }, "*");
    }

    ensureOverlayUI();
    if (state.subtitles.length > 0) return;

    const wrap =
      document.querySelector(".bpx-player-subtitle-wrap") ||
      document.querySelector(".bili-subtitle-x-subtitle-panel") ||
      document.querySelector(".bilibili-player-video-subtitle");

    if (!wrap) {
      if (biliObservedWrap) {
        biliObservedWrap = null;
        if (biliDomObserver) biliDomObserver.disconnect();
        lastBiliDomText = "";
        state.biliDomSubActive = false;
        syncNativeSubVisibility();
        renderOverlay(null);
      }
      return;
    }

    if (wrap !== biliObservedWrap) {
      biliObservedWrap = wrap;
      if (biliDomObserver) biliDomObserver.disconnect();
      biliDomObserver = new MutationObserver(handleBiliDomTextChange);
      biliDomObserver.observe(wrap, { childList: true, subtree: true, characterData: true });
      handleBiliDomTextChange();
    }
  }

  if (IS_BILI) setInterval(tickBiliObserver, 250);

  // ============================================================
  // YOUTUBE LIVE DOM CAPTION FALLBACK (HLS/LIVE/CACHED CAPTIONS)
  // ============================================================
  function resetYtDomState() {
    if (ytDomDebounceTimer) {
      clearTimeout(ytDomDebounceTimer);
      ytDomDebounceTimer = null;
    }
    lastYtDomText = "";
    state.ytDomSubActive = false;
  }

  function readYtSubFromDom() {
    const container =
      (ytObservedCaptionWrap && document.contains(ytObservedCaptionWrap) ? ytObservedCaptionWrap : null) ||
      getPlayerContainer()?.querySelector(".ytp-caption-window-container") ||
      document.querySelector(".ytp-caption-window-container");
    if (!container) return "";
    const segs = container.querySelectorAll(".ytp-caption-segment");
    if (!segs.length) return "";
    const raw = Array.from(segs).map((el) => el.textContent.trim()).filter(Boolean).join(" ");
    return DTLang.cleanSubtitleText(raw);
  }

  function handleYtDomTextChange() {
    if (!IS_YT || state.subtitles.length > 0 || !isOverlayAllowed() || state.aiAsrActive || state.isLrclibActive) return;
    const text = readYtSubFromDom();
    if (text === lastYtDomText) return;
    lastYtDomText = text;

    if (!text) {
      if (ytDomDebounceTimer) { clearTimeout(ytDomDebounceTimer); ytDomDebounceTimer = null; }
      if (state.ytDomSubActive) {
        state.ytDomSubActive = false;
        syncNativeSubVisibility();
        renderOverlay(null);
      }
      return;
    }

    // Native-language guard for live DOM captions (never translate vi -> vi on VN IP unless manually overridden)
    const vid = state.currentVideoId || getVideoMusicMeta().videoId;
    if (state.userLocale && state.settings.autoSkipNativeLang !== false && (!vid || state.manualOverrideVideoId !== vid)) {
      const heur = DTLang.detectLanguageHeuristic(text);
      if (heur.lang && heur.confidence >= 0.85) {
        const skipList = state.userLocale.nativeSkipLangs || [getEffectiveTargetLang()];
        if (skipList.some((nl) => DTLang.languagesMatch(heur.lang, nl, { strictChinese: true }))) {
          resetYtDomState();
          const langInfo = DTLang.getLangInfo(heur.lang);
          const cc = state.userLocale.countryCode ? `${state.userLocale.countryCode}/` : "";
          applyAutoSkipState(true, `🌐 Tự ẩn phụ đề (${cc}${langInfo.nativeName} khớp ngôn ngữ video) — bấm logo để bật thủ công`, heur.lang);
          return;
        }
      }
    }

    state.ytDomSubActive = true;
    ensureOverlayUI();
    syncNativeSubVisibility();
    if (state.statusIsError || /Đang tải phụ đề/i.test(state.statusMsg || "")) {
      setStatus("⚡ Đang dịch phụ đề trực tiếp từ YouTube", false);
    }

    if (ytDomCache.has(text)) {
      renderOverlay({ startMs: 0, endMs: 4000, text, trans: ytDomCache.get(text) });
      return;
    }

    renderOverlay({ startMs: 0, endMs: 4000, text, trans: "" });

    if (ytDomDebounceTimer) clearTimeout(ytDomDebounceTimer);
    ytDomDebounceTimer = setTimeout(() => {
      ytDomDebounceTimer = null;
      if (lastYtDomText !== text || state.subtitles.length > 0 || !isOverlayAllowed()) return;
      const targetLang = getEffectiveTargetLang();
      sendBgMessage({
        type: "TRANSLATE_BATCH",
        texts: [text],
        sourceLang: state.currentLang || "auto",
        targetLang,
        settings: state.settings,
        videoTitle: getVideoMusicMeta().title
      }).then((res) => {
        if (!res?.success || !Array.isArray(res.translations)) return;
        const tr = res.translations[0] || "";
        if (ytDomCache.size >= 500) ytDomCache.delete(ytDomCache.keys().next().value);
        ytDomCache.set(text, tr);
        if (lastYtDomText === text && state.subtitles.length === 0 && isOverlayAllowed()) {
          updateOverlayTranslationOnly({ text, trans: tr });
        }
      }).catch(() => {});
    }, 120);
  }

  function tickYtDomObserver() {
    if (!IS_YT || !isWatchPage() || state.subtitles.length > 0 || state.aiAsrActive || state.isLrclibActive) return;
    const player = getPlayerContainer() || document;
    const wrap = player.querySelector(".ytp-caption-window-container");
    if (!wrap) {
      if (ytObservedCaptionWrap) {
        ytObservedCaptionWrap = null;
        if (ytDomObserver) ytDomObserver.disconnect();
        if (state.ytDomSubActive) {
          resetYtDomState();
          syncNativeSubVisibility();
          renderOverlay(null);
        }
      }
      return;
    }
    if (wrap !== ytObservedCaptionWrap) {
      ytObservedCaptionWrap = wrap;
      if (ytDomObserver) ytDomObserver.disconnect();
      ytDomObserver = new MutationObserver(handleYtDomTextChange);
      ytDomObserver.observe(wrap, { childList: true, subtree: true, characterData: true });
    }
    handleYtDomTextChange();
  }

  // ============================================================
  // AI WHISPER REALTIME SPEECH-TO-TEXT (BASE64 COMPACT PAYLOAD)
  // ============================================================
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function stopAiAsr() {
    state.aiAsrActive = false;
    if (asrLoopTimer) { clearTimeout(asrLoopTimer); asrLoopTimer = null; }
    if (currentRecorder && currentRecorder.state === "recording") {
      try { currentRecorder.stop(); } catch {}
    }
    currentRecorder = null;
    setStatus("", false);
    notifyPopup({ type: "LT_ASR_STATE", active: false });
  }

  function startAiAsr() {
    cancelActiveTranslation();
    state.isLrclibActive = false;
    state.autoSkipped = false;
    state.enabled = true;
    const vid = state.currentVideoId || getVideoMusicMeta().videoId;
    if (vid) state.manualOverrideVideoId = vid;
    ensureOverlayUI();

    const v = state.videoEl || getVideoElement();
    if (!v) { setStatus("Không tìm thấy trình phát video.", true); return; }
    if (state.settings.whisperMode === "groq" && !state.settings.groqKey?.trim()) {
      setStatus("Cần nhập Groq API Key trong ⚙️ Cấu hình trình dịch trước.", true);
      return;
    }

    let stream = null;
    try {
      stream = v.captureStream ? v.captureStream() : (v.mozCaptureStream ? v.mozCaptureStream() : null);
    } catch {}

    if (!stream || stream.getAudioTracks().length === 0) {
      setStatus("Không lấy được luồng âm thanh (bật tiếng và phát video).", true);
      return;
    }

    const audioStream = new MediaStream([stream.getAudioTracks()[0]]);
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : (MediaRecorder.isTypeSupported("audio/ogg;codecs=opus") ? "audio/ogg;codecs=opus" : "");

    state.aiAsrActive = true;
    state.currentLang = state.settings.whisperLang || "auto";
    setStatus("🎙 Đang nghe video và tạo phụ đề AI...", false);
    notifyPopup({ type: "LT_ASR_STATE", active: true });

    async function recordNextChunk() {
      if (!state.aiAsrActive) return;
      if (v.paused || v.ended) { asrLoopTimer = setTimeout(recordNextChunk, 600); return; }

      const chunkStartMs = Math.round(v.currentTime * 1000);
      const chunks = [];
      let rec;
      try {
        rec = mimeType ? new MediaRecorder(audioStream, { mimeType }) : new MediaRecorder(audioStream);
      } catch (e) {
        setStatus(`Lỗi MediaRecorder: ${e.message}`, true);
        stopAiAsr();
        return;
      }

      currentRecorder = rec;
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
      rec.onstop = async () => {
        if (!state.aiAsrActive) return;
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size > 1500) {
          const base64 = arrayBufferToBase64(await blob.arrayBuffer());
          sendBgMessage({ type: "WHISPER_TRANSCRIBE", base64, mimeType: blob.type, settings: state.settings })
            .then(async (res) => {
              if (!state.aiAsrActive) return;
              if (!res?.success) {
                setStatus(`Lỗi Whisper: ${res?.error || "Không xác định"}`, true);
                stopAiAsr();
                return;
              }
              if (res.segments?.length > 0) {
                const newItems = res.segments.map((seg) => ({
                  startMs: chunkStartMs + seg.startOffsetMs,
                  endMs: chunkStartMs + Math.max(seg.endOffsetMs, seg.startOffsetMs + 1500),
                  text: seg.text,
                  trans: ""
                }));
                let trRes = null;
                try {
                  trRes = await sendBgMessage({
                    type: "TRANSLATE_BATCH",
                    texts: newItems.map((x) => x.text),
                    sourceLang: state.currentLang,
                    targetLang: getEffectiveTargetLang(),
                    settings: state.settings
                  });
                } catch {}
                if (trRes?.success && Array.isArray(trRes.translations)) {
                  newItems.forEach((item, idx) => { item.trans = trRes.translations[idx] || ""; });
                }
                state.subtitles.push(...newItems);
                state.subtitles.sort((a, b) => a.startMs - b.startMs);
                syncNativeSubVisibility();
                renderOverlay(newItems[newItems.length - 1]);
                notifyPopup({ type: "LT_POPUP_SYNC", subtitles: state.subtitles, activeIndex: state.subtitles.length - 1 });
              }
            })
            .catch((err) => {
              if (!state.aiAsrActive) return;
              setStatus(`Lỗi Whisper: ${err?.message || "Không xác định"}`, true);
              stopAiAsr();
            });
        }
        if (state.aiAsrActive) recordNextChunk();
      };

      rec.start();
      asrLoopTimer = setTimeout(() => { if (rec.state === "recording") rec.stop(); }, 4800);
    }

    recordNextChunk();
  }

  // ============================================================
  // PARSE .SRT / .VTT & YOUTUBE JSON3
  // ============================================================
  function timeStrToMs(str) {
    const clean = str.trim().replace(",", ".");
    const parts = clean.split(":").map(Number);
    if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
    if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
    return 0;
  }

  function parseSrtOrVtt(rawText) {
    const normalized = rawText.replace(/\r\n?/g, "\n").replace(/^WEBVTT[^\n]*\n+/i, "").trim();
    const blocks = normalized.split(/\n{2,}/);
    const subs = [];
    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeLineIdx === -1) continue;
      const timeParts = lines[timeLineIdx].split("-->");
      if (timeParts.length < 2) continue;
      const startMs = timeStrToMs(timeParts[0]);
      const endMs = timeStrToMs(timeParts[1].split(/\s+/)[0]);
      const text = DTLang.cleanSubtitleText(lines.slice(timeLineIdx + 1).join(" "));
      if (text && endMs > startMs) subs.push({ startMs, endMs, text, trans: "" });
    }
    subs.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < subs.length - 1; i++) {
      if (subs[i].endMs >= subs[i + 1].startMs) {
        subs[i].endMs = Math.max(subs[i].startMs + 250, subs[i + 1].startMs - 10);
      }
    }
    return subs;
  }

  function findSubtitleIndex(ms) {
    const subs = state.subtitles;
    const n = subs.length;
    if (n === 0) return -1;
    const cur = state.activeIndex;
    if (cur >= 0 && cur < n) {
      if (ms >= subs[cur].startMs && ms <= subs[cur].endMs) return cur;
      if (cur + 1 < n && ms >= subs[cur + 1].startMs && ms <= subs[cur + 1].endMs) return cur + 1;
    }
    let lo = 0, hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ms < subs[mid].startMs) hi = mid - 1;
      else if (ms > subs[mid].endMs) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  function findNearestSubtitleIndex(ms) {
    const subs = state.subtitles;
    if (subs.length === 0) return 0;
    const exact = findSubtitleIndex(ms);
    if (exact !== -1) return exact;
    let lo = 0, hi = subs.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (subs[mid].startMs >= ms) { ans = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    return ans;
  }

  function checkSubtitleTick() {
    if (!state.videoEl || !isOverlayAllowed() || state.subtitles.length === 0) return;

    const currentMs = state.videoEl.currentTime * 1000;
    const currentActive = state.subtitles[state.activeIndex];

    if (state.loopCurrent && currentActive && currentMs >= currentActive.endMs - 90) {
      state.videoEl.currentTime = currentActive.startMs / 1000 + 0.01;
      return;
    }
    if (
      state.autoPause &&
      currentActive &&
      state.pausedAtIndex !== state.activeIndex &&
      currentMs >= currentActive.endMs - 90 &&
      !state.videoEl.paused
    ) {
      state.videoEl.pause();
      state.pausedAtIndex = state.activeIndex;
      return;
    }

    const idx = findSubtitleIndex(currentMs);
    if (idx !== state.activeIndex) {
      state.activeIndex = idx;
      if (!state.aiAsrActive || idx !== -1) {
        renderOverlay(idx !== -1 ? state.subtitles[idx] : null);
      }
      notifyPopup({ type: "LT_POPUP_ACTIVE", activeIndex: idx });
    }
    updateWordGlow(currentMs);
  }

  function buildEstimatedWords(text, startMs, endMs) {
    const tokens = text.split(/\s+/).filter(Boolean);
    const totalChars = tokens.reduce((acc, w) => acc + w.length, 0) || 1;
    const rawDur = Math.max(250, endMs - startMs);
    const speechCap = Math.max(700, totalChars * 95 + tokens.length * 55);
    const spanMs = Math.min(rawDur * 0.85, speechCap);
    let acc = 0;
    return tokens.map((tk) => {
      const wStart = startMs + Math.round((acc / totalChars) * spanMs);
      acc += tk.length;
      return { text: tk, startMs: wStart };
    });
  }

  function parseJson3Events(json3Data) {
    const rawEvents = (json3Data?.events || []).filter(
      (ev) => ev.segs && ev.segs.some((s) => s.utf8 && s.utf8.replace(/\n/g, "").trim() !== "")
    );

    const cleaned = [];
    for (let i = 0; i < rawEvents.length; i++) {
      const ev = rawEvents[i];
      const startMs = ev.tStartMs || 0;
      const nextStart = rawEvents[i + 1]?.tStartMs ?? startMs + 5000;
      const endMs = Math.max(startMs + 300, Math.min(startMs + (ev.dDurationMs || 4000), nextStart));

      let hasTiming = false;
      const rawWords = [];
      let fullText = "";

      for (const s of ev.segs) {
        const piece = (s.utf8 || "").replace(/\r?\n/g, " ");
        if (!piece) continue;
        if (typeof s.tOffsetMs === "number" && s.tOffsetMs > 0) hasTiming = true;
        const segAbsMs = startMs + (typeof s.tOffsetMs === "number" ? s.tOffsetMs : 0);
        fullText += piece;

        const cleanPiece = DTLang.cleanSubtitleText(piece);
        const parts = cleanPiece ? cleanPiece.split(/\s+/).filter(Boolean) : [];
        if (parts.length === 1) rawWords.push({ text: parts[0], startMs: segAbsMs });
        else if (parts.length > 1) {
          parts.forEach((p, pIdx) => rawWords.push({ text: p, startMs: segAbsMs + pIdx * 110 }));
        }
      }

      const text = DTLang.cleanSubtitleText(fullText);
      if (!text) continue;

      const words = hasTiming && rawWords.length > 0 ? rawWords : null;

      if (cleaned.length > 0) {
        const prev = cleaned[cleaned.length - 1];
        if (prev.text.toLowerCase() === text.toLowerCase() && startMs - prev.endMs < 600) {
          prev.endMs = Math.max(prev.endMs, endMs);
          continue;
        }
        const contrMatch = text.match(/^(['’](?:s|t|d|m|re|ve|ll))\b(.*)$/i);
        if (contrMatch && /[a-zA-Z]$/.test(prev.text)) {
          prev.text = prev.text + contrMatch[1];
          if (prev.words && prev.words.length > 0) prev.words[prev.words.length - 1].text += contrMatch[1];
          const rest = contrMatch[2].trim();
          if (!rest) { prev.endMs = Math.max(prev.endMs, endMs); continue; }
          cleaned.push({ startMs, endMs, text: rest, trans: "", words: null });
          continue;
        }
      }
      cleaned.push({ startMs, endMs, text, trans: "", words });
    }

    let finalList = cleaned;

    if (state.settings.mergeShortSubs) {
      const merged = [];
      const trailingWordsRe = /\b(a|an|the|my|your|his|her|its|our|their|to|of|in|on|at|for|with|by|from|and|but|or|so|that|which|who|when|where|if|as|is|are|was|were|be|been|have|has|had|will|would|can|could|should|do|does|did|don't|can't|won't|I'm|you're|we're|they're|it's)$/i;

      for (const item of cleaned) {
        if (merged.length > 0) {
          const prev = merged[merged.length - 1];
          const gap = item.startMs - prev.endMs;
          const combinedLen = prev.text.length + 1 + item.text.length;
          const prevWordsCount = prev.text.split(/\s+/).length;
          const prevEndsSentence = /[.!?…\]"。」！？]$/.test(prev.text);
          const currWords = item.text.split(/\s+/).length;
          const prevEndsCommaOrLink = /[,;:\-–—、，]$/.test(prev.text) || trailingWordsRe.test(prev.text);
          const currStartsLower = /^[a-zà-ỹ0-9(,;'\"]/.test(item.text);

          if (
            !prevEndsSentence &&
            gap < 900 &&
            combinedLen <= 92 &&
            prevWordsCount < 15 &&
            (currWords <= 4 || currStartsLower || prevEndsCommaOrLink)
          ) {
            if (prev.words || item.words) {
              const pWords = prev.words || buildEstimatedWords(prev.text, prev.startMs, prev.endMs);
              const cWords = item.words || buildEstimatedWords(item.text, item.startMs, item.endMs);
              prev.words = [...pWords, ...cWords];
            }
            prev.text = DTLang.cleanSubtitleText(`${prev.text} ${item.text}`);
            prev.endMs = Math.max(prev.endMs, item.endMs);
            continue;
          }
        }
        merged.push(item);
      }
      finalList = merged;
    }

    for (let i = 0; i < finalList.length - 1; i++) {
      const nextStart = finalList[i + 1].startMs;
      if (finalList[i].endMs >= nextStart) {
        finalList[i].endMs = Math.max(finalList[i].startMs + 250, nextStart - 10);
      }
    }
    return finalList;
  }

  // ============================================================
  // CONTEXT-AWARE BATCH TRANSLATION PIPELINE
  // ============================================================
  function buildPendingBatches(startIdx, normalBatchSize) {
    const subs = state.subtitles;
    const n = subs.length;
    if (n === 0) return [];
    const batches = [];
    const added = new Set();

    function collectRange(from, to, size) {
      let cur = [];
      for (let i = from; i < to; i++) {
        if (subs[i] && subs[i].text && !subs[i].trans && !added.has(i)) {
          cur.push(i);
          added.add(i);
          if (cur.length >= size) { batches.push(cur); cur = []; }
        }
      }
      if (cur.length > 0) batches.push(cur);
    }

    const safeStart = Math.max(0, Math.min(n - 1, startIdx));
    const fastEnd = Math.min(n, safeStart + 5);
    collectRange(safeStart, fastEnd, 5);
    collectRange(fastEnd, n, normalBatchSize);
    collectRange(0, safeStart, normalBatchSize);
    return batches;
  }

  function retranslateAll() {
    biliDomCache.clear();
    ytDomCache.clear();
    if (IS_BILI && state.subtitles.length === 0) {
      lastBiliDomText = "";
      handleBiliDomTextChange();
      return;
    }
    if (IS_YT && state.subtitles.length === 0) {
      lastYtDomText = "";
      handleYtDomTextChange();
      return;
    }
    if (state.subtitles.length === 0) {
      cancelActiveTranslation();
      return;
    }
    state.subtitles.forEach((s) => (s.trans = ""));
    if (state.activeIndex !== -1 && isOverlayAllowed()) updateOverlayTranslationOnly(state.subtitles[state.activeIndex]);
    notifyPopup({ type: "LT_POPUP_SYNC", subtitles: state.subtitles, activeIndex: state.activeIndex });
    const startIdx = state.videoEl ? findNearestSubtitleIndex(state.videoEl.currentTime * 1000) : 0;
    translateAllSubtitles(state.currentLang, startIdx);
  }

  async function translateAllSubtitles(sourceLang, startAt = null) {
    await localeReadyPromise;
    if (state.autoSkipped) return;

    const provider = state.settings.provider;
    const isAI = ["gemini", "groq", "ollama", "custom"].includes(provider);
    const BATCH_SIZE = provider === "mymemory" ? 7 : (isAI ? 14 : 16);
    const BATCH_DELAY = provider === "mymemory" ? 260 : 100;
    const targetVideoId = state.currentVideoId;
    const runId = ++state.translateRunId;
    const tl = getEffectiveTargetLang();
    if (DTLang.languagesMatch(sourceLang, tl, { strictChinese: true })) {
      return;
    }
    const videoTitle = getVideoMusicMeta().title;

    const startIdx =
      startAt !== null
        ? startAt
        : (state.videoEl ? findNearestSubtitleIndex(state.videoEl.currentTime * 1000) : 0);

    const batches = buildPendingBatches(startIdx, BATCH_SIZE);
    if (batches.length === 0) return;

    state.isTranslating = true;
    const tlInfo = DTLang.getLangInfo(tl);
    const slInfo = DTLang.getLangInfo(sourceLang);
    setStatus(`Đang dịch ${slInfo.code === "auto" ? "" : slInfo.code.toUpperCase() + " → "}${tlInfo.nativeName} (${provider.toUpperCase()})...`, false);

    let consecutiveErrors = 0;

    async function runSingleBatch(indexList) {
      if (state.currentVideoId !== targetVideoId || state.translateRunId !== runId || state.autoSkipped) return false;

      const validIndices = indexList.filter((idx) => state.subtitles[idx] && state.subtitles[idx].text);
      if (validIndices.length === 0) return true;

      const texts = validIndices.map((idx) => state.subtitles[idx].text);
      const firstIdx = validIndices[0];
      const contextPrev = [];
      for (let p = Math.max(0, firstIdx - 3); p < firstIdx; p++) {
        if (state.subtitles[p]?.text) contextPrev.push(state.subtitles[p].text);
      }

      let res;
      try {
        res = await sendBgMessage({
          type: "TRANSLATE_BATCH",
          texts,
          sourceLang: sourceLang || "auto",
          targetLang: tl,
          settings: state.settings,
          contextPrev,
          videoTitle
        });
      } catch (err) {
        res = { success: false, error: err?.message || "Extension context invalidated" };
      }

      if (state.currentVideoId !== targetVideoId || state.translateRunId !== runId || state.autoSkipped) return false;

      if (!res?.success) {
        consecutiveErrors++;
        const fatalKey = /API Key|context invalidated/i.test(String(res?.error || ""));
        if (fatalKey || consecutiveErrors >= 3) {
          state.isTranslating = false;
          setStatus(`Lỗi dịch: ${res?.error || "Không xác định"}`, true);
          return false;
        }
        return true; // Skip transient failed chunk without aborting entire video
      }

      consecutiveErrors = 0;
      if (res.fallbackUsed) {
        setStatus(`⚡ Tự chuyển dự phòng ${res.fallbackUsed} để giữ phụ đề liên tục`, false);
      }

      if (Array.isArray(res.translations)) {
        let activeUpdated = false;
        res.translations.forEach((tr, k) => {
          const subIndex = validIndices[k];
          if (state.subtitles[subIndex]) {
            state.subtitles[subIndex].trans = tr;
            if (subIndex === state.activeIndex) activeUpdated = true;
          }
        });
        if (activeUpdated && state.activeIndex !== -1 && isOverlayAllowed()) {
          updateOverlayTranslationOnly(state.subtitles[state.activeIndex]);
        }
        notifyPopup({ type: "LT_POPUP_PATCH_INDICES", indices: validIndices, translations: res.translations });
      }
      return true;
    }

    if (provider !== "mymemory" && batches.length >= 2) {
      const head = batches.splice(0, 2);
      const okList = await Promise.all(head.map(runSingleBatch));
      if (okList.includes(false)) return;
    }

    for (const indexList of batches) {
      await new Promise((r) => setTimeout(r, BATCH_DELAY));
      const ok = await runSingleBatch(indexList);
      if (!ok) return;
    }

    if (state.translateRunId === runId) {
      state.isTranslating = false;
      if (!state.statusIsError) setStatus("", false);
    }
  }

  // ============================================================
  // RENDERING & WORD GLOW
  // ============================================================
  function updateWordGlow(currentMs) {
    const gm = state.appearance.glowMode || "none";
    if (gm === "none" || activeWordEls.length === 0) return;

    const leadMs = (activeUsesRealTiming && !state.isLrclibActive) ? 90 : 45;
    const targetMs = currentMs + leadMs;
    let activeWordIdx = -1;
    for (let i = 0; i < activeWordEls.length; i++) {
      if (targetMs >= activeWordEls[i].startMs) activeWordIdx = i;
      else break;
    }
    if (activeWordIdx === lastGlowWordIdx) return;
    lastGlowWordIdx = activeWordIdx;

    for (let i = 0; i < activeWordEls.length; i++) {
      const el = activeWordEls[i].el;
      if (i < activeWordIdx) {
        el.classList.remove("lt-dim", "lt-now");
        el.classList.add("lt-sung");
      } else if (i === activeWordIdx) {
        el.classList.remove("lt-dim", "lt-sung");
        el.classList.add("lt-now");
      } else {
        el.classList.remove("lt-sung", "lt-now");
        el.classList.add("lt-dim");
      }
    }
  }

  function updateOverlayTranslationOnly(sub) {
    if (!overlayEl || !sub || !isOverlayAllowed()) return;
    const mode = state.appearance.displayMode || "both";
    if (mode === "orig") return;
    if (mode === "trans" || overlayEl.style.display === "none") {
      renderOverlay(sub);
      return;
    }
    const wrap = overlayEl.querySelector(".lt-lines-wrap") || overlayEl;
    let transLine = wrap.querySelector(".lt-overlay-trans");
    const cleanTrans = sub.trans ? DTLang.cleanSubtitleText(sub.trans) : "";
    const showCleanTrans = cleanTrans && !DTLang.isSameText(sub.text, cleanTrans);
    if (showCleanTrans) {
      if (!transLine) {
        transLine = document.createElement("div");
        transLine.className = "lt-overlay-trans";
        wrap.appendChild(transLine);
      }
      transLine.textContent = cleanTrans;
    } else if (transLine) {
      transLine.remove();
    }
  }

  function renderOverlay(sub) {
    if (!overlayEl) return;
    overlayEl.textContent = "";
    activeWordEls = [];
    lastGlowWordIdx = -2;

    if (!sub || !sub.text || !isOverlayAllowed()) {
      overlayEl.style.display = "none";
      if (belowDockEl) belowDockEl.style.display = "none";
      return;
    }

    const mode = state.appearance.displayMode || "both";
    const cleanTrans = sub.trans ? DTLang.cleanSubtitleText(sub.trans) : "";
    const distinctTrans = cleanTrans && !DTLang.isSameText(sub.text, cleanTrans) ? cleanTrans : "";
    const showOrig = mode === "both" || mode === "orig";
    const showTrans = (mode === "both" || mode === "trans") && !!distinctTrans;

    if (!showOrig && !showTrans) {
      overlayEl.style.display = "none";
      if (belowDockEl) belowDockEl.style.display = "none";
      return;
    }

    overlayEl.style.display = "flex";
    if (belowDockEl && shouldUseBelowDock()) belowDockEl.style.display = "flex";

    overlayEl.appendChild(createMiniToolbar());

    const linesWrap = document.createElement("div");
    linesWrap.className = "lt-lines-wrap" + (state.appearance.subOrder === "trans-first" ? " lt-trans-first" : "");

    if (showOrig) {
      const origLine = document.createElement("div");
      origLine.className = "lt-overlay-orig";
      const frag = document.createDocumentFragment();
      const tokens = tokenizeSubtitleText(sub.text);
      const wordTokens = tokens.filter((tk) => !tk.isSpace);
      const weights = wordTokens.map((tk) => (tk.isCjk ? 1.15 : countSyllables(tk.text) + 0.15));
      const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
      const cjkCount = wordTokens.filter((tk) => tk.isCjk).length;
      const latinSyllables = wordTokens.filter((tk) => !tk.isCjk).reduce((acc, tk) => acc + countSyllables(tk.text), 0);
      const latinWords = wordTokens.length - cjkCount;
      const spd = Math.max(0.5, Math.min(3.0, parseFloat(state.appearance.glowSpeed) || 1.0));
      const useRealTiming = Array.isArray(sub.words) && sub.words.length === wordTokens.length;
      activeUsesRealTiming = useRealTiming;

      const rawDur = Math.max(250, sub.endMs - sub.startMs);
      const estSpeechMs = Math.max(700, cjkCount * 340 + latinSyllables * 320 + latinWords * 55);
      const maxAllowedDur = state.isLrclibActive
        ? Math.min(rawDur * 0.86, estSpeechMs * 1.15)
        : Math.min(rawDur * 0.84, estSpeechMs);
      const spanMs = Math.max(220, maxAllowedDur / spd);

      let accWeight = 0;
      let wordIdx = 0;
      const useGlow = (state.appearance.glowMode || "none") !== "none";

      tokens.forEach((tk) => {
        if (tk.isSpace) {
          frag.appendChild(document.createTextNode(tk.text));
        } else {
          let wordStartMs;
          if (useRealTiming) {
            const offset = Math.max(0, sub.words[wordIdx].startMs - sub.startMs);
            wordStartMs = sub.startMs + Math.round(offset / spd);
          } else {
            wordStartMs = sub.startMs + Math.round((accWeight / totalWeight) * spanMs);
          }
          accWeight += weights[wordIdx] || 1;
          wordIdx++;

          const wordSpan = document.createElement("span");
          let cls = useGlow ? "lt-word lt-dim" : "lt-word";
          if (tk.isCjk) cls += " lt-word-cjk";
          wordSpan.className = cls;
          wordSpan.textContent = tk.text;
          wordSpan.addEventListener("click", (e) => {
            e.stopPropagation();
            handleWordClick(tk.text, wordSpan, sub.text);
          });
          frag.appendChild(wordSpan);
          activeWordEls.push({ el: wordSpan, startMs: wordStartMs });
        }
      });
      origLine.appendChild(frag);
      linesWrap.appendChild(origLine);
    }

    if (showTrans) {
      const transLine = document.createElement("div");
      transLine.className = "lt-overlay-trans";
      transLine.textContent = distinctTrans;
      linesWrap.appendChild(transLine);
    }

    overlayEl.appendChild(linesWrap);
    if (showOrig && state.videoEl) updateWordGlow(state.videoEl.currentTime * 1000);
  }

  // ============================================================
  // FULLSCREEN-SAFE CONTEXTUAL DICTIONARY POPUP
  // ============================================================
  async function saveWordToStorage(entry) {
    const res = await storageGet("ltSavedWords");
    const list = Array.isArray(res?.ltSavedWords) ? res.ltSavedWords : [];
    if (!list.some((item) => item.word.toLowerCase() === entry.word.toLowerCase())) {
      list.unshift({ ...entry, savedAt: Date.now() });
      await storageSet({ ltSavedWords: list });
    }
  }

  function positionPopupClamped(anchorRect) {
    if (!popupEl) return;
    ensurePopupHost();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = Math.min(340, popupEl.offsetWidth || 280);
    const ph = popupEl.offsetHeight || 150;

    let left = anchorRect.left + anchorRect.width / 2 - pw / 2;
    left = Math.max(12, Math.min(vw - pw - 12, left));

    let top = anchorRect.top - ph - 12;
    if (top < 12) top = Math.min(vh - ph - 12, anchorRect.bottom + 10);

    popupEl.style.left = `${Math.round(left)}px`;
    popupEl.style.top = `${Math.round(top)}px`;
  }

  function handleWordClick(rawWord, targetEl, contextSentence = "") {
    if (state.videoEl && !state.videoEl.paused) state.videoEl.pause();
    const cleanWord = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!cleanWord) return;

    const rect = targetEl.getBoundingClientRect();
    ensurePopupHost();
    popupEl.textContent = "...";
    popupEl.style.display = "block";
    positionPopupClamped(rect);

    const sourceLang = state.currentLang || "auto";
    const tl = getEffectiveTargetLang();

    sendBgMessage({
      type: "TRANSLATE_WORD",
      text: cleanWord,
      contextSentence,
      sourceLang,
      targetLang: tl,
      settings: state.settings
    }).then((res) => {
      popupEl.textContent = "";
      if (!res || !res.success) {
        popupEl.textContent = "Không thể dịch từ này" + (res?.error ? " (" + res.error + ")" : ".");
        positionPopupClamped(rect);
        return;
      }
      const header = document.createElement("div");
      header.className = "lt-popup-header";
      const wordTitle = document.createElement("strong");
      wordTitle.textContent = cleanWord;

      const actionBtns = document.createElement("div");
      actionBtns.className = "lt-popup-actions";

      const saveBtn = document.createElement("button");
      saveBtn.className = "lt-speak-btn";
      saveBtn.textContent = "☆";
      saveBtn.title = "Save";
      saveBtn.addEventListener("click", async () => {
        await saveWordToStorage({
          word: cleanWord,
          meaning: res.translation,
          phonetic: res.phonetic || "",
          sentence: contextSentence || ""
        });
        saveBtn.textContent = "★";
        saveBtn.style.color = "#fde68a";
      });

      const speakBtn = document.createElement("button");
      speakBtn.className = "lt-speak-btn";
      speakBtn.textContent = "🔊";
      speakBtn.addEventListener("click", () => {
        const utter = new SpeechSynthesisUtterance(cleanWord);
        utter.lang = state.currentLang && state.currentLang !== "auto" ? state.currentLang : "en-US";
        window.speechSynthesis.speak(utter);
      });

      actionBtns.append(saveBtn, speakBtn);
      header.append(wordTitle, actionBtns);
      popupEl.appendChild(header);

      if (res.phonetic) {
        const phon = document.createElement("div");
        phon.className = "lt-popup-phonetic";
        phon.textContent = `/${res.phonetic}/`;
        popupEl.appendChild(phon);
      }
      const mainMean = document.createElement("div");
      mainMean.className = "lt-popup-meaning";
      mainMean.textContent = res.translation;
      popupEl.appendChild(mainMean);

      if (res.aiContextNote) {
        const aiBox = document.createElement("div");
        aiBox.className = "lt-popup-ai";
        aiBox.textContent = `✦ ${res.aiContextNote}`;
        popupEl.appendChild(aiBox);
      }

      if (res.dictEntries?.length > 0) {
        const dictBox = document.createElement("div");
        dictBox.className = "lt-popup-dict";
        res.dictEntries.forEach((entry) => {
          const row = document.createElement("div");
          const pos = document.createElement("em");
          pos.textContent = `${entry.pos}: `;
          row.append(pos, document.createTextNode(entry.terms));
          dictBox.appendChild(row);
        });
        popupEl.appendChild(dictBox);
      }
      positionPopupClamped(rect);
    }).catch((err) => {
      popupEl.textContent = "Lỗi kết nối: " + (err?.message || "Hãy tải lại trang.");
      positionPopupClamped(rect);
    });
  }

  // ============================================================
  // KEYBOARD SHORTCUTS & SUBTITLE EXPORT
  // ============================================================
  function jumpSubtitle(offset) {
    const v = state.videoEl || getVideoElement();
    if (!v) return;
    state.videoEl = v;

    if (state.subtitles.length === 0) {
      if (IS_BILI) {
        v.currentTime = Math.max(0, Math.min(v.duration || v.currentTime + offset * 3, v.currentTime + offset * 3));
      }
      return;
    }

    const currentMs = v.currentTime * 1000;
    let targetIdx = state.activeIndex;
    if (targetIdx === -1) {
      targetIdx = state.subtitles.findIndex((s) => s.startMs > currentMs);
      if (targetIdx === -1) targetIdx = state.subtitles.length - 1;
      if (offset < 0) targetIdx = Math.max(0, targetIdx - 1);
    } else {
      targetIdx = Math.max(0, Math.min(state.subtitles.length - 1, targetIdx + offset));
    }
    if (!state.subtitles[targetIdx]) return;
    state.pausedAtIndex = -1;
    v.currentTime = state.subtitles[targetIdx].startMs / 1000 + 0.01;
    v.play();
    checkSubtitleTick();
  }

  function replayOrToggle() {
    const v = state.videoEl || getVideoElement();
    if (!v) return;
    state.videoEl = v;
    if (v.paused) {
      if (state.activeIndex !== -1 && state.autoPause && state.subtitles[state.activeIndex]) {
        state.pausedAtIndex = -1;
        v.currentTime = state.subtitles[state.activeIndex].startMs / 1000 + 0.01;
      }
      v.play();
    } else {
      v.pause();
    }
  }

  document.addEventListener("keydown", (e) => {
    if (!isOverlayAllowed() || !isWatchPage()) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "a" || e.key === "A") { e.preventDefault(); jumpSubtitle(-1); }
    else if (e.key === "d" || e.key === "D") { e.preventDefault(); jumpSubtitle(1); }
    else if (e.key === "s" || e.key === "S") { e.preventDefault(); replayOrToggle(); }
    else if (e.key === "[") { e.preventDefault(); applySubOffset(state.lrcOffsetMs - 500); }
    else if (e.key === "]") { e.preventDefault(); applySubOffset(state.lrcOffsetMs + 500); }
  });

  function msToSubTime(ms, sep) {
    const safe = Math.max(0, Math.round(ms));
    const h = Math.floor(safe / 3600000);
    const m = Math.floor((safe % 3600000) / 60000);
    const s = Math.floor((safe % 60000) / 1000);
    const rem = safe % 1000;
    const p2 = (n) => (n < 10 ? "0" : "") + n;
    const p3 = (n) => (n < 10 ? "00" : n < 100 ? "0" : "") + n;
    return p2(h) + ":" + p2(m) + ":" + p2(s) + sep + p3(rem);
  }

  function exportSubtitles(format) {
    if (!state.subtitles || state.subtitles.length === 0) return false;
    const baseName = (document.title || "YanzSub_Subtitles")
      .replace(/\s*-\s*YouTube$/i, "")
      .replace(/_哔哩哔哩_bilibili$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim() || "YanzSub_Subtitles";

    let content = "";
    let ext = "srt";

    if (format === "txt_dual") {
      ext = "txt";
      content = state.subtitles.map((s) => (s.trans ? s.text + "\n" + s.trans : s.text)).join("\n\n");
    } else if (format === "vtt_dual") {
      ext = "vtt";
      content = "WEBVTT\n\n" + state.subtitles.map((s, i) => {
        const line = s.trans ? s.text + "\n" + s.trans : s.text;
        return (i + 1) + "\n" + msToSubTime(s.startMs, ".") + " --> " + msToSubTime(s.endMs, ".") + "\n" + line;
      }).join("\n\n");
    } else {
      ext = "srt";
      content = state.subtitles.map((s, i) => {
        let line = s.text;
        if (format === "srt_dual" && s.trans) line = s.text + "\n" + s.trans;
        else if (format === "srt_trans") line = s.trans || s.text;
        return (i + 1) + "\n" + msToSubTime(s.startMs, ",") + " --> " + msToSubTime(s.endMs, ",") + "\n" + line;
      }).join("\n\n");
    }

    const blob = new Blob(["\uFEFF" + content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = baseName + "." + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }

  // ============================================================
  // RUNTIME & PAGE MESSAGE HANDLERS
  // ============================================================
  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "GET_STATE") {
      localeReadyPromise.then(() => {
        const meta = getVideoMusicMeta();
        sendResponse({
          isWatchPage: isWatchPage(),
          site: IS_BILI ? "bilibili" : (IS_YT_MUSIC ? "ytmusic" : (IS_YT ? "youtube" : "other")),
          enabled: state.enabled,
          autoSkipped: state.autoSkipped,
          autoSkipReason: state.autoSkipReason,
          detectedVideoLang: state.detectedVideoLang,
          userLocale: state.userLocale,
          autoPause: state.autoPause,
          loopCurrent: state.loopCurrent,
          aiAsrActive: state.aiAsrActive,
          isLrclibActive: state.isLrclibActive,
          lyricsCandidates: state.lyricsCandidates.map((c) => ({
            id: c.id,
            source: c.source,
            trackName: c.trackName,
            artistName: c.artistName,
            isWordSynced: !!c.isWordSynced
          })),
          activeLyricsCandidateId: state.activeLyricsCandidateId,
          lrcOffsetMs: state.lrcOffsetMs,
          videoTitle: meta.title,
          tracks: state.tracks,
          currentTrackIndex: state.currentTrackIndex,
          subtitles: state.subtitles,
          activeIndex: state.activeIndex,
          statusMsg: state.statusMsg,
          statusIsError: state.statusIsError
        });
      });
      return true;
    }

    if (msg.type === "LOAD_LRCLIB") {
      loadLrclibForCurrentVideo(msg.customQuery || "").then(sendResponse);
      return true;
    }

    if (msg.type === "SELECT_LYRICS_CANDIDATE") {
      const cand = state.lyricsCandidates.find((c) => (c.id || c.source) === msg.candidateId);
      if (!cand) {
        sendResponse({ success: false, error: "Không tìm thấy nguồn lời này." });
        return;
      }
      activateLyricsCandidate(cand, getVideoMusicMeta()).then(sendResponse);
      return true;
    }

    if (msg.type === "SHIFT_SUB_OFFSET") {
      const nextOffset = msg.reset ? 0 : (state.lrcOffsetMs + (Number(msg.deltaMs) || 0));
      applySubOffset(nextOffset);
      sendResponse({ success: true, lrcOffsetMs: state.lrcOffsetMs });
      return;
    }

    if (msg.type === "TOGGLE_STATE") {
      if (msg.key === "enabled") setEnabledState(msg.value);
      else if (msg.key === "autoPause") state.autoPause = msg.value;
      else if (msg.key === "loopCurrent") state.loopCurrent = msg.value;
      return;
    }

    if (msg.type === "FORCE_ENABLE_VIDEO") {
      forceEnableCurrentVideo();
      sendResponse({ success: true });
      return;
    }

    if (msg.type === "TOGGLE_AI_ASR") {
      if (state.aiAsrActive) stopAiAsr();
      else startAiAsr();
      return;
    }

    if (msg.type === "LOAD_CUSTOM_SUBS") {
      stopAiAsr();
      cancelActiveTranslation();
      const vid = state.currentVideoId || getVideoMusicMeta().videoId;
      if (vid) state.manualOverrideVideoId = vid;
      state.enabled = true;
      state.autoSkipped = false;
      ensureOverlayUI();
      const parsed = parseSrtOrVtt(msg.rawText || "");
      if (parsed.length === 0) {
        sendResponse({ success: false, error: "File phụ đề không hợp lệ hoặc rỗng." });
        return;
      }
      state.isLrclibActive = false;
      state.lrcOffsetMs = 0;
      state.subtitles = parsed;
      state.activeIndex = -1;
      state.pausedAtIndex = -1;
      state.currentLang = msg.sourceLang || "auto";
      resetYtDomState();
      syncNativeSubVisibility();
      notifyPopup({ type: "LT_POPUP_SYNC", subtitles: state.subtitles, activeIndex: -1 });
      checkSubtitleTick();
      translateAllSubtitles(state.currentLang);
      sendResponse({ success: true, count: parsed.length });
      return;
    }

    if (msg.type === "JUMP_SUB") { jumpSubtitle(msg.offset); return; }
    if (msg.type === "REPLAY_TOGGLE") { replayOrToggle(); return; }
    if (msg.type === "SEEK_TO") {
      const v = state.videoEl || getVideoElement();
      if (v) {
        state.videoEl = v;
        state.pausedAtIndex = -1;
        v.currentTime = msg.startMs / 1000 + 0.01;
        v.play();
        checkSubtitleTick();
      }
      return;
    }
    if (msg.type === "SELECT_TRACK") {
      stopAiAsr();
      cancelActiveTranslation();
      const vid = state.currentVideoId || getVideoMusicMeta().videoId;
      if (vid) state.manualOverrideVideoId = vid;
      state.autoSkipped = false;
      state.enabled = true;
      state.isLrclibActive = false;
      state.lrcOffsetMs = 0;
      state.currentTrackIndex = msg.index;
      syncNativeSubVisibility();
      setStatus("Đang tải phụ đề...", false);
      if (IS_YT) window.postMessage({ type: "LT_SELECT_TRACK", track: state.tracks[msg.index] }, "*");
      return;
    }
    if (msg.type === "SETTINGS_UPDATED") {
      state.settings = { ...DEFAULT_SETTINGS, ...msg.settings };
      refreshUserLocale(false).then(() => {
        if (msg.retranslate && !state.autoSkipped) retranslateAll();
      });
      return;
    }
    if (msg.type === "APPEARANCE_UPDATED") {
      state.appearance = { ...DEFAULT_APPEARANCE, ...msg.appearance, v3Migrated: true };
      applyAppearanceToOverlay();
      remountOverlayForStyle();
      if (state.activeIndex !== -1 && isOverlayAllowed()) renderOverlay(state.subtitles[state.activeIndex]);
      return;
    }
    if (msg.type === "DOWNLOAD_SUBS") { sendResponse({ success: exportSubtitles(msg.format || "srt_dual") }); return; }
    if (msg.type === "RETRANSLATE") {
      if (state.autoSkipped) forceEnableCurrentVideo();
      else retranslateAll();
      return;
    }
  });

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;

    if (IS_YT && event.data?.type === "LT_CAPTIONS_DATA") {
      const incomingVid = event.data.videoId || "";
      const isSameVideoWithSubs = Boolean(incomingVid && incomingVid === state.currentVideoId && state.subtitles.length > 0);

      ensureOverlayUI();
      state.currentVideoId = incomingVid;
      state.currentVideoTitle = event.data.videoTitle || state.currentVideoTitle || "";
      state.currentChannel = event.data.channelName || state.currentChannel || "";
      state.defaultAudioLang = event.data.defaultAudioLang || "";
      state.tracks = event.data.tracks || [];

      await localeReadyPromise;
      const targetLang = getEffectiveTargetLang();
      const titleDet = (!state.defaultAudioLang && state.currentVideoTitle)
        ? await detectLangViaBg(state.currentVideoTitle)
        : { lang: "", confidence: 0 };
      if (state.currentVideoId !== incomingVid) return;
      const preferredIdx = DTLang.pickPreferredTrackIndex(
        state.tracks,
        state.defaultAudioLang,
        targetLang,
        titleDet.confidence >= 0.65 ? titleDet.lang : "",
        state.currentVideoTitle
      );
      state.currentTrackIndex = preferredIdx;
      const chosenTrack = state.tracks[state.currentTrackIndex];

      // If timedtext for this EXACT video & matching preferred track already arrived & wasn't auto-skipped, keep it!
      const alreadyHasRightSubs = Boolean(
        isSameVideoWithSubs &&
        !state.autoSkipped &&
        (!chosenTrack?.languageCode || state.currentLang === "auto" || DTLang.languagesMatch(state.currentLang, chosenTrack.languageCode))
      );
      if (alreadyHasRightSubs) {
        notifyPopup({
          type: "LT_POPUP_FULL_REFRESH",
          tracks: state.tracks,
          currentTrackIndex: state.currentTrackIndex,
          subtitles: state.subtitles,
          activeIndex: state.activeIndex,
          autoSkipped: state.autoSkipped,
          autoSkipReason: state.autoSkipReason,
          detectedVideoLang: state.detectedVideoLang,
          userLocale: state.userLocale
        });
        return;
      }

      stopAiAsr();
      cancelActiveTranslation();
      resetYtDomState();
      state.isLrclibActive = false;
      state.lyricsCandidates = [];
      state.activeLyricsCandidateId = "";
      state.lrcOffsetMs = 0;
      state.subtitles = [];
      state.rawJson3 = null;
      state.activeIndex = -1;
      state.detectedVideoLang = "";
      syncNativeSubVisibility();
      renderOverlay(null);

      // Evaluate Geo-IP + Native Language Auto-Skip BEFORE activating captions!
      const dec = await evaluateAndApplyAutoSkip({
        trackLang: chosenTrack?.languageCode || "",
        audioLang: state.defaultAudioLang,
        title: state.currentVideoTitle
      });

      // Re-check: if video navigated away or timedtext already landed during await, don't clobber
      if (state.currentVideoId !== incomingVid) return;

      if (!dec.shouldSkip) {
        if (state.tracks.length === 0) {
          setStatus("Video không có phụ đề (bấm 🎵 Lời nhạc, 🎙 AI Sub hoặc 📂 .SRT).", false);
        } else if (state.enabled && state.subtitles.length === 0) {
          setStatus("Đang tải phụ đề từ YouTube...", false);
          window.postMessage({ type: "LT_ACTIVATE_DEFAULT_TRACK", track: chosenTrack }, "*");
        }
      }

      notifyPopup({
        type: "LT_POPUP_FULL_REFRESH",
        tracks: state.tracks,
        currentTrackIndex: state.currentTrackIndex,
        subtitles: state.subtitles,
        activeIndex: state.activeIndex,
        autoSkipped: state.autoSkipped,
        autoSkipReason: state.autoSkipReason,
        detectedVideoLang: state.detectedVideoLang,
        userLocale: state.userLocale
      });
    }

    if (IS_YT && event.data?.type === "LT_TIMEDTEXT_DATA") {
      const incomingVid = event.data.videoId || getVideoMusicMeta().videoId || "";
      if (incomingVid && state.currentVideoId && incomingVid !== state.currentVideoId) return;
      if (incomingVid && !state.currentVideoId) state.currentVideoId = incomingVid;

      // Avoid restarting translation if identical track payload is replayed for same video
      if (state.rawJson3 === event.data.data && state.subtitles.length > 0 && (state.isTranslating || state.subtitles.some((s) => s.trans))) {
        return;
      }

      stopAiAsr();
      cancelActiveTranslation();
      resetYtDomState();
      ensureOverlayUI();
      state.isLrclibActive = false;
      state.lrcOffsetMs = 0;
      state.rawJson3 = event.data.data;
      state.subtitles = parseJson3Events(event.data.data);
      state.activeIndex = -1;
      state.pausedAtIndex = -1;
      syncNativeSubVisibility();

      if (state.subtitles.length > 0) {
        const sample = DTLang.sampleSubtitlesEvenly(state.subtitles, 24);
        const dec = await evaluateAndApplyAutoSkip({
          subSampleText: sample,
          trackLang: event.data.lang || state.tracks[state.currentTrackIndex]?.languageCode || "",
          audioLang: state.defaultAudioLang,
          title: state.currentVideoTitle
        });

        if (incomingVid && state.currentVideoId && state.currentVideoId !== incomingVid) return;

        if (state.statusIsError) setStatus("", false);
        state.currentLang = dec.videoLang && dec.videoLang !== "auto"
          ? dec.videoLang
          : (DTLang.normalizeLangCode(event.data.lang) || "auto");

        // Sync active track dropdown when actual subtitle/transcript language differs from selected track
        const resolvedTrackLang = event.data.lang || (state.currentLang && state.currentLang !== "auto" ? state.currentLang : "");
        if (resolvedTrackLang && state.tracks.length > 0) {
          const curTrack = state.tracks[state.currentTrackIndex];
          if (!curTrack || !DTLang.languagesMatch(curTrack.languageCode, resolvedTrackLang, { strictChinese: true })) {
            const manualIdx = state.tracks.findIndex(
              (t) => !t.isAuto && DTLang.languagesMatch(t.languageCode, resolvedTrackLang, { strictChinese: true })
            );
            const matchIdx =
              manualIdx !== -1
                ? manualIdx
                : state.tracks.findIndex((t) => DTLang.languagesMatch(t.languageCode, resolvedTrackLang, { strictChinese: true }));
            if (matchIdx !== -1) state.currentTrackIndex = matchIdx;
          }
        }

        notifyPopup({
          type: "LT_POPUP_SYNC",
          subtitles: state.subtitles,
          activeIndex: -1,
          currentTrackIndex: state.currentTrackIndex,
          autoSkipped: state.autoSkipped,
          autoSkipReason: state.autoSkipReason,
          detectedVideoLang: state.detectedVideoLang
        });

        if (!dec.shouldSkip && state.enabled && !DTLang.languagesMatch(state.currentLang, getEffectiveTargetLang(), { strictChinese: true })) {
          checkSubtitleTick();
          translateAllSubtitles(state.currentLang);
        } else if (!dec.shouldSkip && state.enabled) {
          checkSubtitleTick();
        }
      } else {
        setStatus("Không tìm thấy lời phụ đề.", false);
      }
    }

    if (IS_YT && event.data?.type === "LT_TIMEDTEXT_ERROR") {
      const incomingVid = event.data.videoId || "";
      if (incomingVid && state.currentVideoId && incomingVid !== state.currentVideoId) return;
      if (state.subtitles.length > 0 || state.ytDomSubActive || state.autoSkipped) return;
      syncNativeSubVisibility();
      const code = Number(event.data.status) || 0;
      if (code === 429) {
        setStatus("YouTube đang chặn tải phụ đề (HTTP 429 từ IP mạng hiện tại). Hãy đăng nhập Google trên YouTube, đổi mạng/IPv6 hoặc dùng 🎙 AI Sub / 🎵 Lời nhạc.", true);
      } else if (code >= 400) {
        setStatus(`YouTube trả về lỗi HTTP ${code} khi tải phụ đề. Thử chọn lại track hoặc dùng 🎙 AI Sub / 🎵 Lời nhạc.`, true);
      }
    }

    if (IS_BILI && event.data?.type === "DT_BILI_JSON") {
      biliFetchedUrls.add(event.data.url);
      loadBiliJsonData(event.data.data);
    }

    if (IS_BILI && event.data?.type === "DT_BILI_RESOURCE_URL") {
      const u = event.data.url;
      if (!u || biliFetchedUrls.has(u) || state.subtitles.length > 0) return;
      biliFetchedUrls.add(u);
      sendBgMessage({ type: "FETCH_BILI_SUB_URL", url: u })
        .then((res) => {
          if (res?.success && res.data && state.subtitles.length === 0) {
            loadBiliJsonData(res.data);
          }
        })
        .catch(() => {});
    }
  });

  if (IS_YT) {
    setInterval(() => {
      if (isWatchPage()) {
        if (!playerToggleBtn || !document.contains(playerToggleBtn)) ensurePlayerToggleButton();
        const pc = getPlayerContainer();
        if (pc && pc !== observedPlayerEl) {
          observePlayerChrome(pc);
          remountOverlayForStyle();
        }
        if (overlayEl) {
          const expectedHost = shouldUseBelowDock() ? belowDockEl : getOverlayMountHost().host;
          if (!overlayEl.isConnected || (expectedHost && overlayEl.parentNode !== expectedHost)) {
            remountOverlayForStyle();
            updateResponsiveScale(pc || observedPlayerEl);
          }
          const nowFs = isFullscreen();
          if (nowFs !== lastKnownFullscreen) {
            lastKnownFullscreen = nowFs;
            remountOverlayForStyle();
            updateResponsiveScale(pc || observedPlayerEl);
            ensurePopupHost();
          }
        }
        if (!state.videoEl || !state.videoEl.isConnected) bindVideoEvents();
        tickYtDomObserver();
      }
    }, 350);

    // Ensure initial page load connects even if injected.js fired before content.js listener attached
    setTimeout(() => {
      if (isWatchPage() && !state.currentVideoId && state.tracks.length === 0 && state.subtitles.length === 0) {
        ensureOverlayUI();
        window.postMessage({ type: "LT_REQUEST_CAPTIONS" }, "*");
      }
    }, 900);

    window.addEventListener("yt-navigate-finish", () => {
      const nextVid = getVideoMusicMeta().videoId;
      if (nextVid && nextVid === state.currentVideoId && (state.subtitles.length > 0 || state.autoSkipped || state.tracks.length > 0)) {
        ensureOverlayUI();
        return;
      }
      stopAiAsr();
      cancelActiveTranslation();
      stopSyncTimer();
      resetYtDomState();
      state.isLrclibActive = false;
      state.autoSkipped = false;
      state.autoSkipReason = "";
      state.manualOverrideVideoId = null;
      state.lrcOffsetMs = 0;
      state.videoEl = null;
      syncNativeSubVisibility();
      if (isWatchPage()) {
        setTimeout(() => {
          ensureOverlayUI();
          const curVid = getVideoMusicMeta().videoId;
          if (!state.currentVideoId || state.currentVideoId !== curVid || (state.tracks.length === 0 && state.subtitles.length === 0)) {
            window.postMessage({ type: "LT_REQUEST_CAPTIONS" }, "*");
          }
        }, 650);
      } else {
        if (overlayEl) overlayEl.style.display = "none";
        if (belowDockEl) belowDockEl.style.display = "none";
      }
    });
  }
})();
