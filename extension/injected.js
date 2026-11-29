(function () {
  "use strict";

  const IS_BILI = location.hostname.includes("bilibili.com");
  const IS_YT_MUSIC = location.hostname === "music.youtube.com";
  const IS_YT = location.hostname.includes("youtube.com");

  let lastVideoId = null;
  let capturedForVideo = null;
  let cachedTimedText = null; // { videoId, lang, data }
  let desiredTrack = null;    // { videoId, languageCode, vssId, baseUrl, setAt }
  let timedTextBlockedForVideo = null;
  let lastHref = location.href;
  const capturedBiliUrls = new Set();
  const retriedTlangUrls = new Set();
  const reassertedWrongLangKeys = new Set();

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

  function extractVidFromUrl(url) {
    try {
      const u = new URL(url, window.location.origin);
      return u.searchParams.get("v") || getYtVideoId();
    } catch {
      return getYtVideoId();
    }
  }

  function emitTimedTextError(vid, status) {
    const targetVid = vid || getYtVideoId();
    if (!targetVid) return;
    if (status === 429) timedTextBlockedForVideo = targetVid;
    window.postMessage({ type: "LT_TIMEDTEXT_ERROR", videoId: targetVid, status }, "*");
  }

  function handleXhrTextBody(url, rawText) {
    if (IS_YT) {
      const data = parseTimedTextPayload(rawText);
      if (data) handleCapturedJson(url, data);
    } else if (rawText && rawText.trim().startsWith("{")) {
      try {
        handleCapturedJson(url, JSON.parse(rawText));
      } catch {}
    }
  }

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (this._ltIsSub) {
      this.addEventListener("load", function () {
        try {
          if (IS_YT && this.status >= 400) {
            emitTimedTextError(extractVidFromUrl(this._ltUrl), this.status);
            return;
          }
          const rt = this.responseType || "";
          if (rt === "" || rt === "text") {
            handleXhrTextBody(this._ltUrl, this.responseText);
          } else if (rt === "json") {
            if (this.response && typeof this.response === "object") {
              handleCapturedJson(this._ltUrl, this.response);
            }
          } else if (rt === "arraybuffer" && this.response instanceof ArrayBuffer) {
            const text = new TextDecoder("utf-8").decode(this.response);
            handleXhrTextBody(this._ltUrl, text);
          } else if (rt === "blob" && this.response && typeof this.response.text === "function") {
            const reqUrl = this._ltUrl;
            this.response.text().then((txt) => handleXhrTextBody(reqUrl, txt)).catch(() => {});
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
        if (IS_YT && !response.ok) {
          emitTimedTextError(extractVidFromUrl(url), response.status);
          return response;
        }
        const text = await response.clone().text();
        handleXhrTextBody(url, text);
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
    if (timedTextBlockedForVideo === vid) timedTextBlockedForVideo = null;
    cachedTimedText = { videoId: vid, lang: lang || "", data };
    window.postMessage({ type: "LT_TIMEDTEXT_DATA", videoId: vid, lang: lang || "", data }, "*");
  }

  function applyTrackToPlayer(player, track) {
    if (!player || !track || typeof player.setOption !== "function") return;
    try {
      let targetObj = { languageCode: track.languageCode, vssId: track.vssId };
      if (typeof player.getOption === "function") {
        const list = player.getOption("captions", "tracklist");
        if (Array.isArray(list) && list.length > 0) {
          const exact =
            list.find((t) => track.vssId && (t.vss_id === track.vssId || t.vssId === track.vssId)) ||
            list.find((t) => track.languageCode && langBase(t.languageCode) === langBase(track.languageCode) && !t.kind) ||
            list.find((t) => track.languageCode && langBase(t.languageCode) === langBase(track.languageCode));
          if (exact) targetObj = exact;
        }
      }
      player.setOption("captions", "track", targetObj);
    } catch {}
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
      if (!res.ok) {
        emitTimedTextError(vid, res.status);
        return;
      }
      const text = await res.text();
      const parsed = parseTimedTextPayload(text);
      if (parsed) emitTimedText(vid, lang, parsed);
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

        // Guard against YouTube's locale-default track (e.g. lang=vi in Vietnam) arriving first
        // while we are activating the video's original foreign track (e.g. lang=en).
        const activeDesired =
          desiredTrack &&
          desiredTrack.videoId === vid &&
          desiredTrack.languageCode &&
          Date.now() - desiredTrack.setAt < 5000
            ? desiredTrack
            : null;
        if (activeDesired && lang && langBase(lang) !== langBase(activeDesired.languageCode)) {
          const reKey = `${vid}:${activeDesired.languageCode}:${lang}`;
          if (!reassertedWrongLangKeys.has(reKey)) {
            reassertedWrongLangKeys.add(reKey);
            if (reassertedWrongLangKeys.size > 40) reassertedWrongLangKeys.clear();
            applyTrackToPlayer(getYtPlayer(), activeDesired);
          }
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
    const vid = videoId || getYtVideoId();
    if (timedTextBlockedForVideo && timedTextBlockedForVideo === vid) return;
    try {
      const u = new URL(track.baseUrl, window.location.origin);
      u.searchParams.set("fmt", "json3");
      const res = await origFetch.call(window, u.toString(), { credentials: "include" });
      if (!res.ok) {
        emitTimedTextError(vid, res.status);
        return;
      }
      const text = await res.text();
      const parsed = parseTimedTextPayload(text);
      if (parsed) {
        emitTimedText(vid, track.languageCode || "", parsed);
      }
    } catch {}
  }

  function langBase(code) {
    return String(code || "").toLowerCase().replace(/_/g, "-").split("-")[0];
  }

  function triggerPlayerCaptions(track, forceRefetch = false) {
    const player = getYtPlayer();
    const vid = getYtVideoId();

    desiredTrack = track
      ? {
          videoId: vid,
          languageCode: track.languageCode || "",
          vssId: track.vssId || "",
          baseUrl: track.baseUrl || "",
          setAt: Date.now()
        }
      : null;

    if (!forceRefetch && timedTextBlockedForVideo === vid) {
      emitTimedTextError(vid, 429);
      return;
    }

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
        applyTrackToPlayer(player, track);
      } catch (e) {}

      setTimeout(() => {
        if (vid !== getYtVideoId()) return;
        if (!forceRefetch && timedTextBlockedForVideo === vid) return;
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
            if (vid !== getYtVideoId()) return;
            applyTrackToPlayer(player, track);
          }, 260);
        } else if (pressed === "true") {
          ccBtn.click();
          setTimeout(() => {
            if (vid !== getYtVideoId()) return;
            if (ccBtn.getAttribute("aria-pressed") === "false") ccBtn.click();
            setTimeout(() => {
              if (vid !== getYtVideoId()) return;
              applyTrackToPlayer(player, track);
            }, 180);
          }, 180);
        }
      }, 180);
    }

    // Fallback: direct baseUrl json3 fetch if player didn't emit /api/timedtext (skipped if already 429'd!)
    setTimeout(() => {
      if (vid !== getYtVideoId()) return;
      if (timedTextBlockedForVideo === vid) return;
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
      desiredTrack = null;
      timedTextBlockedForVideo = null;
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
      desiredTrack = null;
      timedTextBlockedForVideo = null;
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
        timedTextBlockedForVideo = null;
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
