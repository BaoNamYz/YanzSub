if (typeof globalThis.DTLang === "undefined" && typeof importScripts === "function") {
  importScripts("lang-db.js");
}

const api = typeof browser !== "undefined" ? browser : chrome;
const DTLang = globalThis.DTLang;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================================================
// 1. PERSISTENT INDEXEDDB + L1 MEMORY TRANSLATION CACHE
// ============================================================
const IDB_NAME = "DuazTubeProCacheDB";
const IDB_STORE = "translations";
const IDB_MAX_ENTRIES = 30000;
const MEM_CACHE_MAX = 3000;

const memCache = new Map();
let idbPromise = null;

function openCacheDB() {
  if (idbPromise) return idbPromise;
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: "k" });
          store.createIndex("ts", "ts", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

function memCacheSet(key, val) {
  if (memCache.size >= MEM_CACHE_MAX) {
    memCache.delete(memCache.keys().next().value);
  }
  memCache.set(key, val);
}

async function cacheGetMany(keys) {
  const result = new Map();
  const miss = [];
  for (const k of keys) {
    if (memCache.has(k)) result.set(k, memCache.get(k));
    else miss.push(k);
  }
  if (miss.length === 0) return result;

  const db = await openCacheDB();
  if (!db) return result;

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      let pending = miss.length;
      for (const k of miss) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (req.result && typeof req.result.v === "string") {
            result.set(k, req.result.v);
            memCacheSet(k, req.result.v);
          }
          if (--pending === 0) resolve();
        };
        req.onerror = () => {
          if (--pending === 0) resolve();
        };
      }
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return result;
}

async function cacheSetMany(entries) {
  if (!entries || entries.length === 0) return;
  const now = Date.now();
  for (const [k, v] of entries) {
    if (v) memCacheSet(k, v);
  }
  const db = await openCacheDB();
  if (!db) return;

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const [k, v] of entries) {
        if (v) store.put({ k, v, ts: now });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  // Periodic lightweight LRU prune
  if (Math.random() < 0.04) pruneCacheDB().catch(() => {});
}

async function pruneCacheDB() {
  const db = await openCacheDB();
  if (!db) return;
  const count = await cacheCount();
  if (count <= IDB_MAX_ENTRIES) return;
  const toDelete = count - Math.floor(IDB_MAX_ENTRIES * 0.85);
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const idx = tx.objectStore(IDB_STORE).index("ts");
      let deleted = 0;
      const req = idx.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor && deleted < toDelete) {
          cursor.delete();
          deleted++;
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function cacheCount() {
  const db = await openCacheDB();
  if (!db) return memCache.size;
  return await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(memCache.size);
    } catch {
      resolve(memCache.size);
    }
  });
}

async function cacheClear() {
  memCache.clear();
  const db = await openCacheDB();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================
// 2. GEO-IP DETECTION & GLOBAL LANGUAGE DETECTION ENGINE
// ============================================================
const GEO_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
let geoInflight = null;

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function storageGetLocal(keys) {
  if (typeof browser !== "undefined" && browser.storage?.local?.get) {
    return browser.storage.local.get(keys);
  }
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSetLocal(obj) {
  if (typeof browser !== "undefined" && browser.storage?.local?.set) {
    return browser.storage.local.set(obj);
  }
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

async function fetchGeoIpCountry() {
  const probes = [
    async () => {
      const res = await fetchWithTimeout("https://get.geojs.io/v1/ip/country.json", { headers: { Accept: "application/json" } }, 3500);
      if (!res.ok) throw new Error(`geojs HTTP ${res.status}`);
      const d = await res.json();
      const cc = String(d?.country || "").trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(cc)) throw new Error("geojs invalid");
      return { countryCode: cc, countryName: String(d?.name || cc), source: "geojs.io" };
    },
    async () => {
      const res = await fetchWithTimeout("https://api.country.is/", { headers: { Accept: "application/json" } }, 3500);
      if (!res.ok) throw new Error(`country.is HTTP ${res.status}`);
      const d = await res.json();
      const cc = String(d?.country || "").trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(cc)) throw new Error("country.is invalid");
      return { countryCode: cc, countryName: cc, source: "country.is" };
    },
    async () => {
      const res = await fetchWithTimeout("https://ipwho.is/?fields=success,country_code,country", { headers: { Accept: "application/json" } }, 3800);
      if (!res.ok) throw new Error(`ipwho HTTP ${res.status}`);
      const d = await res.json();
      const cc = String(d?.country_code || "").trim().toUpperCase();
      if (!d?.success || !/^[A-Z]{2}$/.test(cc)) throw new Error("ipwho invalid");
      return { countryCode: cc, countryName: String(d?.country || cc), source: "ipwho.is" };
    }
  ];

  // Race fastest healthy Geo-IP provider
  try {
    return await Promise.any(probes.map((fn) => fn()));
  } catch {
    return null;
  }
}

async function getUserGeoProfile(forceRefresh = false) {
  const browserLang = (api.i18n?.getUILanguage?.() || navigator.language || "en").trim();

  if (!forceRefresh) {
    try {
      const stored = await storageGetLocal("dtGeoProfile");
      const cached = stored?.dtGeoProfile;
      if (cached && cached.countryCode && Date.now() - (cached.fetchedAt || 0) < GEO_CACHE_TTL_MS) {
        return { ...cached, browserLang };
      }
    } catch {}
  }

  if (geoInflight && !forceRefresh) return await geoInflight;

  geoInflight = (async () => {
    const geo = await fetchGeoIpCountry();
    const profile = {
      countryCode: geo?.countryCode || "",
      countryName: geo?.countryName || "",
      source: geo?.source || "browser-fallback",
      browserLang,
      fetchedAt: Date.now()
    };
    if (profile.countryCode) {
      try { await storageSetLocal({ dtGeoProfile: profile }); } catch {}
    }
    return profile;
  })();

  try {
    return await geoInflight;
  } finally {
    geoInflight = null;
  }
}

async function detectTextLanguage(text) {
  const sample = String(text || "").trim().slice(0, 1400);
  if (sample.length < 3) return { lang: "", confidence: 0, source: "empty" };

  const heur = DTLang.detectLanguageHeuristic(sample);
  if (heur.lang && heur.confidence >= 0.9) {
    return { lang: heur.lang, confidence: heur.confidence, source: "heuristic" };
  }

  let cldLang = "";
  let cldConf = 0;
  try {
    if (api.i18n?.detectLanguage) {
      const cld = await new Promise((resolve) => {
        try {
          const maybePromise = api.i18n.detectLanguage(sample, (res) => resolve(res));
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then(resolve).catch(() => resolve(null));
          }
        } catch {
          resolve(null);
        }
      });
      const top = cld?.languages?.[0];
      if (top?.language) {
        cldLang = DTLang.normalizeLangCode(top.language);
        cldConf = (Number(top.percentage) || 0) / 100;
        if (cld.isReliable) cldConf = Math.max(cldConf, 0.85);
      }
    }
  } catch {}

  // Cross-check heuristic Vietnamese vs CLD (CLD sometimes misses short Vietnamese without full sentences)
  if (heur.lang === "vi" && heur.confidence >= 0.78 && (!cldLang || cldLang === "vi" || cldConf < 0.85)) {
    return { lang: "vi", confidence: Math.max(heur.confidence, cldConf), source: "heuristic+cld" };
  }
  if (cldLang && cldLang !== "auto" && cldConf >= 0.55) {
    return { lang: cldLang, confidence: cldConf, source: "cld3" };
  }
  if (heur.lang) {
    return { lang: heur.lang, confidence: heur.confidence, source: "heuristic" };
  }
  return { lang: "", confidence: 0, source: "unknown" };
}

