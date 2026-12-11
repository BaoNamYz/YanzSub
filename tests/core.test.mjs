import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const extDir = path.join(rootDir, "extension");

const DTLang = require(path.join(extDir, "lang-db.js"));

test("normalizes language codes & aliases accurately across 60+ languages", () => {
  assert.equal(DTLang.normalizeLangCode("vi-VN"), "vi");
  assert.equal(DTLang.normalizeLangCode("en_US"), "en");
  assert.equal(DTLang.normalizeLangCode("zh-Hans"), "zh-CN");
  assert.equal(DTLang.normalizeLangCode("zh-Hant"), "zh-TW");
  assert.equal(DTLang.normalizeLangCode("zh-HK"), "zh-TW");
  assert.equal(DTLang.normalizeLangCode("fil"), "tl");
  assert.equal(DTLang.normalizeLangCode("nb"), "no");
  assert.equal(DTLang.normalizeLangCode("pt-BR"), "pt");
  assert.equal(DTLang.getBingLangCode("zh-CN"), "zh-Hans");
  assert.equal(DTLang.getBingLangCode("zh-TW"), "zh-Hant");
  assert.equal(DTLang.getBingLangCode("tl"), "fil");
  assert.ok(DTLang.LANGUAGES.length >= 60);
});

test("Vietnam IP + English Chrome resolves target=vi and auto-skips Vietnamese videos only", () => {
  const locale = DTLang.resolveUserLocale({ countryCode: "VN", countryName: "Vietnam" }, "en-US", "auto");
  assert.equal(locale.effectiveTargetLang, "vi");

  const vnVid = DTLang.evaluateAutoSkip({
    userLocale: locale,
    autoSkipNativeLang: true,
    detectedSubLang: "vi",
    detectedSubConfidence: 0.95,
    trackLang: "vi"
  });
  assert.equal(vnVid.shouldSkip, true);

  const enVid = DTLang.evaluateAutoSkip({
    userLocale: locale,
    autoSkipNativeLang: true,
    detectedSubLang: "en",
    detectedSubConfidence: 0.95,
    trackLang: "en"
  });
  assert.equal(enVid.shouldSkip, false);
  assert.equal(enVid.targetLang, "vi");

  const jpVid = DTLang.evaluateAutoSkip({
    userLocale: locale,
    autoSkipNativeLang: true,
    detectedSubLang: "ja",
    detectedSubConfidence: 0.96,
    trackLang: "ja"
  });
  assert.equal(jpVid.shouldSkip, false);
});

test("Global Geo-IP auto-skip works for JP, US, KR, FR, DE, CN, TW, TH, RU, BR", () => {
  const cases = [
    ["JP", "en-US", "ja", "en"],
    ["US", "en-US", "en", "ja"],
    ["KR", "ko-KR", "ko", "en"],
    ["FR", "fr-FR", "fr", "en"],
    ["DE", "de-DE", "de", "en"],
    ["CN", "zh-CN", "zh-CN", "en"],
    ["TW", "zh-TW", "zh-TW", "en"],
    ["TH", "th-TH", "th", "en"],
    ["RU", "ru-RU", "ru", "en"],
    ["BR", "pt-BR", "pt", "en"]
  ];

  for (const [cc, browserLang, nativeLang, foreignLang] of cases) {
    const loc = DTLang.resolveUserLocale({ countryCode: cc }, browserLang, "auto");
    assert.equal(loc.effectiveTargetLang, nativeLang, `country ${cc}`);

    const same = DTLang.evaluateAutoSkip({
      userLocale: loc,
      autoSkipNativeLang: true,
      detectedSubLang: nativeLang,
      detectedSubConfidence: 0.92
    });
    assert.equal(same.shouldSkip, true, `${cc} should skip ${nativeLang}`);

    const diff = DTLang.evaluateAutoSkip({
      userLocale: loc,
      autoSkipNativeLang: true,
      detectedSubLang: foreignLang,
      detectedSubConfidence: 0.92
    });
    assert.equal(diff.shouldSkip, false, `${cc} should translate ${foreignLang}`);
  }
});

test("autoSkipNativeLang=false disables auto-skip cleanly", () => {
  const loc = DTLang.resolveUserLocale({ countryCode: "VN" }, "vi", "auto");
  const res = DTLang.evaluateAutoSkip({
    userLocale: loc,
    autoSkipNativeLang: false,
    detectedSubLang: "vi",
    detectedSubConfidence: 0.99
  });
  assert.equal(res.shouldSkip, false);
});

