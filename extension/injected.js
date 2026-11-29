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
  let panelInflightVideoId = null;
  let panelInflightPromise = null;
  let panelCompletedForVideo = null;
  let panelFailedForVideo = null;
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
    if (cachedTimedText && cachedTimedText.videoId === targetVid) return;
    window.postMessage({ type: "LT_TIMEDTEXT_ERROR", videoId: targetVid, status }, "*");
  }

  function handleTimedTextFailure(vid, status) {
    const targetVid = vid || getYtVideoId();
    if (!targetVid) return;
    if (status === 429) timedTextBlockedForVideo = targetVid;
    if (cachedTimedText && cachedTimedText.videoId === targetVid) return;
    if (panelCompletedForVideo === targetVid) return;
    // Only invoke get_panel fallback when content.js actually activated captions (never wake up auto-skipped native videos!)
    if (!desiredTrack || desiredTrack.videoId !== targetVid) return;
    fetchTranscriptViaGetPanel(targetVid).then((ok) => {
      if (!ok && (!cachedTimedText || cachedTimedText.videoId !== targetVid)) {
        emitTimedTextError(targetVid, status);
      }
    });
  }

  function encodeTranscriptPanelParams(videoId) {
    const idBytes = new TextEncoder().encode(String(videoId || ""));
    const inner = new Uint8Array(2 + idBytes.length + 2);
    inner[0] = 0x0a;
    inner[1] = idBytes.length;
    inner.set(idBytes, 2);
    inner[2 + idBytes.length] = 0x18;
    inner[3 + idBytes.length] = 0x01;
    const outer = new Uint8Array(3 + inner.length);
    outer[0] = 0xaa;
    outer[1] = 0x09;
    outer[2] = inner.length;
    outer.set(inner, 3);
    let bin = "";
    for (let i = 0; i < outer.length; i++) bin += String.fromCharCode(outer[i]);
    return btoa(bin);
  }

  function findDomTranscriptPanelParams(videoId) {
    try {
      const el = document.querySelector("ytd-video-description-transcript-section-renderer");
      const raw = el?.data ? JSON.stringify(el.data) : "";
      const m = raw.match(/"PAmodern_transcript_view"\},"globalConfiguration":\{"params":"([^"]+)"\}/);
      if (m?.[1]) {
        const decoded = atob(m[1]);
        if (decoded.includes(videoId)) return m[1];
      }
    } catch {}
    return "";
  }

  function parseTimestampLabelToMs(ts) {
    const parts = String(ts || "").trim().split(":").map((n) => parseInt(n, 10));
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
    if (parts.length === 1) return parts[0] * 1000;
    return 0;
  }

  function splitSingleChunk(str, maxLen) {
    const s = str.trim();
    if (s.length <= maxLen) return s ? [s] : [];
    const hasSpaces = /\s/.test(s);
    const numParts = Math.ceil(s.length / maxLen);
    const targetLen = Math.ceil(s.length / numParts);
    const out = [];
    let rest = s;
    while (rest.length > maxLen) {
      let cut = -1;
      const winStart = Math.max(12, Math.floor(targetLen * 0.6));
      const winEnd = Math.min(rest.length - 6, Math.ceil(targetLen * 1.25));
      // Prefer clause punctuation within window
      for (let i = winEnd; i >= winStart; i--) {
        if (/[,;:—–、，；：]/.test(rest[i])) { cut = i + 1; break; }
      }
      // Else split at nearest space around targetLen
      if (cut === -1 && hasSpaces) {
        const leftSp = rest.lastIndexOf(" ", Math.min(rest.length - 1, maxLen));
        if (leftSp >= winStart) cut = leftSp + 1;
        else {
          const rightSp = rest.indexOf(" ", targetLen);
          if (rightSp !== -1 && rightSp < rest.length - 4) cut = rightSp + 1;
        }
      }
      if (cut === -1) cut = Math.min(targetLen, rest.length);
      const head = rest.slice(0, cut).trim();
      if (head) out.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }

  function splitTranscriptBlock(rawText, startMs, endMs) {
    const text = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!text) return [];
    const durMs = Math.max(500, endMs - startMs);
    const isCjkLike = !/\s/.test(text) && /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(text);
    const maxLen = isCjkLike ? 34 : 74;

    if (text.length <= maxLen && durMs <= 5500) {
      return [{ tStartMs: startMs, dDurationMs: durMs, segs: [{ utf8: text }] }];
    }

    // Split on sentence boundaries first, then balance long sentences
    const rawSentences = text.split(/(?<=[.!?。！？])\s+|(?<=[。！？])/).map((x) => x.trim()).filter(Boolean);
    const sentences = rawSentences.length > 0 ? rawSentences : [text];
    const chunks = [];
    for (const sent of sentences) {
      if (sent.length <= maxLen) {
        // Merge tiny consecutive fragments if combined fits comfortably
        if (chunks.length > 0 && chunks[chunks.length - 1].length + 1 + sent.length <= Math.floor(maxLen * 0.85)) {
          chunks[chunks.length - 1] += (isCjkLike ? "" : " ") + sent;
        } else {
          chunks.push(sent);
        }
      } else {
        chunks.push(...splitSingleChunk(sent, maxLen));
      }
    }

    const totalWeight = chunks.reduce((acc, c) => acc + Math.max(4, c.length), 0) || 1;
    let curMs = startMs;
    const events = [];
    for (let i = 0; i < chunks.length; i++) {
      const w = Math.max(4, chunks[i].length);
      const sliceDur = i === chunks.length - 1
        ? Math.max(350, endMs - curMs)
        : Math.max(350, Math.round((w / totalWeight) * durMs));
      const nextMs = i === chunks.length - 1 ? Math.max(curMs + 350, endMs) : Math.min(endMs - 200, curMs + sliceDur);
      events.push({
        tStartMs: Math.round(curMs),
        dDurationMs: Math.max(350, Math.round(nextMs - curMs)),
        segs: [{ utf8: chunks[i] }]
      });
      curMs = nextMs;
    }
    return events;
  }

  function parseTranscriptPanelResponse(json) {
    if (!json || typeof json !== "object") return null;

    // 1. Collect all millisecond sync ranges across ALL chapters/sections (keyed by startMs, never colliding on per-section index!)
    const syncEntries = [];
    try {
      const muts = json.frameworkUpdates?.entityBatchUpdate?.mutations || [];
      for (const m of muts) {
        const sections = m?.payload?.timedMarkersListSyncEntity?.timedListData?.sections || [];
        for (const sec of sections) {
          for (const item of sec?.timedSyncDataList || []) {
            const startMs = parseInt(item?.videoTimeMs || "0", 10);
            const endMs = item?.endTimeMs ? parseInt(item.endTimeMs, 10) : 0;
            if (!Number.isNaN(startMs) && endMs > startMs) {
              syncEntries.push({ startMs, endMs });
            }
          }
        }
      }
    } catch {}

    function findSyncEndMs(targetStartMs) {
      let best = 0;
      let bestDiff = 1501;
      for (let i = 0; i < syncEntries.length; i++) {
        const diff = Math.abs(syncEntries[i].startMs - targetStartMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = syncEntries[i].endMs;
          if (diff === 0) break;
        }
      }
      return best;
    }

    // 2. Collect raw segments (supports modern macroMarkersPanelItemViewModel + classic transcriptSegmentRenderer)
    const rawSegs = [];
    function walk(node) {
      if (!node || typeof node !== "object") return;
      if (node.macroMarkersPanelItemViewModel) {
        const mm = node.macroMarkersPanelItemViewModel;
        const tl = mm?.item?.timelineItemViewModel;
        const contentItems = Array.isArray(tl?.contentItems) ? tl.contentItems : [];
        let txt = "";
        let tsLabel = tl?.timestamp || "";
        for (const ci of contentItems) {
          const vm = ci?.transcriptSegmentViewModel;
          if (!vm) continue;
          const piece = vm.simpleText || (Array.isArray(vm.snippet?.runs) ? vm.snippet.runs.map((r) => r.text || "").join("") : "");
          if (piece) txt += (txt ? " " : "") + piece;
          if (!tsLabel && vm.timestamp) tsLabel = vm.timestamp;
        }
        if (txt.trim()) {
          const tapSec = mm?.onTap?.innertubeCommand?.watchEndpoint?.startTimeSeconds;
          const startMs = typeof tapSec === "number" ? Math.round(tapSec * 1000) : parseTimestampLabelToMs(tsLabel);
          const syncEnd = findSyncEndMs(startMs);
          const endMs = syncEnd > startMs ? syncEnd : 0;
          rawSegs.push({ startMs, endMs, text: txt.trim() });
        }
        return;
      }
      if (node.transcriptSegmentRenderer) {
        const sr = node.transcriptSegmentRenderer;
        const txt = Array.isArray(sr.snippet?.runs) ? sr.snippet.runs.map((r) => r.text || "").join("") : (sr.snippet?.simpleText || "");
        if (txt.trim()) {
          const startMs = parseInt(sr.startMs || "0", 10) || 0;
          const endMs = parseInt(sr.endMs || "0", 10) || 0;
          rawSegs.push({ startMs, endMs: endMs > startMs ? endMs : 0, text: txt.trim() });
        }
        return;
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i]);
      } else {
        for (const k of Object.keys(node)) {
          if (k === "frameworkUpdates" || k === "responseContext") continue;
          walk(node[k]);
        }
      }
    }
    walk(json.content || json);

    if (rawSegs.length === 0) return null;
    rawSegs.sort((a, b) => a.startMs - b.startMs);

    const events = [];
    for (let i = 0; i < rawSegs.length; i++) {
      const cur = rawSegs[i];
      const next = rawSegs[i + 1];
      let endMs = cur.endMs;
      if (!endMs || endMs <= cur.startMs) {
        endMs = next && next.startMs > cur.startMs ? Math.min(next.startMs, cur.startMs + 14000) : cur.startMs + 5000;
      } else if (next && endMs > next.startMs && next.startMs > cur.startMs + 350) {
        endMs = next.startMs;
      }
      events.push(...splitTranscriptBlock(cur.text, cur.startMs, endMs));
    }
    return events.length > 0 ? { events } : null;
  }

  async function fetchTranscriptViaGetPanel(videoId) {
    const vid = videoId || getYtVideoId();
    if (!IS_YT || !vid) return false;
    if (cachedTimedText && cachedTimedText.videoId === vid) return true;
    if (panelCompletedForVideo === vid) return true;
    if (panelFailedForVideo === vid) return false;
    if (panelInflightVideoId === vid && panelInflightPromise) return await panelInflightPromise;

    panelInflightVideoId = vid;
    panelInflightPromise = (async () => {
      try {
        const ytcfgObj = window.ytcfg;
        const baseCtx = typeof ytcfgObj?.get === "function" ? ytcfgObj.get("INNERTUBE_CONTEXT") : null;
        const context = baseCtx
          ? { ...baseCtx, client: { ...(baseCtx.client || {}) } }
          : {
              client: {
                clientName: "WEB",
                clientVersion: (typeof ytcfgObj?.get === "function" && ytcfgObj.get("INNERTUBE_CLIENT_VERSION")) || "2.20261125.00.00",
                hl: document.documentElement.lang || "en"
              }
            };
        const params = findDomTranscriptPanelParams(vid) || encodeTranscriptPanelParams(vid);
        const headers = { "Content-Type": "application/json" };
        if (context?.client?.visitorData) headers["X-Goog-Visitor-Id"] = context.client.visitorData;

        const res = await origFetch.call(window, "/youtubei/v1/get_panel?prettyPrint=false", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            context,
            panelId: "PAmodern_transcript_view",
            params
          })
        });
        if (!res.ok) {
          panelFailedForVideo = vid;
          return false;
        }
        const json = await res.json();
        const parsed = parseTranscriptPanelResponse(json);
        if (!parsed || !parsed.events?.length) {
          panelFailedForVideo = vid;
          return false;
        }
        if (vid !== getYtVideoId()) return false;
        panelCompletedForVideo = vid;
        emitTimedText(vid, "", parsed);
        return true;
      } catch {
        panelFailedForVideo = vid;
        return false;
      } finally {
        if (panelInflightVideoId === vid) {
          panelInflightVideoId = null;
          panelInflightPromise = null;
        }
      }
    })();

    return await panelInflightPromise;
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
            handleTimedTextFailure(extractVidFromUrl(this._ltUrl), this.status);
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
          handleTimedTextFailure(extractVidFromUrl(url), response.status);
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
        handleTimedTextFailure(vid, res.status);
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
        handleTimedTextFailure(vid, res.status);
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
      handleTimedTextFailure(vid, 429);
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

    // Fallback: direct baseUrl json3 fetch (or get_panel transcript if timedtext 429'd / didn't arrive)
    setTimeout(async () => {
      if (vid !== getYtVideoId()) return;
      const gotIt =
        cachedTimedText &&
        cachedTimedText.videoId === vid &&
        (!track?.languageCode || !cachedTimedText.lang || langBase(cachedTimedText.lang) === langBase(track.languageCode));
      if (gotIt) return;
      if (timedTextBlockedForVideo === vid) {
        await fetchTranscriptViaGetPanel(vid);
        return;
      }
      await fetchTrackJsonFallback(track, vid);
      if (vid === getYtVideoId() && (!cachedTimedText || cachedTimedText.videoId !== vid)) {
        await fetchTranscriptViaGetPanel(vid);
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
      panelCompletedForVideo = null;
      panelFailedForVideo = null;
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
      panelCompletedForVideo = null;
      panelFailedForVideo = null;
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
        panelCompletedForVideo = null;
        panelFailedForVideo = null;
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