// ============================================================
// 3. TRANSLATION PROVIDERS (GOOGLE / BING / MYMEMORY / AI)
// ============================================================
let bingAuthCache = { ig: "", iid: "", key: "", token: "", origin: "https://www.bing.com", expiresAt: 0 };

async function getBingAuth() {
  if (bingAuthCache.token && Date.now() < bingAuthCache.expiresAt) return bingAuthCache;
  const res = await fetchWithTimeout("https://www.bing.com/translator", { credentials: "include" }, 6000);
  if (!res.ok) throw new Error(`Bing Translator HTTP ${res.status}`);
  const origin = new URL(res.url).origin;
  const html = await res.text();
  const igMatch = html.match(/IG\s*:\s*["']([A-Za-z0-9]+)["']/);
  const iidMatch = html.match(/data-iid=["']([^"']+)["']/);
  const paramsMatch = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+)\s*,\s*["']([^"']+)["']\s*,\s*(\d+)\]/);
  if (!igMatch || !paramsMatch) throw new Error("Không lấy được phiên dịch Bing");
  bingAuthCache = {
    ig: igMatch[1],
    iid: iidMatch ? iidMatch[1] : "translator.5028",
    key: paramsMatch[1],
    token: paramsMatch[2],
    origin,
    expiresAt: Date.now() + 8 * 60 * 1000
  };
  return bingAuthCache;
}

async function translateGoogleSingle(text, sl = "auto", tl = "vi", withDict = false) {
  const dt = withDict ? "&dt=t&dt=bd&dt=rm" : "&dt=t";
  const normSl = DTLang.normalizeLangCode(sl) || "auto";
  const normTl = DTLang.normalizeLangCode(tl) || "vi";
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(normSl)}&tl=${encodeURIComponent(normTl)}${dt}&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, {}, 7000);
  if (!res.ok) throw new Error(`Google HTTP ${res.status}`);
  return await res.json();
}

async function translateGooglePost(texts, sl, tl) {
  const params = new URLSearchParams();
  texts.forEach((t) => params.append("q", t.replace(/\n+/g, " ").trim()));
  const normSl = DTLang.normalizeLangCode(sl) || "auto";
  const normTl = DTLang.normalizeLangCode(tl) || "vi";
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(normSl)}&tl=${encodeURIComponent(normTl)}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  }, 8000);
  if (!res.ok) throw new Error(`Google POST HTTP ${res.status}`);
  const data = await res.json();
  if (Array.isArray(data) && data.length === texts.length) {
    return data.map((item) => {
      if (Array.isArray(item)) {
        const detectedLang = item[1] ? DTLang.normalizeLangCode(String(item[1])) : "";
        if (normSl === "auto" && detectedLang && DTLang.languagesMatch(detectedLang, normTl, { strictChinese: true })) {
          return "";
        }
        return String(item[0] || "").trim();
      }
      return String(item || "").trim();
    });
  }
  throw new Error("Google POST mismatch");
}

function splitMarkerResult(translatedFull, expectedLen) {
  const parts = [];
  let cursor = 0;
  for (let i = 1; i < expectedLen; i++) {
    const regex = new RegExp(`\\[\\[\\s*${i}\\s*\\]\\]`);
    const match = regex.exec(translatedFull.slice(cursor));
    if (!match) return null;
    parts.push(translatedFull.slice(cursor, cursor + match.index).trim());
    cursor += match.index + match[0].length;
  }
  parts.push(translatedFull.slice(cursor).trim());
  return parts.length === expectedLen ? parts : null;
}

async function translateGoogleBatch(texts, sl, tl) {
  // Always try clients5.google.com POST first (works cleanly for 1 OR N items and avoids gtx 429 limits!)
  try {
    return await translateGooglePost(texts, sl, tl);
  } catch {}

  if (texts.length === 1) {
    try {
      const d = await translateGoogleSingle(texts[0], sl, tl, false);
      return [d[0]?.map((item) => item?.[0] || "").join("").trim() || ""];
    } catch (err) {
      if (String(err.message).includes("429")) {
        return await translateBingBatch(texts, sl, tl);
      }
      throw err;
    }
  }

  try {
    const joined = texts.map((t, idx) => (idx === 0 ? t : `\n[[${idx}]]\n${t}`).replace(/\r/g, "")).join("");
    const data = await translateGoogleSingle(joined, sl, tl, false);
    const translatedFull = data[0]?.map((item) => item?.[0] || "").join("") || "";
    const parts = splitMarkerResult(translatedFull, texts.length);
    if (parts && parts.every((p, i) => p || !texts[i].trim())) return parts;

    const fbJoined = texts.map((t) => t.replace(/\n+/g, " ")).join("\n");
    const fbData = await translateGoogleSingle(fbJoined, sl, tl, false);
    const fbFull = fbData[0]?.map((item) => item?.[0] || "").join("") || "";
    const lines = fbFull.split("\n").map((s) => s.trim());
    if (lines.length === texts.length && lines.every((p, i) => p || !texts[i].trim())) return lines;

    const singleResults = [];
    for (const t of texts) {
      const d = await translateGoogleSingle(t, sl, tl, false);
      singleResults.push(d[0]?.map((item) => item?.[0] || "").join("").trim() || "");
      await sleep(100);
    }
    return singleResults;
  } catch (err) {
    if (String(err.message).includes("429")) {
      return await translateBingBatch(texts, sl, tl);
    }
    throw err;
  }
}