test("offline heuristic detector catches Vietnamese, CJK, Hangul, Thai, Cyrillic, Arabic", () => {
  assert.equal(DTLang.detectLanguageHeuristic("Hôm nay trời rất đẹp và mình đang xem video trên YouTube").lang, "vi");
  assert.equal(DTLang.detectLanguageHeuristic("今日はとてもいい天気ですね").lang, "ja");
  assert.equal(DTLang.detectLanguageHeuristic("안녕하세요 오늘 날씨가 정말 좋네요").lang, "ko");
  assert.equal(DTLang.detectLanguageHeuristic("今天天气非常好我们去公园吧").lang, "zh-CN");
  assert.equal(DTLang.detectLanguageHeuristic("這是一個繁體中文測試臺灣").lang, "zh-TW");
  assert.equal(DTLang.detectLanguageHeuristic("สวัสดีครับ วันนี้อากาศดีมาก").lang, "th");
  assert.equal(DTLang.detectLanguageHeuristic("Привет, как дела сегодня?").lang, "ru");
  assert.equal(DTLang.detectLanguageHeuristic("Привіт, як справи сьогодні в Україні?").lang, "uk");
  assert.equal(DTLang.detectLanguageHeuristic("مرحبا كيف حالك اليوم").lang, "ar");
});

test("cleanSubtitleText strips >>>>, ///, HTML entities, sound tags, and spacing errors", () => {
  assert.equal(DTLang.cleanSubtitleText(">>>> Xin chào các bạn /// hôm nay nhé"), "Xin chào các bạn hôm nay nhé");
  assert.equal(DTLang.cleanSubtitleText("&gt;&gt; I don &#39;t know [Music] /// really !!"), "I don't know really!");
  assert.equal(DTLang.cleanSubtitleText("[[1]] [âm nhạc] >> chào anh , em đi đây ."), "chào anh, em đi đây.");
  assert.equal(DTLang.cleanSubtitleText("|||   ///  >>>>  "), "");
});

test("isSameText detects identical/punctuation-variant duplicate translations", () => {
  assert.equal(DTLang.isSameText("Xin chào các bạn!", "xin chào các bạn"), true);
  assert.equal(DTLang.isSameText(">>> Hôm nay trời đẹp", "Hôm nay trời đẹp."), true);
  assert.equal(DTLang.isSameText("Hello world", "Xin chào thế giới"), false);
});

test("English/Spanish text containing 'AI', 'con', 'em', 'hay' NEVER falsely triggers Vietnamese", () => {
  assert.equal(DTLang.detectLanguageHeuristic("AI tools help AI developers build apps fast").lang, "");
  assert.equal(DTLang.detectLanguageHeuristic("Give 'em a break, it's a con and hay").lang, "");
  assert.equal(DTLang.detectLanguageHeuristic("Hola amigos, hay mucha comida con queso").lang, "");
  assert.equal(DTLang.detectLanguageHeuristic("Today we test AI models and talk about AI safety").lang, "");

  // Real Vietnamese still detected accurately
  assert.equal(DTLang.detectLanguageHeuristic("Hôm nay chúng ta sẽ nói về AI và công nghệ mới").lang, "vi");
  assert.equal(DTLang.detectLanguageHeuristic("Cảm ơn các bạn").lang, "vi");
});

test("English video with both Vietnamese & English tracks picks English track and translates to vi", () => {
  const tracks = [
    { languageCode: "vi", name: "Vietnamese", isAuto: false },
    { languageCode: "en", name: "English", isAuto: false },
    { languageCode: "en", name: "English (auto-generated)", isAuto: true }
  ];
  // Case 1: defaultAudioLang is "en" -> picks English manual track (index 1)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "en", "vi"), 1);
  // Case 2: defaultAudioLang unknown -> skips Vietnamese target track, picks English track (index 1)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "", "vi"), 1);

  // Case 3: Pure Vietnamese video (only vi tracks) -> picks vi track (index 0) -> auto-skips!
  const vnTracks = [{ languageCode: "vi", name: "Vietnamese (auto-generated)", isAuto: true }];
  assert.equal(DTLang.pickPreferredTrackIndex(vnTracks, "vi", "vi"), 0);

  const loc = DTLang.resolveUserLocale({ countryCode: "VN" }, "en-US", "auto");
  const enDec = DTLang.evaluateAutoSkip({
    userLocale: loc,
    autoSkipNativeLang: true,
    detectedSubLang: "en",
    detectedSubConfidence: 0.85,
    trackLang: "en",
    audioLang: "en"
  });
  assert.equal(enDec.shouldSkip, false);

  const vnDec = DTLang.evaluateAutoSkip({
    userLocale: loc,
    autoSkipNativeLang: true,
    detectedSubLang: "vi",
    detectedSubConfidence: 0.9,
    trackLang: "vi",
    audioLang: "vi"
  });
  assert.equal(vnDec.shouldSkip, true);
});

