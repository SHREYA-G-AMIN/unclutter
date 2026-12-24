# v1.0 core integration handoff

Branch: `feature/core-and-ai`. Main and the existing frontend branch are intentionally untouched.
This branch implements the processing layer and a minimal functional popup consent control; the
designed Progressive Reading UI, profiles, complexity visualization and Calm Space dashboard
remain frontend work.

## Popup and reader message contract

Use the current active tab ID, not a global storage key. With a user gesture, inject
`content/content.css`, `content/ai.css`, then `shared/core.js`, `content/content.js`,
`content/ai.js` in that order via `chrome.scripting`. The existing popup does this through
`ensureInjected`. Scripts are idempotent; query the page first to avoid unnecessary injection.

| Message | Extra fields | Response |
|---|---|---|
| GET_PAGE_STATE | none | `{ok,mode,dyslexia,reader:{available,status,rate},loading,aiConsent,resultSource,error,metrics:{before,after}}` |
| FOCUS_SELECTION | `text:string`, `truncated:boolean` | `{ok}`; opens original selected text in local-only reader; invalidates pending page response |
| SET_AI_CONSENT | `enabled:boolean`, `url:string` | `{ok,aiConsent}`; exact current URL and document only |
| ACTIVATE_MODE | `mode` | `{ok,aiConsent,loading}`; reads the live document grant; latest mode wins |
| GET_READING_LAYERS | none | `{ok,layers,details,sources,truncated}` |
| RESET | none | `{ok}`; closes, invalidates in-flight response and restores owned DOM changes |
| TOGGLE_DYSLEXIA_FONT | enabled | `{ok}` |
| AI_READER_TOGGLE | rate | `{ok}` |
| AI_READER_STOP | none | `{ok}` |
| AI_READER_SET_SPEED | rate | `{ok}` |

Allowed modes: `overwhelmed`, `cant-focus`, `eyes-hurt`, `sensory-overload`.
Consent defaults to false/local. The popup updates it with SET_AI_CONSENT on a user
checkbox change, using the captured document ID and exact page URL. Normal mode
activations read the grant from the current content script rather than a stale popup
checkbox; the checkbox stays enabled across modes, popup reopening and reader reset.
Consent is held in document memory, never extension storage; navigation, reload,
pagehide and disabling the checkbox revoke it. Disabling while AI is loading
invalidates the result; it cannot recall text that was already sent.
If designing a new checkbox, use `id="aiConsent"` and explain that extracted page text
and title will be sent to Gemini through the Unclutter backend when a mode is activated.
Make local mode available without an API call.

### Progressive reading

`GET_READING_LAYERS` returns three items, each with stable `id`, display `title` and
`items: string[]`: essence, key-points, details. The existing reader still renders summary
and key points in its original UI. The frontend can reveal one stage at a time.
`details: [{text,sourceIds}]` and `sources: [{id,text}]` support source previews.
Source IDs are validated against the extracted text, but this does not verify semantic
accuracy of each model claim. Keep the original page accessible and label the AI output.
If the source is truncated, show the excerpt limitation. For the original backend or a
local result without extra details, the third stage uses the next step instead.

### Complexity indicator

`metrics.before` and `metrics.after` both expose `{words,links,media,animations,clutter,score}`.
Score is a deterministic heuristic capped at 100:
words/40 (max 35), links/2 (max 20), media*4 (max 20),
animations*3 (max 15), distraction elements*2 (max 10).
Before is measured on the source page, after on the rendered reader content.
This is not a medical or cognitive-state score; do not claim clinical accuracy or measured
mental-health improvement. Scores and counts may vary by layout and page content.

### Profiles / saved reads

Use extension storage only for explicit preferences and explicitly saved content.
Do not reintroduce the old automatic hostname/mode log. Provide delete/clear actions for
any saved article and disclose local retention. The existing UI teammate owns this work.
The AI cache is bounded in service-worker memory (40 successful results, up to 24 hours,
or until the worker restarts), keyed by SHA-256 over content and mode instead of URL.

## Focus Selection integration

A native context-menu entry (`Unclutter — Focus on selected text`) and the suggested
`Alt+Shift+U` shortcut activate the feature; Chrome/Edge may require the user to assign
the shortcut in extension settings. The only new browser permission is `contextMenus`.
The service worker captures the user's selection after a gesture, targets its document ID
(Chromium 106+), and sends a local `FOCUS_SELECTION` message. Restricted browser pages,
editable fields, and child-frame selections are not supported. A changed or missing
selection is rejected; an exclamation-mark action badge indicates retry is needed.

The existing reader UI shows the exact received selection, segmented only for narration,
with text size, theme, and an Escape/return action. The selection has no page-complexity
before score, no AI request, and no automatic history; read-aloud is disabled if no local
voice is available. `GET_PAGE_STATE.resultSource` can now be `"selection"` in addition
to `"local"`, `"ai"`, and null. For selection mode, `GET_READING_LAYERS.layers` is empty
because the original passage is not an AI summary; `sources` holds the selected chunks.
If offering a discovery hint in your popup, use "Select text → right-click → Unclutter".

## Backend deploy gate

The current extension endpoint is configured in background/background.js. On this branch,
the public API checks a Redis-backed atomic per-minute client quota and global daily budget
before calling Gemini. It fails closed in preview/production if Redis configuration is absent.
The quotas are rate/cost protection, not authentication, and should be reviewed with real usage.
Set server-side Vercel environment variables:

- GEMINI_API_KEY and GEMINI_MODEL (confirm model in your account)
- REDIS_REST_URL and REDIS_REST_TOKEN (an HTTPS Redis REST service supporting EVAL,
  e.g. Upstash; restrict token and do not place secrets in the extension)
- AI_REQUESTS_PER_MINUTE (default 5) and AI_REQUESTS_PER_DAY (default 150)

No new service has been provisioned. Configure Redis before deploying this branch; do not
merge it into a production branch without a preview test. Local development uses an in-memory
quota; preview and production require Redis. The health GET only indicates reachability.
The API is public and quotas are not user accounts. Monitor upstream Gemini usage/costs.

## Verification and release

- `npm test` runs dependency-free Node tests using fake AI/Redis.
- `python tests/browser_smoke.py` exercises real Chromium DOM with mocked extension APIs and provider;
  install Playwright + Chromium first (or set CHROMIUM to a working executable).
- `npm run package:extension` creates a ZIP from allowlisted extension-only files
  (requires the zip command). The existing version stays 0.1.0 until joint release.
- Manually load the unpacked extension in Chrome and Edge; test separate tabs, repeated
  selections, reset during AI loading, blocked pages, keyboard access, Focus Selection context menu and shortcut, local-voice availability, screen reader
  navigation, narration pause/resume and site-specific styles. Paused host media does not
  auto-resume, to avoid unexpected sound.
- Add an accurate public privacy policy, complete frontend work, test real Redis + Gemini,
  review listing assets, increment version jointly, then submit for store certification.