async function translateBingSingle(text, sl, tl, auth) {
  const fromLang = DTLang.getBingLangCode(sl);
  const toLang = DTLang.getBingLangCode(tl || "vi");
  const body = new URLSearchParams({
    fromLang,
    text: text.replace(/\n+/g, " ").trim(),
    to: toLang,
    token: auth.token,
    key: auth.key,
    tryFetchingGenderDebiasedTranslations: "true"
  });
  const url = `${auth.origin}/ttranslatev3?isVertical=1&&IG=${encodeURIComponent(auth.ig)}&IID=${encodeURIComponent(auth.iid)}.1`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  }, 7000);
  if (!res.ok) { bingAuthCache.token = ""; throw new Error(`Bing HTTP ${res.status}`); }
  const data = await res.json();
  if (!Array.isArray(data) || (data.statusCode && data.statusCode !== 200)) {
    bingAuthCache.token = "";
    throw new Error(`Bing status ${data.statusCode || "?"}`);
  }
  return (data[0]?.translations?.[0]?.text || "").trim();
}

async function translateBingChunk(texts, sl, tl, auth) {
  if (texts.length === 1) return [await translateBingSingle(texts[0], sl, tl, auth)];

  const fromLang = DTLang.getBingLangCode(sl);
  const toLang = DTLang.getBingLangCode(tl || "vi");
  const joined = texts.map((t, idx) => (idx === 0 ? t : `\n[[${idx}]]\n${t}`).replace(/\r/g, "")).join("");
  const body = new URLSearchParams({
    fromLang,
    text: joined,
    to: toLang,
    token: auth.token,
    key: auth.key,
    tryFetchingGenderDebiasedTranslations: "true"
  });
  const url = `${auth.origin}/ttranslatev3?isVertical=1&&IG=${encodeURIComponent(auth.ig)}&IID=${encodeURIComponent(auth.iid)}.1`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  }, 8000);
  if (!res.ok) { bingAuthCache.token = ""; throw new Error(`Bing HTTP ${res.status}`); }
  const data = await res.json();
  if (!Array.isArray(data) || (data.statusCode && data.statusCode !== 200)) {
    bingAuthCache.token = "";
    throw new Error(`Bing status ${data.statusCode || "?"}`);
  }

  const translatedFull = data[0]?.translations?.[0]?.text || "";
  const parts = splitMarkerResult(translatedFull, texts.length);
  if (parts && parts.every((p, i) => p || !texts[i].trim())) return parts;

  const bodyLines = new URLSearchParams({
    fromLang,
    text: texts.map((t) => t.replace(/\n+/g, " ")).join("\n"),
    to: toLang,
    token: auth.token,
    key: auth.key
  });
  const res2 = await fetchWithTimeout(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: bodyLines.toString()
  }, 8000);
  const data2 = await res2.json();
  const lines = (Array.isArray(data2) ? data2[0]?.translations?.[0]?.text : "")?.split("\n").map((s) => s.trim()) || [];
  if (lines.length === texts.length && lines.every((p, i) => p || !texts[i].trim())) return lines;

  const singleResults = [];
  for (const t of texts) {
    singleResults.push(await translateBingSingle(t, sl, tl, auth));
    await sleep(75);
  }
  return singleResults;
}

async function translateBingBatch(texts, sl, tl) {
  const auth = await getBingAuth();
  const results = [];
  let chunk = [];
  let charCount = 0;

  for (const t of texts) {
    const len = t.length + 8;
    if (chunk.length > 0 && (charCount + len > 750 || chunk.length >= 12)) {
      results.push(...(await translateBingChunk(chunk, sl, tl, auth)));
      chunk = [];
      charCount = 0;
    }
    chunk.push(t);
    charCount += len;
  }
  if (chunk.length > 0) {
    results.push(...(await translateBingChunk(chunk, sl, tl, auth)));
  }
  return results;
}

