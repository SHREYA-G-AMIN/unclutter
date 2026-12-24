# <img src="icons/icon128.png" width="36" alt="" /> Unclutter

**A little less noise. A calmer way to read the web.**

Unclutter is a browser extension that adapts cluttered webpages to a user's reading needs. It combines distraction reduction, accessibility controls and progressive reading to make information easier to navigate.

[Project website](https://unclutter-lyart.vercel.app/) · [Download public beta](https://unclutter-lyart.vercel.app/downloads/unclutter-beta.zip) · [Privacy policy](https://unclutter-lyart.vercel.app/privacy)

**Status:** Public local-only beta for Chrome and Edge · Experimental opt-in AI in development

## Features

- **Four calm modes** — Overwhelmed, Eyes Hurt, Can't Focus and Sensory Overload.
- **Progressive reading** — Move from the essential idea to key points and detailed explanations.
- **Focus Selection** — Read only a highlighted passage using the context menu or `Alt+Shift+U`.
- **Calm Space** — Save reading views locally, search your library and continue where you left off.
- **Personalized accessibility** — Adjustable reading size, spacing, width and typeface; light/dark themes, reduced motion and read-aloud.
- **Optional AI simplification** — Mode-aware Gemini responses, an elapsed-time loading indicator and a local fallback when AI is unavailable.

## Technology & architecture

| Layer | Technology |
| --- | --- |
| Extension | Manifest V3, JavaScript, HTML, CSS |
| Browser integration | Content Scripts, Service Worker, Storage & Web Speech APIs |
| AI backend (development) | Node.js, Vercel Serverless Functions, Google Gemini API |
| Reliability | Request validation, rate limiting, in-memory cache, automated Node.js tests |

```mermaid
flowchart LR
    A[Extension popup] --> B[Content script]
    B --> C[Local reading view]
    B -->|Explicit AI consent| D[Service worker]
    D --> E[Vercel API]
    E --> F[Gemini]
    F --> E --> D --> B
    C -->|Save on request| G[Calm Space · local storage]
```

## Try it

**Recommended:** Download the public beta, then extract the ZIP.

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode** and select **Load unpacked**.
3. Choose the extracted folder, pin Unclutter and open an article to try a calm mode.

### Build from source

```bash
git clone https://github.com/SHREYA-G-AMIN/unclutter.git
cd unclutter
npm test
npm run build:beta
```

The local-only package is generated at `public/downloads/unclutter-beta.zip`. Load the extracted package as described above. For development with optional Gemini integration, see the [backend setup and deployment guide](docs/CORE_INTEGRATION.md).

## Privacy by design

The public beta processes page content on-device and does not send AI requests. Saved articles are stored locally only when requested. The development version sends extracted text and title to Gemini only after per-page consent; API credentials remain server-side. See the [full privacy policy](https://unclutter-lyart.vercel.app/privacy).

## Team

- [**Shreya G Amin**](https://github.com/SHREYA-G-AMIN) — Extension logic, AI integration, backend and deployment.
- [**Istha P. Jain**](https://github.com/Ishta-P-Jain) — Interface, accessibility, progressive reading and Calm Space.

The team used AI-assisted development tools during prototyping and debugging, and reviewed and tested the integrated implementation.
