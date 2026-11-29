(function (root) {
  "use strict";

  const LANGUAGES = [
    { code: "vi", name: "Vietnamese", nativeName: "Tiếng Việt", bing: "vi" },
    { code: "en", name: "English", nativeName: "English", bing: "en" },
    { code: "ja", name: "Japanese", nativeName: "日本語", bing: "ja" },
    { code: "ko", name: "Korean", nativeName: "한국어", bing: "ko" },
    { code: "zh-CN", name: "Chinese (Simplified)", nativeName: "简体中文", bing: "zh-Hans" },
    { code: "zh-TW", name: "Chinese (Traditional)", nativeName: "繁體中文", bing: "zh-Hant" },
    { code: "fr", name: "French", nativeName: "Français", bing: "fr" },
    { code: "de", name: "German", nativeName: "Deutsch", bing: "de" },
    { code: "es", name: "Spanish", nativeName: "Español", bing: "es" },
    { code: "pt", name: "Portuguese", nativeName: "Português", bing: "pt" },
    { code: "ru", name: "Russian", nativeName: "Русский", bing: "ru" },
    { code: "th", name: "Thai", nativeName: "ไทย", bing: "th" },
    { code: "id", name: "Indonesian", nativeName: "Bahasa Indonesia", bing: "id" },
    { code: "ms", name: "Malay", nativeName: "Bahasa Melayu", bing: "ms" },
    { code: "tl", name: "Filipino", nativeName: "Filipino", bing: "fil" },
    { code: "it", name: "Italian", nativeName: "Italiano", bing: "it" },
    { code: "nl", name: "Dutch", nativeName: "Nederlands", bing: "nl" },
    { code: "pl", name: "Polish", nativeName: "Polski", bing: "pl" },
    { code: "tr", name: "Turkish", nativeName: "Türkçe", bing: "tr" },
    { code: "ar", name: "Arabic", nativeName: "العربية", bing: "ar" },
    { code: "hi", name: "Hindi", nativeName: "हिन्दी", bing: "hi" },
    { code: "uk", name: "Ukrainian", nativeName: "Українська", bing: "uk" },
    { code: "cs", name: "Czech", nativeName: "Čeština", bing: "cs" },
    { code: "sv", name: "Swedish", nativeName: "Svenska", bing: "sv" },
    { code: "no", name: "Norwegian", nativeName: "Norsk", bing: "nb" },
    { code: "da", name: "Danish", nativeName: "Dansk", bing: "da" },
    { code: "fi", name: "Finnish", nativeName: "Suomi", bing: "fi" },
    { code: "el", name: "Greek", nativeName: "Ελληνικά", bing: "el" },
    { code: "he", name: "Hebrew", nativeName: "עברית", bing: "he" },
    { code: "ro", name: "Romanian", nativeName: "Română", bing: "ro" },
    { code: "hu", name: "Hungarian", nativeName: "Magyar", bing: "hu" },
    { code: "bg", name: "Bulgarian", nativeName: "Български", bing: "bg" },
    { code: "sk", name: "Slovenian", nativeName: "Slovenčina", bing: "sk" },
    { code: "hr", name: "Croatian", nativeName: "Hrvatski", bing: "hr" },
    { code: "sr", name: "Serbian", nativeName: "Српски", bing: "sr-Cyrl" },
    { code: "sl", name: "Slovenian", nativeName: "Slovenščina", bing: "sl" },
    { code: "lt", name: "Lithuanian", nativeName: "Lietuvių", bing: "lt" },
    { code: "lv", name: "Latvian", nativeName: "Latviešu", bing: "lv" },
    { code: "et", name: "Estonian", nativeName: "Eesti", bing: "et" },
    { code: "ca", name: "Catalan", nativeName: "Català", bing: "ca" },
    { code: "bn", name: "Bengali", nativeName: "বাংলা", bing: "bn" },
    { code: "ta", name: "Tamil", nativeName: "தமிழ்", bing: "ta" },
    { code: "te", name: "Telugu", nativeName: "తెలుగు", bing: "te" },
    { code: "mr", name: "Marathi", nativeName: "मराठी", bing: "mr" },
    { code: "ur", name: "Urdu", nativeName: "اردو", bing: "ur" },
    { code: "fa", name: "Persian", nativeName: "فارسی", bing: "fa" },
    { code: "km", name: "Khmer", nativeName: "ភាសាខ្មែរ", bing: "km" },
    { code: "lo", name: "Lao", nativeName: "ລາວ", bing: "lo" },
    { code: "my", name: "Burmese", nativeName: "မြန်မာ", bing: "my" },
    { code: "mn", name: "Mongolian", nativeName: "Монгол", bing: "mn-Cyrl" },
    { code: "ka", name: "Georgian", nativeName: "ქართული", bing: "ka" },
    { code: "hy", name: "Armenian", nativeName: "Հայերեն", bing: "hy" },
    { code: "az", name: "Azerbaijani", nativeName: "Azərbaycan", bing: "az" },
    { code: "kk", name: "Kazakh", nativeName: "Қазақ", bing: "kk" },
    { code: "uz", name: "Uzbek", nativeName: "Oʻzbek", bing: "uz" },
    { code: "sw", name: "Swahili", nativeName: "Kiswahili", bing: "sw" },
    { code: "af", name: "Afrikaans", nativeName: "Afrikaans", bing: "af" },
    { code: "sq", name: "Albanian", nativeName: "Shqip", bing: "sq" },
    { code: "is", name: "Icelandic", nativeName: "Íslenska", bing: "is" },
    { code: "ga", name: "Irish", nativeName: "Gaeilge", bing: "ga" },
    { code: "ne", name: "Nepali", nativeName: "नेपाली", bing: "ne" },
    { code: "si", name: "Sinhala", nativeName: "සිංහල", bing: "si" }
  ];

  // Fix Slovak name cleanly
  const skEntry = LANGUAGES.find((l) => l.code === "sk");
  if (skEntry) skEntry.name = "Slovak";

  const LANG_BY_CODE = Object.create(null);
  LANGUAGES.forEach((l) => { LANG_BY_CODE[l.code.toLowerCase()] = l; });

  const COUNTRY_LANG_MAP = {
    VN: ["vi"],
    JP: ["ja"],
    KR: ["ko"], KP: ["ko"],
    CN: ["zh-CN"],
    TW: ["zh-TW", "zh-CN"], HK: ["zh-TW", "zh-CN", "en"], MO: ["zh-TW", "zh-CN", "pt"],
    US: ["en"], GB: ["en"], AU: ["en"], NZ: ["en"], IE: ["en", "ga"],
    CA: ["en", "fr"], SG: ["en", "zh-CN", "ms", "ta"],
    JM: ["en"], TT: ["en"], BB: ["en"], BS: ["en"], BZ: ["en"], GY: ["en"],
    AG: ["en"], DM: ["en"], GD: ["en"], KN: ["en"], LC: ["en"], VC: ["en"],
    MT: ["en"], FJ: ["en"], PG: ["en"], LR: ["en"], SL: ["en"],
    TH: ["th"], ID: ["id"], MY: ["ms", "en", "zh-CN"], BN: ["ms"],
    PH: ["tl", "en"], KH: ["km"], LA: ["lo"], MM: ["my"],
    FR: ["fr"], MC: ["fr"], HT: ["fr"], SN: ["fr"], CI: ["fr"], CM: ["fr", "en"],
    ML: ["fr"], BF: ["fr"], NE: ["fr"], TD: ["fr", "ar"], GN: ["fr"], BJ: ["fr"],
    TG: ["fr"], CD: ["fr"], CG: ["fr"], GA: ["fr"], MG: ["fr"], CF: ["fr"],
    RW: ["fr", "en"], BI: ["fr"], DJ: ["fr", "ar"], KM: ["fr", "ar"],
    DE: ["de"], AT: ["de"], LI: ["de"],
    CH: ["de", "fr", "it"], LU: ["fr", "de"], BE: ["nl", "fr", "de"],
    NL: ["nl"], SR: ["nl"], AW: ["nl"], CW: ["nl"],
    ES: ["es"], MX: ["es"], AR: ["es"], CO: ["es"], PE: ["es"], VE: ["es"],
    CL: ["es"], EC: ["es"], GT: ["es"], CU: ["es"], BO: ["es"], DO: ["es"],
    HN: ["es"], PY: ["es"], SV: ["es"], NI: ["es"], CR: ["es"], PA: ["es"],
    UY: ["es"], PR: ["es", "en"], GQ: ["es"],
    BR: ["pt"], PT: ["pt"], AO: ["pt"], MZ: ["pt"], CV: ["pt"], GW: ["pt"], ST: ["pt"], TL: ["pt"],
    IT: ["it"], SM: ["it"], VA: ["it"],
    RU: ["ru"], BY: ["ru"], KG: ["ru"], TJ: ["ru"],
    UA: ["uk", "ru"], KZ: ["kk", "ru"], UZ: ["uz", "ru"], AZ: ["az"], GE: ["ka"], AM: ["hy"],
    PL: ["pl"], CZ: ["cs"], SK: ["sk"], HU: ["hu"], RO: ["ro"], MD: ["ro"],
    BG: ["bg"], HR: ["hr"], RS: ["sr"], BA: ["hr", "sr"], ME: ["sr"], MK: ["bg"],
    SI: ["sl"], GR: ["el"], CY: ["el", "tr"], TR: ["tr"], AL: ["sq"], XK: ["sq"],
    LT: ["lt"], LV: ["lv"], EE: ["et"],
    SE: ["sv"], NO: ["no"], DK: ["da"], FI: ["fi"], IS: ["is"],
    IN: ["hi", "en"], PK: ["ur", "en"], BD: ["bn"], NP: ["ne"], LK: ["si", "ta"],
    SA: ["ar"], EG: ["ar"], AE: ["ar"], IQ: ["ar"], DZ: ["ar"], MA: ["ar"],
    SD: ["ar"], YE: ["ar"], SY: ["ar"], TN: ["ar"], JO: ["ar"], LB: ["ar"],
    LY: ["ar"], OM: ["ar"], KW: ["ar"], QA: ["ar"], BH: ["ar"], PS: ["ar"], MR: ["ar"],
    IL: ["he"], IR: ["fa"], AF: ["fa"],
    MN: ["mn"],
    ZA: ["en", "af"], NG: ["en"], KE: ["sw", "en"], TZ: ["sw", "en"],
    GH: ["en"], UG: ["en", "sw"], ZW: ["en"], ZM: ["en"], BW: ["en"], NA: ["en", "af"], ET: ["en"]
  };

  function normalizeLangCode(raw) {
    if (!raw || typeof raw !== "string") return "";
    const s = raw.trim().replace(/_/g, "-");
    if (!s) return "";
    const lower = s.toLowerCase();
    if (lower === "auto" || lower === "und" || lower === "unknown") return "auto";

    if (/^(zh|cmn)(-|$)/.test(lower)) {
      if (/(hant|tw|hk|mo)/.test(lower)) return "zh-TW";
      return "zh-CN";
    }
    if (lower === "yue" || lower.startsWith("yue-")) return "zh-TW";

    const base = lower.split("-")[0];
    const ALIAS = {
      fil: "tl", iw: "he", in: "id", nb: "no", nn: "no",
      jp: "ja", kr: "ko", vn: "vi", cn: "zh-CN", tw: "zh-TW",
      zsm: "ms", msa: "ms", por: "pt", eng: "en", vie: "vi",
      jpn: "ja", kor: "ko", fra: "fr", fre: "fr", deu: "de",
      ger: "de", spa: "es", rus: "ru", tha: "th", ind: "id",
      ara: "ar", hin: "hi", tur: "tr", pol: "pl", nld: "nl",
      ita: "it", ukr: "uk"
    };
    const mapped = ALIAS[base] || base;
    if (LANG_BY_CODE[mapped.toLowerCase()]) return LANG_BY_CODE[mapped.toLowerCase()].code;
    return mapped;
  }

  function getLangInfo(code) {
    const norm = normalizeLangCode(code);
    if (!norm || norm === "auto") return { code: "auto", name: "Auto", nativeName: "Auto", bing: "auto-detect" };
    return LANG_BY_CODE[norm.toLowerCase()] || { code: norm, name: norm.toUpperCase(), nativeName: norm.toUpperCase(), bing: norm };
  }

  function getBingLangCode(code) {
    const norm = normalizeLangCode(code);
    if (!norm || norm === "auto") return "auto-detect";
    return getLangInfo(norm).bing || norm;
  }

  function getCountryLangs(countryCode) {
    if (!countryCode || typeof countryCode !== "string") return [];
    const cc = countryCode.trim().toUpperCase();
    return COUNTRY_LANG_MAP[cc] ? [...COUNTRY_LANG_MAP[cc]] : [];
  }

  function languagesMatch(a, b, { strictChinese = false } = {}) {
    const na = normalizeLangCode(a);
    const nb = normalizeLangCode(b);
    if (!na || !nb || na === "auto" || nb === "auto") return false;
    if (na === nb) return true;
    if (!strictChinese && na.startsWith("zh-") && nb.startsWith("zh-")) return true;
    return false;
  }

  // ============================================================
  // SUBTITLE & TRANSLATION CLEANER (STRIPS >>>>, ///, ENTITIES, NOISE)
  // ============================================================
  function decodeHtmlEntities(str) {
    return String(str || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, n) => {
        const code = parseInt(n, 10);
        return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = parseInt(hex, 16);
        return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      });
  }

  const SOUND_TAG_RE = /[\[\(（【]\s*(?:music|âm nhạc|nhạc|nhạc nền|vỗ tay|tiếng vỗ tay|cười|tiếng cười|applause|laughter|laughing|cheering|singing|instrumental|sighs?|groans?|inaudible|foreign|noise|sound|chuckles?|giggles?|gasp|screaming|音乐|掌声|笑声|拍手|笑い|音楽|박수|웃음|음악)\s*[\]\)）】]/gi;

  function cleanSubtitleText(raw) {
    if (!raw) return "";
    let s = decodeHtmlEntities(raw);
    // Strip zero-width & control chars
    s = s.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "");
    // Strip HTML tags like <i>, <b>, <font>, <c.color...>
    s = s.replace(/<\/?[a-z][^>]*>/gi, " ");
    // Strip leftover batch index markers [[1]]
    s = s.replace(/\[\[\s*\d+\s*\]\]/g, " ");
    // Strip sound effect tags [Music], [âm nhạc], (vỗ tay)...
    s = s.replace(SOUND_TAG_RE, " ");
    // Strip YouTube speaker chevrons (>>, >>>, >>>>), slash runs (//, ///, ////), pipe runs (||, ///), backslashes, tilde/underscore/star runs
    s = s.replace(/[>»]{2,}/g, " ");
    s = s.replace(/[<«]{2,}/g, " ");
    s = s.replace(/\/{2,}/g, " ");
    s = s.replace(/\\+/g, " ");
    s = s.replace(/\|{2,}/g, " ");
    s = s.replace(/_{2,}|\*{2,}|~{2,}|={2,}|#{2,}/g, " ");
    // Strip music note symbols
    s = s.replace(/[♪♫♬♩]+/g, " ");
    // Strip stray leading/trailing speaker dashes/arrows/slashes/pipes
    s = s.replace(/^\s*[-–—>»/\\|•·:]+(?=\s|$)/g, "");
    s = s.replace(/(?:^|\s)[>»/\\|]+(?=\s|$)/g, " ");
    // Fix split English contractions from ASR ("don 't" -> "don't", "I 'm" -> "I'm")
    s = s.replace(/\b([A-Za-z]+)\s+['’](s|t|d|m|re|ve|ll)\b/gi, "$1'$2");
    // Normalize spaces and punctuation
    s = s.replace(/\s+/g, " ").trim();
    s = s.replace(/\s+([,.;:!?])/g, "$1");
    s = s.replace(/([(\[“‘])\s+/g, "$1");
    s = s.replace(/\s+([)\]”’])/g, "$1");
    s = s.replace(/!{2,}/g, "!");
    s = s.replace(/\?{2,}/g, "?");
    s = s.replace(/\.{4,}/g, "...");
    // Strip trailing orphan symbols
    s = s.replace(/[\s/\\|>»]+$/g, "").trim();
    return s;
  }

  function normCompareText(str) {
    return cleanSubtitleText(str)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "")
      .trim();
  }

  function isSameText(a, b) {
    const na = normCompareText(a);
    const nb = normCompareText(b);
    if (!na || !nb) return false;
    return na === nb;
  }

  // Spread sample across entire subtitle track (avoids English/music intro skewing whole-video detection)
  function sampleSubtitlesEvenly(subtitles, maxSamples = 24) {
    if (!Array.isArray(subtitles) || subtitles.length === 0) return "";
    const nonEmpty = subtitles.filter((s) => s && typeof s.text === "string" && s.text.trim().length >= 3);
    if (nonEmpty.length === 0) return "";
    if (nonEmpty.length <= maxSamples) return nonEmpty.map((s) => s.text).join(" ");

    const picked = [];
    const step = (nonEmpty.length - 1) / (maxSamples - 1);
    for (let i = 0; i < maxSamples; i++) {
      picked.push(nonEmpty[Math.round(i * step)].text);
    }
    return picked.join(" ");
  }

  // ============================================================
  // OFFLINE SCRIPT & DIACRITIC LANGUAGE DETECTOR
  // ============================================================
  // Strict Vietnamese-only characters (never appear in English; rare/distinctive vs other Latin scripts)
  const VI_UNIQUE_RE = /[ăâđêôơưĂÂĐÊÔƠƯằắẳẵặẰẮẲẴẶầấẩẫậẦẤẨẪẬềếểễệỀẾỂỄỆồốổỗộỒỐỔỖỘờớởỡợỜỚỞỠỢừứửữựỪỨỬỮỰảãạẢÃẠẻẽẹẺẼẸỉĩịỈĨỊỏõọỎÕỌủũụỦŨỤỷỹỵỶỸỴ]/g;
  // ONLY strictly diacritic Vietnamese words (ZERO plain ASCII words like "ai", "con", "em", "hay"!)
  const VI_WORDS_RE = /(?:^|[\s,.;:!?()'"-])(không|của|những|người|được|này|với|nhưng|cũng|mình|bạn|các|một|rất|nếu|thì|vì|đã|đang|sẽ|nhiều|hơn|từ|làm|đi|về|nói|biết|thấy|giờ|quá|nhé|luôn|vậy|thế|chúng|tôi|chị|ông|bà|phải|muốn|cần|thể|hết|chỉ|đều|đến|vào|lên|xuống|lại|chưa|rồi|đây|đó|nào|gì|đâu|như|mà|hoặc|tại|trước|giữa|trên|dưới|còn|nữa|lắm|thật|cực|kiểu|thứ|cái|chiếc|bài|câu|chữ)(?=$|[\s,.;:!?()'"-])/gi;
  const TRAD_HAN_RE = /[這們國為發經動對麼體臺與會說學時還點開關無問過進後從樣愛夢聽讀寫]/g;
  const SIMP_HAN_RE = /[这们国为发经动对么体台与会说学时还点开关无问过进后从样爱梦听读写]/g;
  const UKR_UNIQUE_RE = /[іїєґІЇЄҐ]/g;

  function detectLanguageHeuristic(text) {
    const sample = cleanSubtitleText(text)
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[\[\]()0-9.,!?;:'"<>/@#$%^&*_+=~`|-]+/g, " ")
      .trim();
    if (sample.length < 2) return { lang: "", confidence: 0 };

    const letters = sample.replace(/\s+/g, "");
    const total = letters.length;
    if (total === 0) return { lang: "", confidence: 0 };

    const count = (re) => (sample.match(re) || []).length;

    const kana = count(/[\u3040-\u30ff]/g);
    const hangul = count(/[\uac00-\ud7af\u1100-\u11ff]/g);
    const han = count(/[\u4e00-\u9fff]/g);
    const thai = count(/[\u0e00-\u0e7f]/g);
    const cyr = count(/[\u0400-\u04ff]/g);
    const arab = count(/[\u0600-\u06ff]/g);
    const heb = count(/[\u0590-\u05ff]/g);
    const deva = count(/[\u0900-\u097f]/g);
    const beng = count(/[\u0980-\u09ff]/g);
    const khmer = count(/[\u1780-\u17ff]/g);
    const lao = count(/[\u0e80-\u0eff]/g);
    const myan = count(/[\u1000-\u109f]/g);
    const greek = count(/[\u0370-\u03ff]/g);

    if (kana >= 2 && (kana + han) / total >= 0.25) return { lang: "ja", confidence: 0.96 };
    if (hangul >= 2 && hangul / total >= 0.25) return { lang: "ko", confidence: 0.96 };
    if (han >= 2 && han / total >= 0.3 && kana === 0 && hangul === 0) {
      const trad = count(TRAD_HAN_RE);
      const simp = count(SIMP_HAN_RE);
      return { lang: trad > simp ? "zh-TW" : "zh-CN", confidence: 0.93 };
    }
    if (thai / total >= 0.35) return { lang: "th", confidence: 0.96 };
    if (arab / total >= 0.35) return { lang: "ar", confidence: 0.9 };
    if (heb / total >= 0.35) return { lang: "he", confidence: 0.95 };
    if (deva / total >= 0.35) return { lang: "hi", confidence: 0.9 };
    if (beng / total >= 0.35) return { lang: "bn", confidence: 0.95 };
    if (khmer / total >= 0.35) return { lang: "km", confidence: 0.96 };
    if (lao / total >= 0.35) return { lang: "lo", confidence: 0.96 };
    if (myan / total >= 0.35) return { lang: "my", confidence: 0.96 };
    if (greek / total >= 0.35) return { lang: "el", confidence: 0.95 };
    if (cyr / total >= 0.35) {
      const ukr = count(UKR_UNIQUE_RE);
      return { lang: ukr >= 2 ? "uk" : "ru", confidence: 0.88 };
    }

    // Vietnamese diacritics + strictly diacritic words (NEVER triggers on plain English/ASCII!)
    const viChars = count(VI_UNIQUE_RE);
    const viWords = count(VI_WORDS_RE);
    const ratio = viChars / total;
    if (viChars >= 2 && (ratio >= 0.045 || (viWords >= 2 && ratio >= 0.025))) {
      return { lang: "vi", confidence: Math.min(0.98, 0.82 + ratio * 2 + viWords * 0.03) };
    }
    if (viChars >= 1 && viWords >= 1 && total <= 18) {
      return { lang: "vi", confidence: 0.88 };
    }

    return { lang: "", confidence: 0 };
  }

  function resolveUserLocale(geoProfile, browserLang, settingsTargetLang) {
    const cc = (geoProfile?.countryCode || "").toUpperCase();
    const countryLangs = getCountryLangs(cc);
    const browserNorm = normalizeLangCode(browserLang || "");

    let countryPrimary = countryLangs[0] || "";
    if (countryLangs.length > 1 && browserNorm && countryLangs.some((l) => languagesMatch(l, browserNorm, { strictChinese: true }))) {
      countryPrimary = countryLangs.find((l) => languagesMatch(l, browserNorm, { strictChinese: true })) || countryPrimary;
    }

    const autoTarget = countryPrimary || browserNorm || "en";
    const configured = normalizeLangCode(settingsTargetLang || "auto");
    const effectiveTargetLang = !configured || configured === "auto" ? autoTarget : configured;

    const nativeSkipLangs = new Set();
    if (effectiveTargetLang && effectiveTargetLang !== "auto") {
      nativeSkipLangs.add(effectiveTargetLang);
    }
    if (!configured || configured === "auto") {
      if (countryPrimary) nativeSkipLangs.add(countryPrimary);
      if (browserNorm && (!cc || countryLangs.includes(browserNorm))) {
        nativeSkipLangs.add(browserNorm);
      }
    }

    return {
      countryCode: cc,
      countryName: geoProfile?.countryName || cc || "",
      countryLangs,
      countryPrimary,
      browserLang: browserNorm,
      effectiveTargetLang,
      nativeSkipLangs: Array.from(nativeSkipLangs)
    };
  }

  function evaluateAutoSkip({
    userLocale,
    autoSkipNativeLang = true,
    detectedSubLang = "",
    detectedSubConfidence = 0,
    trackLang = "",
    audioLang = "",
    titleLang = "",
    titleConfidence = 0
  }) {
    const targetLang = userLocale?.effectiveTargetLang || "en";
    const skipList = userLocale?.nativeSkipLangs || [targetLang];

    const isNative = (code) => Boolean(code && code !== "auto" && skipList.some((nl) => languagesMatch(code, nl, { strictChinese: true })));

    const normSub = normalizeLangCode(detectedSubLang);
    const normTrack = normalizeLangCode(trackLang);
    const normAudio = normalizeLangCode(audioLang);
    const normTitle = normalizeLangCode(titleLang);

    let videoLang = "";
    let signal = "";

    // Priority:
    // 1. Actual subtitle text sample (spread across whole video!) when confidence >= 0.72.
    //    NEVER let stale audio/caption metadata override clearly foreign subtitle text!
    // 2. Active track languageCode
    // 3. Real spoken audio track language
    // 4. Video title language (only when no subtitle/track/audio language exists yet)
    if (normSub && normSub !== "auto" && detectedSubConfidence >= 0.72) {
      videoLang = normSub;
      signal = "subtitle_text";
    } else if (normTrack && normTrack !== "auto") {
      videoLang = normTrack;
      signal = "track_meta";
    } else if (normAudio && normAudio !== "auto") {
      videoLang = normAudio;
      signal = "audio_meta";
    } else if (normSub && normSub !== "auto" && detectedSubConfidence >= 0.55) {
      videoLang = normSub;
      signal = "subtitle_text_low";
    } else if (normTitle && normTitle !== "auto" && titleConfidence >= 0.82) {
      videoLang = normTitle;
      signal = "title_text";
    }

    const matchesNative = isNative(videoLang);
    const shouldSkip = Boolean(autoSkipNativeLang && matchesNative);
    return {
      shouldSkip,
      videoLang: videoLang || "auto",
      signal,
      targetLang,
      matchedCountry: userLocale?.countryCode || ""
    };
  }

  // Pick the best ORIGINAL-language subtitle track on a video (avoids accidentally picking
  // a translated Vietnamese track OR alphabetical Arabic track[0] on an English/Japanese video!)
  function pickPreferredTrackIndex(tracks, defaultAudioLang, targetLang, titleLang = "", videoTitle = "") {
    if (!Array.isArray(tracks) || tracks.length === 0) return 0;
    const normAudio = normalizeLangCode(defaultAudioLang);
    const normTarget = normalizeLangCode(targetLang);
    const normTitle = normalizeLangCode(titleLang);

    const findManualThenAny = (lang) => {
      if (!lang || lang === "auto") return -1;
      const m = tracks.findIndex((t) => !t.isAuto && languagesMatch(t.languageCode, lang, { strictChinese: true }));
      if (m !== -1) return m;
      return tracks.findIndex((t) => languagesMatch(t.languageCode, lang, { strictChinese: true }));
    };

    // 1. Track matching the video's true spoken audio language (adaptiveFormats or ASR)
    const byAudio = findManualThenAny(normAudio);
    if (byAudio !== -1) return byAudio;

    // 2. If any ASR track exists, its languageCode is YouTube's speech-recognized spoken language
    const asrTrack = tracks.find((t) => t.isAuto && t.languageCode);
    if (asrTrack) {
      const byAsr = findManualThenAny(asrTrack.languageCode);
      if (byAsr !== -1) return byAsr;
    }

    // 3. Track matching the video title's detected language (e.g. en/ja/ko/zh/vi/ar/ru...)
    const byTitle = findManualThenAny(normTitle);
    if (byTitle !== -1) return byTitle;

    // 4. Latin-script title tie-breaker: prefer English over arbitrary alphabetical index 0 (e.g. Arabic "ar")
    const titleStr = String(videoTitle || "");
    const hasLatin = /[A-Za-z]{3,}/.test(titleStr);
    const hasNonLatinScript = /[\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0900-\u097f]/.test(titleStr);
    if ((!titleStr || (hasLatin && !hasNonLatinScript)) && normTarget !== "en") {
      const byEn = findManualThenAny("en");
      if (byEn !== -1) return byEn;
    }

    // 5. Manual track whose language is NOT the user's target language (original foreign track)
    if (normTarget && normTarget !== "auto") {
      const manualForeign = tracks.findIndex((t) => !t.isAuto && !languagesMatch(t.languageCode, normTarget, { strictChinese: true }));
      if (manualForeign !== -1) return manualForeign;
      const autoForeign = tracks.findIndex((t) => !languagesMatch(t.languageCode, normTarget, { strictChinese: true }));
      if (autoForeign !== -1) return autoForeign;
    }

    // 6. Any manual track, else track 0
    const anyManual = tracks.findIndex((t) => !t.isAuto);
    return anyManual !== -1 ? anyManual : 0;
  }

  const exported = {
    LANGUAGES,
    COUNTRY_LANG_MAP,
    normalizeLangCode,
    getLangInfo,
    getBingLangCode,
    getCountryLangs,
    languagesMatch,
    decodeHtmlEntities,
    cleanSubtitleText,
    normCompareText,
    isSameText,
    sampleSubtitlesEvenly,
    detectLanguageHeuristic,
    resolveUserLocale,
    evaluateAutoSkip,
    pickPreferredTrackIndex
  };

  root.DTLang = exported;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
