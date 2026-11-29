# YanzSub v3.4.0

Smart geo-aware dual subtitles, 60+ language AI translation, persistent IndexedDB cache, YouTube `get_panel` HTTP 429 fallback, and unobtrusive cinema overlay for **YouTube**, **YouTube Shorts**, **YouTube Music**, and **Bilibili** (Chromium & Firefox MV3).

> Originally forked from [JumStarz/DuazTube](https://github.com/JumStarz/DuazTube) v2.0.6 and rebuilt as **YanzSub**.

## Key Upgrades in v3.0.0

1. **Global Geo-IP & Native-Language Auto-Skip**
   - Automatically detects your country via Geo-IP (`geojs.io` / `country.is` / `ipwho.is`, cached 12h) and browser locale.
   - Auto-selects your native target language across **60+ languages** (`VN -> vi`, `JP -> ja`, `US -> en`, `KR -> ko`, `CN -> zh-CN`, `FR -> fr`, ...).
   - Combines YouTube/Bilibili track metadata, audio language, offline CLD3 (`i18n.detectLanguage`), and script/diacritic heuristics to detect the video's actual language.
   - **Auto-skips subtitles automatically** when a video matches your country/native language worldwide — leaves native player untouched until you force-enable with 1 click.

2. **Unobtrusive Cinema Subtitle UX (Zero Eye Strain / Zero Obstruction)**
   - **Cinema Minimal (default):** light translucent tint (`36%`), crisp double-outline cinema shadow, auto-glides down to `14px` bottom edge when player controls hide and lifts up only while controls are visible.
   - **Below-Video Dock (`0%` video overlap):** mounts subtitles in a clean bar directly beneath the video player (auto-switches to bottom-edge overlay in Fullscreen).
   - **Pure Outline (`0%` background)**, **Frosted Glass**, and **Classic Starlight** presets + **Original-first / Translation-first** line ordering.
   - **Drag-to-Move** directly on the video + auto-hiding hover mini-bar (`⠿` drag, `⬓` dock toggle, `双` mode cycle, `±0.5s` sync, `✕` hide).
   - **Fullscreen-safe Dictionary Popup** clamped inside viewport/fullscreen element + responsive font scaling.

3. **Higher-Accuracy Translation & Reliability**
   - **Persistent IndexedDB Cache** (up to 30,000 lines) survives MV3 Service Worker sleep — instant replay, zero wasted AI quota.
   - **Context-Aware AI Translation** sends 3 preceding lines + video title to Gemini, Groq, Ollama, OpenAI, OpenRouter, or DeepSeek with automatic retry, batch split, and Google/Bing fallback.
   - **Parallel Multi-Source Lyrics Race** (LyricsPlus word-sync mirrors + SimpMusic + LRCLIB + KuGou concurrently) with **Source Candidate Switcher** and wired **SponsorBlock MV Intro Auto-Offset**.
   - **Expanded Platform Support:** YouTube Watch, YouTube Shorts (`/shorts/`), YouTube Music (`music.youtube.com`), and Bilibili.

## Install (Developer / Unpacked)

- **Chrome / Edge / Brave / Cốc Cốc:**
  1. Open `chrome://extensions/` (or `edge://extensions/`).
  2. Enable **Developer mode**.
  3. Click **Load unpacked** and select `extension/`.
- **Firefox:**
  1. Run `node scripts/package.mjs`.
  2. Load `dist/YanzSub-v3.4.0-firefox.zip` via `about:debugging` or sign via AMO.

## Build & Test

```bash
node --test tests/core.test.mjs
node scripts/package.mjs
```
