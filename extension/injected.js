(function () {
  "use strict";

  const IS_BILI = location.hostname.includes("bilibili.com");
  const IS_YT_MUSIC = location.hostname === "music.youtube.com";
  const IS_YT = location.hostname.includes("youtube.com");

  let lastVideoId = null;
  let capturedForVideo = null;
  let pendingAutoTrigger = false;
  const capturedBiliUrls = new Set();

  function isSubRequest(url) {
    if (typeof url !== "string") return false;
    if (IS_YT) return url.includes("/api/timedtext");
    if (IS_BILI) {
      const u = url.toLowerCase();
      return u.includes("subtitle") && !/\.(png|svg|jpg|jpeg|webp|css|js|mp4|m4s)(\?|$)/.test(u);
    }
    return false;
  }

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this._ltIsSub = isSubRequest(url);
    this._ltUrl = this._ltIsSub ? url : "";
    return origOpen.apply(this, arguments);
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (this._ltIsSub) {
      this.addEventListener("load", function () {
        try {
          if (this.responseText && this.responseText.trim().startsWith("{")) {
            handleCapturedJson(this._ltUrl, JSON.parse(this.responseText));
          }
        } catch (e) {}
      });
    }
    return origSend.apply(this, arguments);
  };

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
    if (!isSubRequest(url)) {
      return origFetch.apply(this, args);
    }
    return origFetch.apply(this, args).then(async (response) => {
      try {
        const text = await response.clone().text();
        if (text && text.trim().startsWith("{")) {
          handleCapturedJson(url, JSON.parse(text));
        }
      } catch (e) {}
      return response;
    });
  };

  function getYtVideoId() {
    const p = window.location.pathname;
    if (p.startsWith("/shorts/")) {
      return p.split("/shorts/")[1]?.split(/[/?#]/)[0] || "";
    }
    const qv = new URLSearchParams(window.location.search).get("v");
    if (qv) return qv;
    const player = getYtPlayer();
    try {
      const vd = player?.getVideoData?.();
      if (vd?.video_id) return vd.video_id;
    } catch (e) {}
    return "";
  }

  function getYtPlayer() {
    if (window.location.pathname.startsWith("/shorts/")) {
      return document.getElementById("shorts-player") || document.getElementById("movie_player");
    }
    return document.getElementById("movie_player");
  }

  function handleCapturedJson(url, data) {
    if (IS_YT) {
      try {
        const u = new URL(url, window.location.origin);
        const vid = u.searchParams.get("v") || getYtVideoId();
        const lang = u.searchParams.get("lang") || "";
        const tlang = u.searchParams.get("tlang") || "";
        if (!tlang) {
          capturedForVideo = vid;
          window.postMessage({ type: "LT_TIMEDTEXT_DATA", videoId: vid, lang, data }, "*");
        }
      } catch (e) {}
    } else if (IS_BILI) {
      if (data && Array.isArray(data.body) && data.body.length > 0) {
        capturedBiliUrls.add(url);
        window.postMessage({ type: "DT_BILI_JSON", url, data }, "*");
      }
    }
  }

  async function fetchTrackJsonFallback(track, videoId) {
    if (!track?.baseUrl) return;
    try {
      const u = new URL(track.baseUrl, window.location.origin);
      u.searchParams.set("fmt", "json3");
      const res = await origFetch.call(window, u.toString(), { credentials: "include" });
      if (!res.ok) return;
      const text = await res.text();
      if (text && text.trim().startsWith("{")) {
        const parsed = JSON.parse(text);
        if (parsed && Array.isArray(parsed.events) && parsed.events.length > 0) {
          capturedForVideo = videoId || getYtVideoId();
          window.postMessage({
            type: "LT_TIMEDTEXT_DATA",
            videoId: capturedForVideo,
            lang: track.languageCode || "",
            data: parsed
          }, "*");
        }
      }
    } catch {}
  }

  function triggerPlayerCaptions(track) {
    const player = getYtPlayer();
    const vid = getYtVideoId();
    if (player) {
      try {
        if (typeof player.loadModule === "function") player.loadModule("captions");
        if (track && typeof player.setOption === "function") {
          player.setOption("captions", "track", { languageCode: track.languageCode, vssId: track.vssId });
        }
      } catch (e) {}

      setTimeout(() => {
        const ccBtn = player.querySelector?.(".ytp-subtitles-button") || document.querySelector(".ytp-subtitles-button");
        if (ccBtn && ccBtn.getAttribute("aria-pressed") === "false") {
          ccBtn.click();
        } else if (capturedForVideo !== getYtVideoId() && ccBtn) {
          ccBtn.click();
          setTimeout(() => ccBtn.click(), 120);
        }
      }, 200);
    }

    // Reliable fallback: if YouTube did not fire /api/timedtext (cached, Shorts, YT Music, or CC button missing),
    // fetch json3 directly from track.baseUrl inside MAIN world
    setTimeout(() => {
      if (capturedForVideo !== vid && vid === getYtVideoId()) {
        fetchTrackJsonFallback(track, vid);
      }
    }, 950);
  }

  function extractDefaultAudioLang(playerResponse, tracks) {
    try {
      // 1. Real spoken audio track from adaptiveFormats (NEVER defaultCaptionTrackIndex which is user's UI locale!)
      const formats = playerResponse?.streamingData?.adaptiveFormats;
      if (Array.isArray(formats)) {
        const defaultAudio =
          formats.find((f) => f?.audioTrack?.audioIsDefault && f?.audioTrack?.id) ||
          formats.find((f) => f?.audioTrack?.isAutoDubbed === false && f?.audioTrack?.id) ||
          formats.find((f) => f?.audioTrack?.id);
        const id = defaultAudio?.audioTrack?.id || "";
        if (id) return id.split(".")[0];
      }
      // 2. YouTube's auto-generated speech-to-text (ASR) track ALWAYS matches the video's true spoken language
      const asrTrack = Array.isArray(tracks) ? tracks.find((t) => t.isAuto && t.languageCode) : null;
      if (asrTrack) return asrTrack.languageCode;
    } catch (e) {}
    return "";
  }

  function extractYtCaptions(force = false) {
    if (!IS_YT) return;
    const p = window.location.pathname;
    const isVideoView = p === "/watch" || p.startsWith("/shorts/") || IS_YT_MUSIC;
    if (!isVideoView) return;

    const currentVideoId = getYtVideoId();
    if (!currentVideoId) return;

    const player = getYtPlayer();
    if (!player || typeof player.getPlayerResponse !== "function") {
      setTimeout(() => extractYtCaptions(force), 400);
      return;
    }

    const playerResponse = player.getPlayerResponse();
    if (playerResponse?.videoDetails?.videoId && playerResponse.videoDetails.videoId !== currentVideoId) {
      setTimeout(() => extractYtCaptions(force), 400);
      return;
    }
    if (!force && currentVideoId === lastVideoId) return;

    lastVideoId = currentVideoId;
    capturedForVideo = null;
    pendingAutoTrigger = false;

    const rawTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const mappedTracks = rawTracks.map((t) => ({
      languageCode: t.languageCode || "",
      vssId: t.vssId || "",
      name: t.name?.simpleText || t.name?.runs?.map((r) => r.text).join("") || t.languageCode || "",
      baseUrl: t.baseUrl || "",
      isAuto: t.kind === "asr"
    }));

    const defaultAudioLang = extractDefaultAudioLang(playerResponse, mappedTracks);
    const videoTitle = playerResponse?.videoDetails?.title || document.title || "";
    const channelName = playerResponse?.videoDetails?.author || "";
    const durationSec = Number(playerResponse?.videoDetails?.lengthSeconds || 0);

    // Send metadata FIRST; content.js decides (based on Geo-IP + auto-skip) whether to activate captions
    window.postMessage({
      type: "LT_CAPTIONS_DATA",
      videoId: currentVideoId,
      tracks: mappedTracks,
      defaultAudioLang,
      videoTitle,
      channelName,
      durationSec
    }, "*");
  }

  // --- BILIBILI ---
  function scanBiliResources() {
    if (!IS_BILI) return;
    try {
      const entries = performance.getEntriesByType("resource");
      for (const entry of entries) {
        if (isSubRequest(entry.name) && !capturedBiliUrls.has(entry.name)) {
          capturedBiliUrls.add(entry.name);
          window.postMessage({ type: "DT_BILI_RESOURCE_URL", url: entry.name }, "*");
        }
      }
    } catch (e) {}
  }

  if (IS_YT) {
    let lastHref = location.href;
    const onNav = () => {
      lastVideoId = null;
      capturedForVideo = null;
      setTimeout(() => extractYtCaptions(true), 350);
    };

    window.addEventListener("yt-navigate-finish", onNav);

    // Shorts & YouTube Music SPA URL changes may not always fire yt-navigate-finish
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        onNav();
      } else if (IS_YT_MUSIC) {
        const vid = getYtVideoId();
        if (vid && vid !== lastVideoId) extractYtCaptions(true);
      }
    }, 900);

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (event.data?.type === "LT_REQUEST_CAPTIONS") {
        extractYtCaptions(true);
      } else if (event.data?.type === "LT_SELECT_TRACK") {
        capturedForVideo = null;
        triggerPlayerCaptions(event.data.track);
      } else if (event.data?.type === "LT_ACTIVATE_DEFAULT_TRACK") {
        const track = event.data.track;
        if (track) {
          pendingAutoTrigger = true;
          triggerPlayerCaptions(track);
        }
      }
    });

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => extractYtCaptions(false));
    } else {
      extractYtCaptions(false);
    }
  }

  if (IS_BILI) {
    scanBiliResources();
    setTimeout(scanBiliResources, 250);
    setTimeout(scanBiliResources, 650);
    setTimeout(scanBiliResources, 1200);
    setInterval(scanBiliResources, 1500);
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      if (event.data?.type === "DT_BILI_RESCAN") scanBiliResources();
    });
  }
})();
