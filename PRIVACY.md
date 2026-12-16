# Privacy policy: T3 Code G2

_Last updated: 2026-12-16_

T3 Code G2 is an independent open-source client for [T3 Code](https://github.com/pingdotgg/t3code) servers that you run yourself. It has no hosted backend of its own, no accounts, no analytics, and no tracking.

## What the app connects to

Only the T3 Code servers you pair it with, at the addresses you enter or approve. Nothing is sent to the developer of this app or to any third party. From your paired servers it reads your threads and, for the Dashboard and Usage pages, host CPU/memory, provider usage limits, scheduled tasks, inline thread attachments, and token spend. When you ask on the glasses, it can send messages, answer questions or approvals, control running threads or scheduled tasks, and spend reset credits.

If you optionally self-host the local widget adapter (`server/`), the Even Realities app polls your own adapter for Dashboard widget summaries and glasses notifications. If you also run a local interruption policy service on the same machine (such as ContextOS), the adapter queries only `127.0.0.1` and never shares data off your machine.

## Permissions

| Permission | What it is used for |
|---|---|
| **Network** | Reading your pinned threads from your own T3 server and sending your messages to it. Public Marketplace builds whitelist Tailscale HTTPS/WSS addresses (`*.ts.net`) used to reach self-hosted servers; custom builds can whitelist your own HTTPS origin. |
| **Glasses microphone** | Recording a voice message while you hold the touchpad (or in hands-free mode). Recording stops when you release, double tap, or leave the app. |

## Voice recordings

A recording is sent only to the T3 server hosting the thread you are talking to, and only when you send it. Empty, too-short, or silent recordings are discarded on the device and never sent. Your T3 server transcribes the recording locally using its own voice model; audio is not attached to your thread, and only the transcribed text is sent. In demo mode nothing is sent over the network.

## Stored on your phone

- The address of each paired server and its access token (issued by your server when you pair, revocable at any time with `t3 auth session revoke`).
- Your glasses, voice, custom server, and notification settings, plus which threads you have seen.
- If you link a self-hosted Dashboard widget adapter, a scoped read-only widget key stored in Even app storage.

Removing a machine in the app deletes its token and clears its widget key.

## Contact

Questions or issues: open an issue at https://github.com/tootster/t3-g2/issues