async function translateMyMemoryRequest(q, src, target, email, attempt = 0) {
  const emailParam = email ? `&de=${encodeURIComponent(email)}` : "";
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(src)}|${encodeURIComponent(target)}${emailParam}`;
  const res = await fetchWithTimeout(url, {}, 7000);
  if (res.status === 429) {
    if (attempt < 2) {
      await sleep(1500 * (attempt + 1));
      return translateMyMemoryRequest(q, src, target, email, attempt + 1);
    }
    throw new Error("MyMemory rate limit (429)");
  }
  if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
  const data = await res.json();
  if (data.responseStatus && Number(data.responseStatus) !== 200) {
    throw new Error(data.responseDetails || `MyMemory error ${data.responseStatus}`);
  }
  return data.responseData?.translatedText || "";
}

async function translateMyMemoryBatch(texts, sl, tl, email) {
  const src = !sl || sl === "auto" ? "en" : DTLang.normalizeLangCode(sl);
  const target = DTLang.normalizeLangCode(tl) || "vi";
  if (DTLang.languagesMatch(src, target, { strictChinese: true })) return texts;

  const results = [];
  let chunk = [];
  let charCount = 0;

  async function processChunk(items) {
    if (items.length === 1) {
      return [await translateMyMemoryRequest(items[0].slice(0, 450), src, target, email)];
    }
    const joined = items.map((t, idx) => (idx === 0 ? t : `[[${idx}]] ${t}`).replace(/\n+/g, " ")).join(" ");
    const translatedFull = await translateMyMemoryRequest(joined, src, target, email);
    const parts = splitMarkerResult(translatedFull, items.length);
    if (parts) return parts;

    const singleResults = [];
    for (const item of items) {
      singleResults.push(await translateMyMemoryRequest(item.slice(0, 450), src, target, email));
      await sleep(320);
    }
    return singleResults;
  }

  for (const t of texts) {
    const clean = t.replace(/\n+/g, " ").trim();
    const len = clean.length + 8;
    if (chunk.length > 0 && (charCount + len > 400 || chunk.length >= 7)) {
      results.push(...(await processChunk(chunk)));
      await sleep(180);
      chunk = [];
      charCount = 0;
    }
    chunk.push(clean);
    charCount += len;
  }
  if (chunk.length > 0) {
    results.push(...(await processChunk(chunk)));
  }
  return results;
}

// ============================================================
// 4. CONTEXT-AWARE AI TRANSLATION + RETRY + AUTO-FALLBACK
// ============================================================
function buildBatchPrompt(texts, sourceLangCode = "auto", targetLangCode = "vi", customPrompt = "", contextPrev = [], videoTitle = "") {
  const targetInfo = DTLang.getLangInfo(targetLangCode);
  const sourceInfo = DTLang.getLangInfo(sourceLangCode);
  const targetLangName = `${targetInfo.name} (${targetInfo.nativeName})`;
  const sourceHint = sourceInfo.code !== "auto" ? `Source language: ${sourceInfo.name}. ` : "";
  const titleHint = videoTitle ? `Video topic/title: "${String(videoTitle).slice(0, 140)}". ` : "";
  const contextBlock = Array.isArray(contextPrev) && contextPrev.length > 0
    ? `\nPreceding lines (CONTEXT ONLY — DO NOT translate or include in output):\n${JSON.stringify(contextPrev.slice(-3))}\n`
    : "";

  const instruction = customPrompt?.trim()
    ? customPrompt.replace(/\{\{targetLang\}\}/gi, targetLangName)
    : `You are an expert subtitle and lyrics translator. ${sourceHint}${titleHint}Translate every line in the input array into natural, idiomatic, accurately spelled ${targetLangName}. Keep translations concise and easy to read. Fix obvious ASR spelling/homophone errors from context, remove any stray symbols like ">>" or "///", and if a line is ALREADY written in ${targetLangName}, return an empty string "" for that line instead of repeating or re-translating it.`;

  return `${instruction}${contextBlock}
STRICT OUTPUT FORMAT: Return ONLY a valid JSON array of EXACTLY ${texts.length} translated strings matching the input order 1-to-1. No markdown fences, no commentary, no extra items.

Input lines (${texts.length}):
${JSON.stringify(texts)}`;
}

function extractJsonArray(rawText, expectedLength) {
  let cleaned = String(rawText || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed = null;

  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start !== -1 && end > start) {
      parsed = JSON.parse(cleaned.slice(start, end + 1));
    }
  }

  if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.translations)) {
    parsed = parsed.translations;
  }
  if (!Array.isArray(parsed)) throw new Error("AI did not return a JSON array");
  if (parsed.length !== expectedLength) {
    throw new Error(`AI array length mismatch (got ${parsed.length}, expected ${expectedLength})`);
  }

  return parsed.map((item) => {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object") {
      return String(item.translation || item.text || item.value || "").trim();
    }
    return String(item ?? "").trim();
  });
}

async function callGemini(prompt, settings, expectJson = false) {
  const key = settings.geminiKey?.trim();
  if (!key) throw new Error("Chưa nhập Gemini API Key");
  const model = settings.geminiModel?.trim() || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2 } };
  if (expectJson) body.generationConfig.responseMimeType = "application/json";
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }, 25000);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `Gemini HTTP ${res.status}`);
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

async function callOpenAICompatible(prompt, endpoint, apiKey, model) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  const res = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: "You are a precise, natural subtitle translator. Output valid JSON only when asked." },
        { role: "user", content: prompt }
      ]
    })
  }, 25000);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `AI HTTP ${res.status}`);
  return data.choices?.[0]?.message?.content || "";
}

async function callOllama(prompt, settings) {
  const baseUrl = (settings.ollamaUrl?.trim() || "http://localhost:11434").replace(/\/+$/, "");
  const model = settings.ollamaModel?.trim() || "qwen2.5:7b";
  const res = await fetchWithTimeout(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, options: { temperature: 0.2 }, messages: [{ role: "user", content: prompt }] })
  }, 45000);
  if (!res.ok) {
    if (res.status === 403) throw new Error("Ollama chặn CORS (chạy với OLLAMA_ORIGINS=*)");
    throw new Error(`Ollama HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.message?.content || "";
}

async function runAIText(prompt, settings, expectJson = false) {
  const p = settings.provider;
  if (p === "gemini") return await callGemini(prompt, settings, expectJson);
  if (p === "groq") {
    const key = settings.groqKey?.trim();
    if (!key) throw new Error("Chưa nhập Groq API Key");
    return await callOpenAICompatible(prompt, "https://api.groq.com/openai/v1/chat/completions", key, settings.groqModel?.trim() || "llama-3.3-70b-versatile");
  }
  if (p === "ollama") return await callOllama(prompt, settings);
  if (p === "custom") {
    const url = settings.customUrl?.trim();
    if (!url) throw new Error("Chưa nhập Custom API URL");
    return await callOpenAICompatible(prompt, url, settings.customKey?.trim(), settings.customModel?.trim() || "gpt-4o-mini");
  }
  throw new Error("Trình dịch AI không hợp lệ");
}

async function translateAIBatchResilient(texts, sl, tl, settings, contextPrev = [], videoTitle = "") {
  const prompt = buildBatchPrompt(texts, sl, tl, settings.customPrompt, contextPrev, videoTitle);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await runAIText(prompt, settings, true);
      return extractJsonArray(raw, texts.length);
    } catch (err) {
      const msg = String(err?.message || "");
      const isTransient = /429|500|502|503|504|timeout|abort|mismatch|JSON/i.test(msg);
      if (attempt === 0 && isTransient) {
        if (/mismatch|JSON/i.test(msg) && texts.length >= 4) {
          // Split batch in half on JSON length mismatch
          const mid = Math.ceil(texts.length / 2);
          const left = await translateAIBatchResilient(texts.slice(0, mid), sl, tl, settings, contextPrev, videoTitle);
          const right = await translateAIBatchResilient(texts.slice(mid), sl, tl, settings, texts.slice(Math.max(0, mid - 2), mid), videoTitle);
          return [...left, ...right];
        }
        await sleep(1100);
        continue;
      }
      throw err;
    }
  }
  throw new Error("AI translation failed");
}