test("Alphabetical tracks starting with Arabic (ar) NEVER beat English/Japanese when audioLang is empty", () => {
  const tracks = [
    { languageCode: "ar", name: "Tiếng Ả Rập", isAuto: false },
    { languageCode: "de", name: "German", isAuto: false },
    { languageCode: "en", name: "English", isAuto: false },
    { languageCode: "ja", name: "Japanese", isAuto: false },
    { languageCode: "vi", name: "Tiếng Việt", isAuto: false }
  ];
  // English title + unknown audioLang -> picks English (index 2), NOT Arabic (0)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "", "vi", "en", "But what is a neural network?"), 2);
  // Latin title even without titleLang -> picks English (index 2), NOT Arabic (0)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "", "vi", "", "How AI Works"), 2);
  // Japanese title -> picks Japanese (index 3), NOT Arabic (0)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "", "vi", "ja", "YOASOBI「アイドル」Official Music Video"), 3);
  // True Arabic title -> picks Arabic (index 0)
  assert.equal(DTLang.pickPreferredTrackIndex(tracks, "", "vi", "ar", "كيف تتعلم البرمجة"), 0);
});

test("Chromium and Firefox manifests are valid MV3 v3.4.1 YanzSub and all assets exist", () => {
  for (const name of ["manifest.json", "manifest.firefox.json"]) {
    const m = JSON.parse(fs.readFileSync(path.join(extDir, name), "utf8"));
    assert.equal(m.manifest_version, 3);
    assert.equal(m.version, "3.4.1");
    assert.equal(m.short_name, "YanzSub");
    assert.ok(m.name.startsWith("YanzSub"));
    for (const cs of m.content_scripts) {
      for (const f of [...(cs.js || []), ...(cs.css || [])]) {
        assert.ok(fs.existsSync(path.join(extDir, f)), `${name} missing ${f}`);
      }
    }
  }
});

test("end-to-end background.js translates English to Vietnamese & skips Vietnamese lines on VN IP", async () => {
  const vm = await import("node:vm");
  const bgCode = fs.readFileSync(path.join(extDir, "background.js"), "utf8");
  let msgHandler = null;
  const storageData = { dtGeoProfile: { countryCode: "VN", countryName: "Vietnam", fetchedAt: Date.now() } };
  const fakeChrome = {
    i18n: {
      getUILanguage: () => "en-US",
      detectLanguage: (txt, cb) => {
        const isVi = /[ăâđêôơưàáảãạ]/i.test(txt);
        cb({ isReliable: true, languages: [{ language: isVi ? "vi" : "en", percentage: 95 }] });
      }
    },
    storage: {
      local: {
        get: (k, cb) => cb(storageData),
        set: (o, cb) => { Object.assign(storageData, o); if (cb) cb(); }
      }
    },
    runtime: {
      onMessage: { addListener: (fn) => { msgHandler = fn; } }
    }
  };

  let fetchCalls = 0;
  const fakeFetch = async (url, opts) => {
    fetchCalls++;
    if (String(url).includes("clients5.google.com/translate_a/t")) {
      const params = new URLSearchParams(opts.body);
      const qs = params.getAll("q");
      return {
        ok: true,
        status: 200,
        json: async () => qs.map((q) => `Dịch: ${q}`)
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const sandbox = {
    chrome: fakeChrome,
    DTLang,
    globalThis: null,
    navigator: { language: "en-US" },
    fetch: fakeFetch,
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    atob,
    btoa,
    TextDecoder,
    Uint8Array,
    FormData,
    Blob,
    console
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(bgCode, sandbox);
  assert.ok(typeof msgHandler === "function");

  const callBg = (req) => new Promise((resolve) => msgHandler(req, {}, resolve));

  // 1. Geo profile resolves VN -> vi even on English Chrome
  const geo = await callBg({ type: "GET_GEO_PROFILE", targetLang: "auto" });
  assert.equal(geo.success, true);
  assert.equal(geo.resolved.effectiveTargetLang, "vi");

  // 2. English batch MUST translate to vi cleanly via clients5.google.com
  const enRes = await callBg({
    type: "TRANSLATE_BATCH",
    texts: [">>> Hello everyone, welcome back!", "Today we talk about AI and coding ///"],
    sourceLang: "en",
    targetLang: "vi",
    settings: { provider: "google" }
  });
  assert.equal(enRes.success, true);
  assert.equal(enRes.translations.length, 2);
  assert.equal(enRes.translations[0], "Dịch: Hello everyone, welcome back!");
  assert.equal(enRes.translations[1], "Dịch: Today we talk about AI and coding");
  assert.equal(fetchCalls, 1);

  // 3. Pure Vietnamese lines MUST NOT be sent to translator (returns "")
  const prevCalls = fetchCalls;
  const viRes = await callBg({
    type: "TRANSLATE_BATCH",
    texts: ["Xin chào các bạn hôm nay trời rất đẹp"],
    sourceLang: "auto",
    targetLang: "vi",
    settings: { provider: "google" }
  });
  assert.equal(viRes.success, true);
  assert.deepEqual(Array.from(viRes.translations), [""]);
  assert.equal(fetchCalls, prevCalls);
});
