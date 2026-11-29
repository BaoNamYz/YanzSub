(function () {
  "use strict";

  const IS_BILI = location.hostname.includes("bilibili.com");
  const IS_YT_MUSIC = location.hostname === "music.youtube.com";
  const IS_YT = location.hostname.includes("youtube.com");

  let lastVideoId = null;
  let capturedForVideo = null;
  let cachedTimedText = null; // { videoId, lang, data }
  let lastHref = location.href;
  const capturedBiliUrls = new Set();
  const retriedTlangUrls = new Set();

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

  function parseTimedTextPayload(rawText) {
    const t = String(rawText || "").trim();
    if (!t) return null;
    if (t.startsWith("{")) {
      try {
        const parsed = JSON.parse(t);
        if (parsed && Array.isArray(parsed.events)) return parsed;
      } catch {}
      return null;
    }
    // Support YouTube XML timedtext (<timedtext> / <transcript>) as fallback
    if (t.startsWith("<")) {
      try {
        const doc = new DOMParser().parseFromString(t, "text/xml");
        const events = [];
        const pNodes = doc.querySelectorAll("p[t]");
        if (pNodes.length > 0) {
          pNodes.forEach((p) => {
            const tStartMs = parseInt(p.getAttribute("t") || "0", 10);
            const dDurationMs = parseInt(p.getAttribute("d") || "3500", 10);
            const sNodes = p.querySelectorAll("s");
            const segs = sNodes.length > 0
              ? Array.from(sNodes).map((s) => ({
                  utf8: s.textContent || "",
                  tOffsetMs: parseInt(s.getAttribute("t") || "0", 10)
                }))
              : [{ utf8: p.textContent || "" }];
            if (segs.some((x) => x.utf8.trim())) events.push({ tStartMs, dDurationMs, segs });
          });
        } else {
          doc.querySelectorAll("text[start]").forEach((node) => {
            const tStartMs = Math.round(parseFloat(node.getAttribute("start") || "0") * 1000);
            const dDurationMs = Math.round(parseFloat(node.getAttribute("dur") || "3.5") * 1000);
            const txt = node.textContent || "";
            if (txt.trim()) events.push({ tStartMs, dDurationMs, segs: [{ utf8: txt }] });
          });
        }
        return events.length > 0 ? { events } : null;
      } catch {}
    }
    return null;
  }

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (this._ltIsSub) {
      this.addEventListener("load", function () {
        try {
          if (IS_YT) {
            const data = parseTimedTextPayload(this.responseText);
            if (data) handleCapturedJson(this._ltUrl, data);
          } else if (this.responseText && this.responseText.trim().startsWith("{")) {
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
        if (IS_YT) {
          const data = parseTimedTextPayload(text);
          if (data) handleCapturedJson(url, data);
        } else if (text && text.trim().startsWith("{")) {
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

  function emitTimedText(vid, lang, data) {
    if (!vid || !data || !Array.isArray(data.events) || data.events.length === 0) return;
    capturedForVideo = vid;
    cachedTimedText = { videoId: vid, lang: lang || "", data };
    window.postMessage({ type: "LT_TIMEDTEXT_DATA", videoId: vid, lang: lang || "", data }, "*");
  }

  async function refetchWithoutTlang(rawUrl, vid, lang) {
    try {
      const u = new URL(rawUrl, window.location.origin);
      u.searchParams.delete("tlang");
      u.searchParams.set("fmt", "json3");
      const cleanUrl = u.toString();
      if (retriedTlangUrls.has(cleanUrl)) return;
      retriedTlangUrls.add(cleanUrl);
      if (retriedTlangUrls.size > 40) retriedTlangUrls.clear();
      const res = await origFetch.call(window, cleanUrl, { credentials: "include" });
      if (!res.ok) return;
      const text = await res.text();
      if (text && text.trim().startsWith("{")) {
        emitTimedText(vid, lang, JSON.parse(text));
      }
    } catch {}
  }

  function handleCapturedJson(url, data) {
    if (IS_YT) {
      try {
        const u = new URL(url, window.location.origin);
        const vid = u.searchParams.get("v") || getYtVideoId();
        const lang = u.searchParams.get("lang") || "";
        const tlang = u.searchParams.get("tlang") || "";
        if (tlang) {
          // User had YouTube auto-translate enabled; re-fetch same signed URL (preserving &pot=) without tlang!
          refetchWithoutTlang(url, vid, lang);
          return;
        }
        emitTimedText(vid, lang, data);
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
        emitTimedText(videoId || getYtVideoId(), track.languageCode || "", parsed);
      }
    } catch {}
  }

  function langBase(code) {
    return String(code || "").toLowerCase().replace(/_/g, "-").split("-")[0];
  }

  function triggerPlayerCaptions(track, forceRefetch = false) {
    const player = getYtPlayer();
    const vid = getYtVideoId();

    // Instant replay if we ALREADY captured matching timedtext for this exact video (prevents deadlock!)
    if (
      !forceRefetch &&
      cachedTimedText &&
      cachedTimedText.videoId === vid &&
      (!track?.languageCode || !cachedTimedText.lang || langBase(cachedTimedText.lang) === langBase(track.languageCode))
    ) {
      emitTimedText(cachedTimedText.videoId, cachedTimedText.lang, cachedTimedText.data);
      return;
    }

    if (player) {
      try {
        if (typeof player.loadModule === "function") player.loadModule("captions");
        if (track && typeof player.setOption === "function") {
          player.setOption("captions", "track", { languageCode: track.languageCode, vssId: track.vssId });
        }
      } catch (e) {}

      setTimeout(() => {
        if (vid !== getYtVideoId()) return;
        const alreadyHaveRightTrack =
          !forceRefetch &&
          cachedTimedText &&
          cachedTimedText.videoId === vid &&
          (!track?.languageCode || langBase(cachedTimedText.lang) === langBase(track.languageCode));
        if (alreadyHaveRightTrack) {
          emitTimedText(cachedTimedText.videoId, cachedTimedText.lang, cachedTimedText.data);
          return;
        }
        const ccBtn = player.querySelector?.(".ytp-subtitles-button") || document.querySelector(".ytp-subtitles-button");
        if (!ccBtn) return;
        const pressed = ccBtn.getAttribute("aria-pressed");
        if (pressed === "false") {
          ccBtn.click();
          // Re-assert desired original track once YouTube finishes loading the captions module
          setTimeout(() => {
            try {
              if (track && typeof player.setOption === "function") {
                player.setOption("captions", "track", { languageCode: track.languageCode, vssId: track.vssId });
              }
            } catch {}
          }, 260);
        } else if (pressed === "true") {
          ccBtn.click();
          setTimeout(() => {
            if (ccBtn.getAttribute("aria-pressed") === "false") ccBtn.click();
            setTimeout(() => {
              try {
                if (track && typeof player.setOption === "function") {
                  player.setOption("captions", "track", { languageCode: track.languageCode, vssId: track.vssId });
                }
              } catch {}
            }, 180);
          }, 180);
        }
      }, 180);
    }

    // Fallback: direct baseUrl json3 fetch if player didn't emit /api/timedtext
    setTimeout(() => {
      if (vid !== getYtVideoId()) return;
      const gotIt =
        cachedTimedText &&
        cachedTimedText.videoId === vid &&
        (!track?.languageCode || !cachedTimedText.lang || langBase(cachedTimedText.lang) === langBase(track.languageCode));
      if (!gotIt) {
        fetchTrackJsonFallback(track, vid);
      }
    }, 1050);
  }

  function extractDefaultAudioLang(playerResponse, tracks) {
    try {
      const formats = playerResponse?.streamingData?.adaptiveFormats;
      if (Array.isArray(formats)) {
        const defaultAudio =
          formats.find((f) => f?.audioTrack?.audioIsDefault && f?.audioTrack?.id) ||
          formats.find((f) => f?.audioTrack?.isAutoDubbed === false && f?.audioTrack?.id) ||
          formats.find((f) => f?.audioTrack?.id);
        const id = defaultAudio?.audioTrack?.id || "";
        if (id) return id.split(".")[0];
      }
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

    const isNewVideo = currentVideoId !== lastVideoId;
    lastVideoId = currentVideoId;
    if (isNewVideo) {
      capturedForVideo = null;
      if (cachedTimedText && cachedTimedText.videoId !== currentVideoId) {
        cachedTimedText = null;
      }
    }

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
    let navTimer = null;
    const onNav = () => {
      lastHref = location.href; // Keep in sync so setInterval NEVER double-fires!
      const vid = getYtVideoId();
      if (vid && vid === lastVideoId) return;
      lastVideoId = null;
      capturedForVideo = null;
      cachedTimedText = null;
      if (navTimer) clearTimeout(navTimer);
      navTimer = setTimeout(() => extractYtCaptions(true), 350);
    };

    window.addEventListener("yt-navigate-finish", onNav);

    // Fallback for Shorts & YouTube Music SPA transitions
    setInterval(() => {
      if (location.href !== lastHref) {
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
        cachedTimedText = null;
        triggerPlayerCaptions(event.data.track, true);
      } else if (event.data?.type === "LT_ACTIVATE_DEFAULT_TRACK") {
        const track = event.data.track;
        if (track) {
          triggerPlayerCaptions(track, false);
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