async function runBatchTranslate(texts, sl, tl, settings, { contextPrev = [], videoTitle = "" } = {}) {
  const provider = settings.provider || "google";
  const normSl = DTLang.normalizeLangCode(sl) || "auto";
  const normTl = DTLang.normalizeLangCode(tl) || "vi";

  // Hard guard: never translate when source language already equals target language (e.g. vi -> vi)
  if (normSl !== "auto" && DTLang.languagesMatch(normSl, normTl, { strictChinese: true })) {
    return { translations: new Array(texts.length).fill(""), fallbackUsed: "" };
  }

  const cleanedInputs = texts.map((t) => DTLang.cleanSubtitleText(t));
  const results = new Array(texts.length).fill("");
  const missingTexts = [];
  const missingIndices = [];

  const cacheKeys = cleanedInputs.map((t) => `${provider}|${normSl}|${normTl}|${t}`);
  const cachedMap = await cacheGetMany(cacheKeys);

  for (let idx = 0; idx < cleanedInputs.length; idx++) {
    const cleanText = cleanedInputs[idx];
    if (!cleanText) {
      results[idx] = "";
      continue;
    }

    // Per-line same-language guard: skip lines already written in targetLang (e.g. Vietnamese line when tl=vi)
    const heur = DTLang.detectLanguageHeuristic(cleanText);
    if (heur.lang && heur.confidence >= 0.78 && DTLang.languagesMatch(heur.lang, normTl, { strictChinese: true })) {
      results[idx] = "";
      continue;
    }
    if (normSl === "auto" && cleanText.length >= 20 && !heur.lang) {
      const det = await detectTextLanguage(cleanText);
      if (det.lang && det.confidence >= 0.85 && DTLang.languagesMatch(det.lang, normTl, { strictChinese: true })) {
        results[idx] = "";
        continue;
      }
    }

    const k = cacheKeys[idx];
    if (cachedMap.has(k)) {
      const cachedVal = DTLang.cleanSubtitleText(cachedMap.get(k));
      results[idx] = DTLang.isSameText(cleanText, cachedVal) ? "" : cachedVal;
    } else {
      missingTexts.push(cleanText);
      missingIndices.push(idx);
    }
  }

  if (missingTexts.length === 0) return { translations: results, fallbackUsed: "" };

  let translated = [];
  let fallbackUsed = "";
  const isAI = ["gemini", "groq", "ollama", "custom"].includes(provider);

  try {
    if (provider === "microsoft") {
      translated = await translateBingBatch(missingTexts, normSl, normTl);
    } else if (provider === "mymemory") {
      translated = await translateMyMemoryBatch(missingTexts, normSl, normTl, settings.mymemoryEmail?.trim());
    } else if (isAI) {
      translated = await translateAIBatchResilient(missingTexts, normSl, normTl, settings, contextPrev, videoTitle);
    } else {
      translated = await translateGoogleBatch(missingTexts, normSl, normTl);
    }
  } catch (err) {
    // Graceful automatic fallback to Google/Bing so subtitles never freeze mid-video
    const allowFallback = settings.autoFallback !== false && !/Chưa nhập .* API Key/i.test(String(err?.message || ""));
    if (!allowFallback) throw err;

    try {
      if (provider === "google") {
        translated = await translateBingBatch(missingTexts, normSl, normTl);
        fallbackUsed = "Bing";
      } else {
        translated = await translateGoogleBatch(missingTexts, normSl, normTl);
        fallbackUsed = "Google";
      }
    } catch {
      throw err;
    }
  }

  const toStore = [];
  const cacheProvider = fallbackUsed ? fallbackUsed.toLowerCase() : provider;
  missingIndices.forEach((origIdx, k) => {
    const cleanedOut = DTLang.cleanSubtitleText(translated[k] || "");
    const origClean = cleanedInputs[origIdx];
    const finalTr = (!cleanedOut || DTLang.isSameText(origClean, cleanedOut)) ? "" : cleanedOut;
    results[origIdx] = finalTr;
    if (finalTr) {
      toStore.push([`${cacheProvider}|${normSl}|${normTl}|${origClean}`, finalTr]);
    }
  });

  if (toStore.length > 0) cacheSetMany(toStore).catch(() => {});
  return { translations: results, fallbackUsed };
}

