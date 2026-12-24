<div align="center">

<img src="icons/icon128.png" alt="Unclutter logo" width="78" />

<h1>Unclutter</h1>

<strong>A little less noise. A calmer way to read the web.</strong>

<p>A browser extension that adapts overwhelming webpages into focused, accessible reading experiences.</p>

<a href="https://unclutter-lyart.vercel.app/"><img src="docs/assets/website-button.svg" alt="Visit project website" width="208" height="44" /></a>
&nbsp;
<a href="https://unclutter-lyart.vercel.app/downloads/unclutter-beta.zip"><img src="docs/assets/download-button.svg" alt="Download public beta" width="208" height="44" /></a>

<sub>Chrome &amp; Edge · Manifest V3 · Public local-only beta</sub>

</div>

---

## What makes Unclutter different?

Instead of giving everyone the same reader view, Unclutter adapts to how you want to read. It reduces distractions, presents information progressively, and lets you personalize your reading environment.

| Feature | Experience |
| --- | --- |
| **Adaptive calm modes** | Choose between Overwhelmed, Eyes Hurt, Can't Focus, and Sensory Overload. |
| **Progressive reading** | Move from the essential idea to key points and deeper details. |
| **Focus Selection** | Highlight a passage and press `Alt+Shift+U` to read it without distractions. |
| **Calm Space** | Save reading views on your device and resume at the same stage. |
| **Reading profile** | Adjust text size, spacing, width, typeface, themes and read-aloud. |
| **Optional AI** | Experimental Gemini-powered simplification with per-page consent and local fallback. |

## Under the hood

**JavaScript · HTML · CSS · Chrome Extension APIs · Node.js · Vercel · Gemini**

```mermaid
flowchart LR
    A[Extension popup] --> B[Content script]
    B --> C[Calm reading view]
    C -->|Save on request| D[Local library]
    B -->|Opt-in AI| E[Service worker]
    E --> F[Vercel API · Gemini]
    F -. Structured result .-> B
```

Browser-native content extraction and storage keep local reading independent of the AI backend. In development, server-side validation, rate limiting, request coalescing and an in-memory cache support the optional Gemini integration.

## Get started

**Download the beta** using the button above, then extract the ZIP.

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode** → **Load unpacked** → select the extracted folder.
3. Pin Unclutter, open an article and choose a reading mode.

<details>
<summary><strong>Build from source</strong></summary>

```bash
git clone https://github.com/SHREYA-G-AMIN/unclutter.git
cd unclutter
npm test
npm run build:beta
```

The local-only ZIP is generated at `public/downloads/unclutter-beta.zip`. For optional AI development, see the [backend and deployment guide](docs/CORE_INTEGRATION.md).

</details>

## Privacy & reliability

The public beta processes page content on-device, sends no AI requests, and saves reading views only when requested. In the separate development build, Gemini receives extracted text and title only after per-page consent. API credentials remain server-side, and a local fallback keeps the reader available when AI fails.

[Privacy policy](https://unclutter-lyart.vercel.app/privacy) · [Report an issue](https://github.com/SHREYA-G-AMIN/unclutter/issues)

## Built by

| Developer | Contributions |
| --- | --- |
| [**Shreya G Amin**](https://github.com/SHREYA-G-AMIN) | Extension logic, AI integration, backend and deployment |
| [**Istha P. Jain**](https://github.com/Ishta-P-Jain) | Interface, accessibility, progressive reading and Calm Space |

<sub>AI tools assisted during prototyping and debugging. The team reviewed, tested, and integrated the implementation.</sub>
