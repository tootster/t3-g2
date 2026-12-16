# T3 Code G2

Your [T3 Code](https://github.com/pingdotgg/t3code) agents on **Even Realities G2** glasses — live streaming threads, native 60 Hz News-style smooth scrolling, circular AI Usage Meters, inline dithered photos, full-screen monospace code & diff cards, push-to-talk voice replies, a Dashboard widget with glasses notifications, and optional **[Even ContextOS](https://github.com/tootster/even-contextos)** interruption gating.

> Enhanced fork of [xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2) (MIT). Runs directly as an Even Hub app on your phone and talks straight to your own T3 Code server — no third-party bridge, no cloud relay, and voice transcription runs on your own machine via T3's built-in voice model.

## Highlights

- **Even-OS UX & 60 Hz native scrolling** — lists and threads use the G2 firmware's native `isEventCapture` smooth scrolling, rounded cards, full-width pill rows, and [`@evenrealities/pretext`](https://www.npmjs.com/package/@evenrealities/pretext) exact firmware glyph widths & filtering.
- **Circular AI Usage Meters & 7-day spend chart** — concentric circular gauges for Claude, Codex, and Gemini rate limits alongside a 7-day daily spend bar graph on the glasses Usage screen, matching SVG rings on the phone Threads tab, and compact meters on the Dashboard widget.
- **T3 Chat formatting parity on G2** — headings, bullets, `★ Insight` callouts, `<details>` blocks, LaTeX→Unicode math, PR badges, optical tables, **inline Atkinson-dithered photos**, and full-screen `544×208` **SF Mono code & diff cards** you can step through with `[CODE]` / `[DIFF]` / `[IMG]` inspection.
- **Live streaming tail-follow & thread controls** — opening an active thread sticks cleanly to the latest output with smooth typewriter ticks and reasoning preview, model & Plan/PR badges in the header, and quick actions (`Stop agent` / `Force stop`, `Implement plan`, `Switch to Plan`, `Mark done`).
- **Push-to-talk voice & hands-free mode** — hold the touchpad to speak, transcribe locally on your T3 server, cancel during the countdown, or switch to hands-free recording from the menu.
- **Dashboard widget, glasses notifications & ContextOS integration** — optional lightweight adapter (`server/`) serves Even App 2.5.0 Dashboard widgets and glasses notifications, exposes a localhost-only summary (`GET /g2/summary`) for companion apps like **[Even ContextOS](https://github.com/tootster/even-contextos)**, and checks ContextOS's interruptibility policy (`GET /api/policy/interrupt`) before buzzing your glasses so agents never interrupt meetings or driving.

| **AI Usage Meter & 7-Day Spend** | **Full-Screen News-Style Thread** | **Even-OS Dashboard** |
|---|---|---|
| ![Circular AI Usage Meter rings and 7-day spend bar chart](assets/screenshots/usage.png) | ![Full-screen News-style smooth thread reader](assets/screenshots/thread.png) | ![Even-OS Dashboard with rounded glance cards and mini rings](assets/screenshots/dashboard.png) |

### Inline code & full-screen HD cards (1 tap)

| **Inline Framed Code Box** | **SF Mono Git Diff Card (HD)** | **SF Mono Syntax Code Card (HD)** |
|---|---|---|
| ![Inline framed code box inside the full-screen scrolling thread](assets/screenshots/thread-inline-code.png) | ![Full-screen SF Mono git diff card](assets/screenshots/diff.png) | ![Full-screen SF Mono syntax-highlighted code card](assets/screenshots/code.png) |
| **Inline Dithered Photo (HD)** | **Optical Data Table (HD)** | **60 Hz Smooth News Scrolling** |
| ![Full-screen Atkinson-dithered inline photo](assets/screenshots/photo.png) | ![Optical data table card](assets/screenshots/table.png) | ![Smooth 60 Hz News-style thread scrolling](assets/screenshots/thread-scroll.gif) |

### Pinned list, approvals, questions, accounts, tasks & custom pages

| **Pinned Threads List** | **Command Approval** | **Multi-Choice Question** |
|---|---|---|
| ![Pinned threads native smooth list](assets/screenshots/list.png) | ![Command approval card with Allow and Deny options](assets/screenshots/approval.png) | ![Multi-choice question with voice answer support](assets/screenshots/question.png) |
| **Per-Account Limits** | **Scheduled Tasks** | **Custom Thread Page + SVG Chart** |
| ![Provider account breakdown with reset timers](assets/screenshots/usage-accounts.png) | ![Scheduled tasks screen](assets/screenshots/tasks.png) | ![Custom thread page with inline SVG chart](assets/screenshots/page.png) |

## Quick start (Even Hub Marketplace + Tailscale)

1. Expose your T3 Code server over HTTPS via [Tailscale Serve](https://tailscale.com/kb/1312/serve):
   ```sh
   tailscale serve --bg 3773
   ```
   Use the resulting `https://<machine>.<tailnet>.ts.net` address (live streaming requires HTTPS/WSS).
2. Generate a pairing code on the machine running T3 Code:
   ```sh
   t3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope diagnostics:read --scope providers:manage
   ```
   Leave out `orchestration:operate` for a read-only pairing. `diagnostics:read` adds spend and tokens to Usage; `providers:manage` lets you spend reset credits from the glasses.
3. Open **T3 Code** in the Even Realities app (**Machines** tab), enter your server address and pairing code, and tap **Connect**. Pair multiple machines to merge their pinned threads.

Voice uses T3's built-in transcription on the machine hosting the thread — enable a speech model in T3's voice settings first.

**Try without a server:** tap **Try the demo** in the Machines tab (or tap the glasses' first screen).

## Custom server address, Dashboard widget & notifications

Even Hub Marketplace builds whitelist `https://*.ts.net` and `wss://*.ts.net` to satisfy Even Hub store security review, and Even Hub requires Dashboard widget endpoints to be static HTTPS URLs baked at pack time.

If you run T3 behind your **own custom domain** (e.g. `https://t3.example.com`) and/or want the **Dashboard widget + glasses notifications**:

1. **Configure `.env.personal.local`** (git-ignored):
   ```sh
   cp .env.example .env.personal.local
   ```
   Set `VITE_T3_SERVER` (your primary HTTPS server), `VITE_T3_CANDIDATES` (comma-separated HTTPS origins to whitelist & auto-discover), and optionally `EVENHUB_PACKAGE_ID` / `ALLOWED_PEERS`.
2. **Route `/g2/*` on your reverse proxy** to port `8796` on the machine running T3 (and keep everything else pointed at T3 on `3773`).
   - By default, the adapter only accepts loopback (`127.0.0.1`, `::1`). Set `ALLOWED_PEERS=<proxy-ip>` in `.env.personal.local` (or env) to allow your reverse proxy.
3. **Install the adapter on macOS** (Node 22+):
   ```sh
   sh scripts/install-adapter-mac.sh
   ```
   Builds `server/main.ts`, installs a LaunchAgent (`com.t3g2.adapter` by default), and verifies `GET /g2/health`. Log: `~/Library/Logs/t3-g2-adapter.log`. Undo with `sh scripts/uninstall-adapter-mac.sh`.
4. **Pack your custom `.ehpk`:**
   ```sh
   npm run pack:custom
   ```
   This whitelists your custom origins in `build/app.json`, generates `dist/widget/manifest.json` pointing at your server, runs `scripts/check-urls.mjs`, and outputs `t3-g2.ehpk` for your Even Hub private/beta build.
5. **Link & enable:**
   - Open T3 Code once on the phone/glasses (you can also set or relink a custom widget adapter URL in **Machines → Custom servers & integrations**).
   - In the Even app, go to **Dashboard → Add widget → T3 Code**.
   - For alerts, enable **Settings → General → Notifications → Glasses → Sources → Plugins → T3 Code**.

## ContextOS integration

T3 Code G2 works completely standalone, and automatically cooperates with **[Even ContextOS](https://github.com/tootster/even-contextos)** (or any compatible local companion service implementing the [open integration spec](https://github.com/tootster/even-contextos/blob/main/docs/INTEGRATION_SPEC.md)) when both run on the same machine:

- **Shared live summary (read-only, localhost-only):**
  `GET http://127.0.0.1:8796/g2/summary` returns `{ ask, run, fresh, failed, line, needs: [{ title, wants }], usage, asOf }`. Only `127.0.0.1` and `::1` may call it — requests via a reverse proxy always receive `403`. ContextOS uses this to show `"T3: ★ 2 need you"` in its ambient Dashboard card and feed active coding sessions into its focus model.
- **Interruptibility gating (zero double-pings):**
  Before sending a glasses notification, the adapter queries `INTERRUPT_POLICY_URL` (default `http://127.0.0.1:8787/api/policy/interrupt?category=agent_alert&urgency=high|normal`, with a **150 ms fail-open timeout**):
  - `urgency=high` for questions, approvals, and failures.
  - `urgency=normal` for routine finished runs.
  - If the policy replies `{"allow": false, "deferSec": n}`, that alert is held for `n` seconds (clamped to 1–30 minutes) without blocking higher-urgency alerts. If ContextOS isn't running, alerts proceed immediately. Set `INTERRUPT_POLICY_URL=` (empty) to disable.

## On the glasses

Tap, then hold, opens the glasses menu to switch pages; double tap returns to your start page (and exits from the root page).

- **Pinned / Chats**: native smooth-scrolling lists sorted by urgency (`★` needs you, `▶` running, `●` new reply, `■` failed).
- **Thread**: full-screen 60 Hz smooth News-style article reader starting at the latest reply, with inline framed code blocks, inline diffs, live tail-follow while generating, and model/Plan/PR badges. Tap to step through full-screen `544×208` HD cards (`SF Mono` code/diffs, dithered photos, optical tables), or toggle optional **Side preview** from the menu. Hold to record a voice reply; tap-then-hold for quick replies and thread controls (`Stop agent`, `Implement plan`, `Switch to Plan`, `Mark done`).
- **Dashboard**: compact hero summary, what needs you (tap twice to approve, or open questions), running agents, host CPU/memory, today's spend, and jump to Usage.
- **Usage**: concentric circular AI Usage Meter rings + 7-day daily spend bar graph, provider drill-down with per-account limits and reset credits, and top models.
- **Tasks**: T3 scheduled tasks — tap twice to run now, or pause/resume from the menu.
- **Your own pages**: threads whose latest reply renders as a custom glasses page (with optional inline `<svg>` charts).

| Gesture | List | Thread | Dashboard | Usage | Tasks | Your pages |
|---|---|---|---|---|---|---|
| Swipe | scroll list | smooth scroll / read back | pick a "needs you" line | pick a provider or account | pick a task | scroll; past end: next part |
| Tap | open | answer question / inspect `[CODE]` `[DIFF]` `[IMG]` | twice: allow; question opens | open provider; twice: reset credit | twice: run now | back to top |
| Hold, release | jump to top | record & send voice | | | | record a change & send |
| Tap, then hold | new page, switch pages | hands-free, quick replies, stop/plan/done | allow, deny, refresh, pages | refresh, pages | pause/resume, refresh, pages | hands-free, update, pages |
| Double tap | start page, then exit | back | start page | back to overview, then start page | start page | start page |

## On the phone

Four clean Even-native tabs:

- **Threads** — circular AI Usage rings + today's spend, active/waiting threads, and 1-tap open on glasses.
- **Glasses** — enabled pages, start page, custom thread pages, display density & clock, alerts, limit warnings, and daily spend budget.
- **Voice** — cancel countdown, quick replies, and defaults for new threads.
- **Machines** — paired machines, connection diagnostics, nearby discovery, pairing form, and **Custom servers & integrations** (custom server addresses & widget adapter URL).

| **Threads & AI Usage Rings** | **Glasses Settings** | **Voice & Quick Replies** | **Machines & Custom Config** |
|---|---|---|---|
| ![Phone Threads tab with circular AI Usage rings](assets/screenshots/phone-threads.png) | ![Phone Glasses tab](assets/screenshots/phone-glasses.png) | ![Phone Voice tab](assets/screenshots/phone-voice.png) | ![Phone Machines tab with Custom servers and integrations](assets/screenshots/phone-machines.png) |

## Enterprise SDK (optional thin iOS host — zero duplicate codebase)

If you have Even Realities **Enterprise SDK** access (`EvenDevicesSDK 0.1.0-beta.17`), you don't need to rewrite or maintain a second native app:

- `src/enterpriseBridge.ts` auto-detects an injected native Enterprise host (`window.__evenEnterpriseHost`) and maps the exact same `t3-g2` app onto `EvenDevicesSDK` (up to 12 containers, 1,999-byte `updateText`, zero network whitelist limits, direct 16 kHz PCM16 mic, and 1-tap switching alongside [Even ContextOS](https://github.com/tootster/even-contextos)).
- See [`ios-enterprise-host/`](ios-enterprise-host/README.md) for the ~300-line write-once SwiftUI `WKWebView` wrapper.

## Develop

```sh
npm install
npm run dev            # http://localhost:5173 (loads .env.personal.local if present)
npm run simulate       # Even Hub simulator (separate terminal)
npm run typecheck
npm test
npm run pack           # public Marketplace t3-g2.ehpk (Tailscale *.ts.net whitelist)
npm run pack:custom    # custom domain + Dashboard widget build from .env.personal.local
```

Open the simulator at `http://localhost:5173/#demo` for sample data, or `#server=<https origin>&token=<pairing code>` to pair in one step.

### Layout

```
src/
  main.ts              boot: SDK bridge, storage, phone page, glasses
  fleet.ts             paired machines, merged threads, widget link, settings
  t3/                  T3 Code client: pairing, HTTP + transcription, WebSocket RPC, usage limits, demo
  glasses/             glasses UI: pretext metrics, optical graphics/rings, rich code/diff/photo renderer, smooth scroll, controller
  phone/               phone companion UI (React + even-toolkit)
  audio/               push-to-talk recorder, silence check, send countdown
  widget/              Dashboard widget manifest and bearer-to-widget-key linking
server/                Dashboard widget + glasses notifications adapter & ContextOS policy gate
public/widget/         Even App 2.5.0 widget layout
scripts/               Even Hub packager, store URL checker, macOS LaunchAgent installer
```

## Privacy

See [PRIVACY.md](PRIVACY.md). The app connects only to T3 servers you explicitly pair; voice audio is transcribed only by your own T3 server.

## License & Attribution

MIT License — original project Copyright (c) 2026 Raj Sharma ([xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2)). Not affiliated with Even Realities or T3 Tools.