// ============================================================
// 5. PARALLEL MULTI-SOURCE LYRICS + SPONSORBLOCK AUTO-INTRO
// ============================================================
function cleanMusicTitle(raw) {
  return (raw || "")
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*-\s*YouTube$/i, "")
    .replace(/_哔哩哔哩_bilibili$/i, "")
    .replace(/[\(\[【]\s*(?:official|music\s*video|lyric\s*video|lyrics?|audio|m\/?v|hd|4k|hq|visualizer|live|ver\.?|version|vietsub|engsub|color\s*coded|full\s*ver|teaser|ost|prod\.?[^\)\]】]*|ft\.?[^\)\]】]*|feat\.?[^\)\]】]*)[^\)\]】]*[\)\]】]/gi, " ")
    .replace(/\s*\|\s*(?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|m\/?v|lyrics?|vietsub).*$/i, "")
    .replace(/\s+(?:ft\.?|feat\.?)\s+.+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanArtistName(raw) {
  return (raw || "")
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\s*VEVO$/i, "")
    .replace(/\s*Official$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normSearchStr(s) {
  return (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function decodeBase64Utf8(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

async function fetchSponsorBlockIntroMs(videoId) {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return 0;
  try {
    const cats = encodeURIComponent(JSON.stringify(["music_offtopic", "intro"]));
    const res = await fetchWithTimeout(
      `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${cats}`,
      { headers: { Accept: "application/json" } },
      2500
    );
    if (!res.ok) return 0;
    const segments = await res.json();
    if (!Array.isArray(segments)) return 0;
    const introSeg = segments.find(
      (s) =>
        s &&
        s.category === "music_offtopic" &&
        Array.isArray(s.segment) &&
        s.segment[0] <= 2.5 &&
        s.segment[1] >= 2.0 &&
        s.segment[1] <= 90
    );
    return introSeg ? Math.round(introSeg.segment[1] * 1000) : 0;
  } catch {
    return 0;
  }
}

async function fetchSimpMusicByVideoId(videoId) {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const res = await fetchWithTimeout(
      `https://api-lyrics.simpmusic.org/v1/${encodeURIComponent(videoId)}`,
      { headers: { Accept: "application/json" } },
      3500
    );
    if (!res.ok) return null;
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : (json?.data ? [json.data] : []);
    const item = list.find((x) => x && (x.richSyncLyrics || x.syncedLyrics));
    if (!item) return null;
    const lrc = (item.richSyncLyrics || item.syncedLyrics || "").trim();
    if (lrc.length < 15) return null;
    return {
      id: "simpmusic",
      priority: 2,
      source: "SimpMusic (VideoID)",
      trackName: item.songTitle || "",
      artistName: item.artistName || "",
      syncedLyrics: lrc,
      isWordSynced: false,
      isVideoSynced: true
    };
  } catch {
    return null;
  }
}

function convertLyricsPlusToLines(data) {
  const rawLines = Array.isArray(data?.lyrics) ? data.lyrics : [];
  if (rawLines.length === 0) return null;
  const cjkCharRe = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const lines = [];

  for (let i = 0; i < rawLines.length; i++) {
    const item = rawLines[i];
    const startMs = Math.max(0, Math.round(Number(item.time) || 0));
    const durMs = Math.max(300, Math.round(Number(item.duration) || 3500));
    const nextStart = rawLines[i + 1] ? Math.round(Number(rawLines[i + 1].time) || 0) : 0;
    const endMs = nextStart > startMs + 250 ? Math.min(startMs + durMs, nextStart - 15) : startMs + durMs;

    let text = String(item.text || "").replace(/[♪♫]+/g, "").replace(/\s+/g, " ").trim();
    let words = null;

    if (Array.isArray(item.syllabus) && item.syllabus.length > 0) {
      const builtWords = [];
      let curBuf = "";
      let curStart = -1;

      const flushBuf = () => {
        const clean = curBuf.trim();
        if (clean) builtWords.push({ text: clean, startMs: curStart >= 0 ? curStart : startMs });
        curBuf = "";
        curStart = -1;
      };

      for (const syl of item.syllabus) {
        const rawSyl = String(syl.text || "");
        if (!rawSyl) continue;
        const sTime = Math.max(startMs, Math.round(Number(syl.time) || startMs));
        const sDur = Math.max(60, Math.round(Number(syl.duration) || 180));

        if (cjkCharRe.test(rawSyl)) {
          flushBuf();
          const chars = Array.from(rawSyl.replace(/\s+/g, ""));
          chars.forEach((ch, idx) => {
            builtWords.push({
              text: ch,
              startMs: sTime + Math.round((idx / Math.max(1, chars.length)) * sDur)
            });
          });
        } else {
          const leadsSpace = /^\s/.test(rawSyl);
          const trailsSpace = /\s$/.test(rawSyl);
          if (leadsSpace) flushBuf();
          const trimmed = rawSyl.trim();
          if (trimmed) {
            if (curStart < 0) curStart = sTime;
            curBuf += trimmed;
          }
          if (trailsSpace) flushBuf();
        }
      }
      flushBuf();

      if (builtWords.length > 0) {
        words = builtWords;
        if (!text) {
          text = builtWords.map((w) => w.text).join(cjkCharRe.test(builtWords[0].text) ? "" : " ");
        }
      }
    }

    if (!text) continue;
    lines.push({ startMs, endMs, text, words });
  }

  return lines.length > 0 ? lines : null;
}

async function fetchLyricsPlusWordSync(track, artist, durationSec) {
  if (!track) return null;
  const mirrors = [
    "https://lyricsplus.prjktla.workers.dev",
    "https://lyricsplus.atomix.one",
    "https://lyricsplus-seven.vercel.app"
  ];
  const params = new URLSearchParams({
    title: track,
    source: "apple,lyricsplus,spotify,musixmatch-word,musixmatch"
  });
  if (artist) params.set("artist", artist);
  if (durationSec > 0) params.set("duration", String(Math.round(durationSec)));

  try {
    return await Promise.any(
      mirrors.map(async (base) => {
        const res = await fetchWithTimeout(`${base}/v2/lyrics/get?${params.toString()}`, { headers: { Accept: "application/json" } }, 3600);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const lines = convertLyricsPlusToLines(data);
        if (!lines) throw new Error("empty");
        const hasWordSync = lines.some((l) => Array.isArray(l.words) && l.words.length > 1);
        return {
          id: "lyricsplus",
          priority: hasWordSync ? 1 : 3,
          source: hasWordSync ? "LyricsPlus (Word-Sync)" : "LyricsPlus",
          trackName: data?.metadata?.title || track,
          artistName: data?.metadata?.artist || artist,
          structuredLines: lines,
          isWordSynced: hasWordSync,
          isVideoSynced: false
        };
      })
    );
  } catch {
    return null;
  }
}

async function lrclibSearchRequest(params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetchWithTimeout(
    `https://lrclib.net/api/search?${qs}`,
    { headers: { "Lrclib-Client": "DuazTube Pro v3.0.0" } },
    4200
  );
  if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

function pickBestLrclibMatch(candidates, expectedTrack, expectedArtist, durationSec) {
  const synced = candidates.filter((c) => c && typeof c.syncedLyrics === "string" && c.syncedLyrics.trim().length > 15);
  if (synced.length === 0) return null;

  const nTrack = normSearchStr(expectedTrack);
  const nArtist = normSearchStr(expectedArtist);

  let best = synced[0];
  let bestScore = -1e9;

  for (const item of synced) {
    let score = 0;
    const iTrack = normSearchStr(item.trackName);
    const iArtist = normSearchStr(item.artistName);

    if (nTrack && iTrack) {
      if (iTrack === nTrack) score += 40;
      else if (iTrack.includes(nTrack) || nTrack.includes(iTrack)) score += 20;
    }
    if (nArtist && iArtist) {
      if (iArtist === nArtist) score += 30;
      else if (iArtist.includes(nArtist) || nArtist.includes(iArtist)) score += 15;
    }
    if (durationSec > 0 && item.duration > 0) {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 3) score += 50;
      else if (diff <= 8) score += 35;
      else if (diff <= 15) score += 20;
      else if (diff <= 30) score += 5;
      else if (diff > 50) score -= 25;
    }
    if (item.instrumental) score -= 50;

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

async function fetchFromLrclib(track, artist, cleaned, customQuery, durationSec) {
  let candidates = [];
  if (artist && track) {
    try { candidates = await lrclibSearchRequest({ track_name: track, artist_name: artist }); } catch {}
  }
  let best = pickBestLrclibMatch(candidates, track, artist, durationSec);

  if (!best) {
    const q = (customQuery || "").trim() || (artist && !normSearchStr(cleaned).includes(normSearchStr(artist)) ? `${artist} ${track}` : cleaned);
    try {
      const res2 = await lrclibSearchRequest({ q });
      best = pickBestLrclibMatch(res2, track, artist, durationSec);
    } catch {}
  }

  if (!best && track && track !== cleaned) {
    try {
      const res3 = await lrclibSearchRequest({ q: track });
      best = pickBestLrclibMatch(res3, track, artist, durationSec);
    } catch {}
  }

  if (!best) return null;
  return {
    id: "lrclib",
    priority: 4,
    source: "LRCLIB",
    trackName: best.trackName || track,
    artistName: best.artistName || artist,
    albumName: best.albumName || "",
    duration: best.duration || 0,
    syncedLyrics: best.syncedLyrics,
    isWordSynced: false,
    isVideoSynced: false
  };
}

async function fetchKugouLyrics(query, durationSec) {
  if (!query) return null;
  try {
    const durMs = durationSec > 0 ? Math.round(durationSec * 1000) : 210000;
    const searchUrl = `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(query)}&duration=${durMs}`;
    const res = await fetchWithTimeout(searchUrl, {}, 3800);
    if (!res.ok) return null;
    const data = await res.json();
    const cands = Array.isArray(data?.candidates) ? data.candidates : [];
    if (cands.length === 0) return null;

    let best = cands[0];
    let bestDiff = 1e9;
    for (const c of cands) {
      const diff = Math.abs((Number(c.duration) || durMs) - durMs);
      if (diff < bestDiff) { bestDiff = diff; best = c; }
    }
    if (!best?.id || !best?.accesskey) return null;

    const dlUrl = `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}&fmt=lrc&charset=utf8`;
    const dlRes = await fetchWithTimeout(dlUrl, {}, 3800);
    if (!dlRes.ok) return null;
    const dlData = await dlRes.json();
    if (!dlData?.content) return null;

    const lrcText = decodeBase64Utf8(dlData.content).trim();
    if (lrcText.length < 15) return null;

    return {
      id: "kugou",
      priority: 5,
      source: "KuGou",
      trackName: best.song || query,
      artistName: best.singer || "",
      syncedLyrics: lrcText,
      isWordSynced: false,
      isVideoSynced: false
    };
  } catch {
    return null;
  }
}

async function fetchLyricsParallel({ videoId = "", title = "", channel = "", duration = 0, customQuery = "", sponsorBlockIntro = true }) {
  const rawInput = (customQuery || "").trim() || title;
  const cleaned = cleanMusicTitle(rawInput);
  if (!cleaned && !videoId) throw new Error("Không xác định được tên bài hát.");

  let artist = "";
  let track = cleaned;
  const sepMatch = cleaned.match(/^(.+?)\s*(?:-|–|—|\|)\s*(.+)$/);
  if (sepMatch) {
    artist = cleanArtistName(sepMatch[1]);
    track = cleanMusicTitle(sepMatch[2]);
  } else if (!customQuery && channel) {
    artist = cleanArtistName(channel);
  }

  const kgQuery = artist && track ? `${artist} ${track}` : cleaned;

  // Race all 5 sources concurrently!
  const [introMs, simpRes, plusRes, lrcRes, kgRes] = await Promise.all([
    sponsorBlockIntro && !customQuery && videoId ? fetchSponsorBlockIntroMs(videoId) : Promise.resolve(0),
    !customQuery && videoId ? fetchSimpMusicByVideoId(videoId) : Promise.resolve(null),
    fetchLyricsPlusWordSync(track, artist, duration),
    fetchFromLrclib(track, artist, cleaned, customQuery, duration),
    fetchKugouLyrics(kgQuery, duration)
  ]);

  const candidates = [plusRes, simpRes, lrcRes, kgRes]
    .filter(Boolean)
    .sort((a, b) => a.priority - b.priority)
    .map((c) => ({
      ...c,
      autoOffsetMs: c.isVideoSynced ? 0 : introMs
    }));

  if (candidates.length === 0) {
    throw new Error(`Không tìm thấy lời đồng bộ cho "${cleaned}". Hãy thử gõ "Tên bài - Ca sĩ" rồi tìm lại.`);
  }

  const best = candidates[0];
  return { ...best, candidates };
}

// ============================================================
// 6. WHISPER ASR (SUPPORTS BASE64 + MULTILINGUAL HALLU FILTER)
// ============================================================
const WHISPER_HALLU_RE = /^(thank you\.?|thanks for watching\.?|subtitles by.*|you|\.+|\s*|hãy subscribe cho kênh.*|cảm ơn các bạn đã theo dõi.*|đăng ký kênh.*|ご視聴ありがとうございました.*|字幕.*|谢谢观看.*|请不吝点赞.*|구독과 좋아요.*|시청해 주셔서 감사합니다.*)$/i;

async function callWhisperASR(bytesOrBase64, mimeType, settings) {
  const mode = settings.whisperMode || "groq";
  let url = "https://api.groq.com/openai/v1/audio/transcriptions";
  const headers = {};
  let model = "whisper-large-v3-turbo";

  if (mode === "groq") {
    const key = settings.groqKey?.trim();
    if (!key) throw new Error("Cần nhập Groq API Key trong ⚙️ Cấu hình trình dịch.");
    headers["Authorization"] = `Bearer ${key}`;
  } else {
    url = settings.whisperLocalUrl?.trim() || "http://localhost:8000/v1/audio/transcriptions";
    model = settings.whisperLocalModel?.trim() || "whisper-1";
  }

  let uint8;
  if (typeof bytesOrBase64 === "string") {
    const bin = atob(bytesOrBase64);
    uint8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) uint8[i] = bin.charCodeAt(i);
  } else {
    uint8 = new Uint8Array(bytesOrBase64 || []);
  }

  const ext = (mimeType || "").includes("ogg") ? "ogg" : "webm";
  const blob = new Blob([uint8], { type: mimeType || "audio/webm" });

  const form = new FormData();
  form.append("file", blob, `audio.${ext}`);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  if (settings.whisperLang && settings.whisperLang !== "auto") {
    form.append("language", DTLang.normalizeLangCode(settings.whisperLang).split("-")[0]);
  }

  const res = await fetchWithTimeout(url, { method: "POST", headers, body: form }, 20000);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `Whisper HTTP ${res.status}`);

  const segments = Array.isArray(data.segments) && data.segments.length > 0
    ? data.segments.map((s) => ({
        startOffsetMs: Math.round((s.start || 0) * 1000),
        endOffsetMs: Math.round((s.end || 3) * 1000),
        text: (s.text || "").trim()
      }))
    : (data.text ? [{ startOffsetMs: 0, endOffsetMs: 4800, text: data.text.trim() }] : []);

  return segments.filter((s) => s.text && !WHISPER_HALLU_RE.test(s.text));
}

// ============================================================
// 7. MESSAGE ROUTER
// ============================================================
api.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "GET_GEO_PROFILE") {
    (async () => {
      try {
        const profile = await getUserGeoProfile(Boolean(request.forceRefresh));
        const resolved = DTLang.resolveUserLocale(profile, profile.browserLang, request.targetLang || "auto");
        sendResponse({ success: true, profile, resolved });
      } catch (err) {
        sendResponse({ success: false, error: err?.message || "Geo error" });
      }
    })();
    return true;
  }

  if (request.type === "DETECT_LANGUAGE") {
    (async () => {
      try {
        const res = await detectTextLanguage(request.text || "");
        sendResponse({ success: true, ...res });
      } catch (err) {
        sendResponse({ success: false, lang: "", confidence: 0, error: err?.message });
      }
    })();
    return true;
  }

  if (request.type === "CACHE_STATS") {
    (async () => {
      const count = await cacheCount();
      sendResponse({ success: true, count });
    })();
    return true;
  }

  if (request.type === "CACHE_CLEAR") {
    (async () => {
      await cacheClear();
      sendResponse({ success: true });
    })();
    return true;
  }

  if (request.type === "FETCH_LRCLIB_LYRICS") {
    (async () => {
      try {
        const data = await fetchLyricsParallel(request);
        sendResponse({ success: true, ...data });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.type === "TRANSLATE_WORD") {
    (async () => {
      try {
        const tl = DTLang.normalizeLangCode(request.targetLang || request.settings?.targetLang) || "vi";
        const sl = DTLang.normalizeLangCode(request.sourceLang) || "auto";
        let mainTranslation = "";
        let phonetic = "";
        const dictEntries = [];

        try {
          const data = await translateGoogleSingle(request.text, sl, tl, true);
          if (Array.isArray(data?.[0])) {
            mainTranslation = data[0].map((item) => (Array.isArray(item) && item[0]) ? item[0] : "").join("").trim();
            const phonItem = data[0].find((item) => Array.isArray(item) && typeof item[3] === "string" && item[3].trim());
            if (phonItem) phonetic = phonItem[3].trim();
          }
          if (Array.isArray(data?.[1])) {
            data[1].forEach((entry) => {
              if (Array.isArray(entry) && Array.isArray(entry[1]) && entry[1].length > 0) {
                dictEntries.push({ pos: entry[0] || "", terms: entry[1].slice(0, 4).join(", ") });
              }
            });
          }
        } catch {
          try {
            const postRes = await translateGooglePost([request.text], sl, tl);
            mainTranslation = postRes[0] || "";
          } catch {
            const bingRes = await translateBingBatch([request.text], sl, tl);
            mainTranslation = bingRes[0] || "";
          }
        }

        if (!mainTranslation) throw new Error("Không nhận được bản dịch");

        let aiContextNote = "";
        const s = request.settings || {};
        if (["gemini", "groq", "ollama", "custom"].includes(s.provider) && request.contextSentence) {
          try {
            const langInfo = DTLang.getLangInfo(tl);
            const prompt = `Explain concisely (1-2 sentences in ${langInfo.name} / ${langInfo.nativeName}) the meaning and nuance of "${request.text}" in this sentence: "${request.contextSentence}".`;
            aiContextNote = (await runAIText(prompt, s, false)).trim();
          } catch (e) { aiContextNote = `(${e.message})`; }
        }
        sendResponse({ success: true, translation: mainTranslation, phonetic, dictEntries, aiContextNote });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.type === "TRANSLATE_BATCH") {
    (async () => {
      try {
        const s = request.settings || { provider: "google" };
        let tl = DTLang.normalizeLangCode(request.targetLang || s.targetLang);
        if (!tl || tl === "auto") {
          const geo = await getUserGeoProfile(false);
          const resolved = DTLang.resolveUserLocale(geo, geo.browserLang, "auto");
          tl = resolved.effectiveTargetLang || "vi";
        }
        const out = await runBatchTranslate(
          request.texts || [],
          request.sourceLang || "auto",
          tl,
          s,
          { contextPrev: request.contextPrev || [], videoTitle: request.videoTitle || "" }
        );
        sendResponse({ success: true, translations: out.translations, fallbackUsed: out.fallbackUsed });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.type === "WHISPER_TRANSCRIBE") {
    (async () => {
      try {
        const s = request.settings || {};
        const segments = await callWhisperASR(request.base64 || request.bytes, request.mimeType, s);
        sendResponse({ success: true, segments });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.type === "FETCH_BILI_SUB_URL") {
    (async () => {
      try {
        const res = await fetchWithTimeout(request.url, {}, 7000);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        sendResponse({ success: true, data });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (request.type === "TEST_TRANSLATE") {
    (async () => {
      try {
        const s = request.settings || { provider: "google" };
        let tl = DTLang.normalizeLangCode(s.targetLang);
        if (!tl || tl === "auto") {
          const geo = await getUserGeoProfile(false);
          tl = DTLang.resolveUserLocale(geo, geo.browserLang, "auto").effectiveTargetLang || "vi";
        }
        const out = await runBatchTranslate(request.texts || ["I've got to get away and let you go"], "en", tl, s);
        sendResponse({ success: true, translations: out.translations, targetLang: tl, fallbackUsed: out.fallbackUsed });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }
});
