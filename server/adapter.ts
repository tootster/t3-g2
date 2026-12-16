import type { IncomingMessage, ServerResponse } from 'node:http'
import { AuthError, fetchShell } from '../src/t3/http'
import { readLimits } from '../src/t3/insights'
import type { LimitAccount } from '../src/t3/limits'
import type { ShellSnapshot } from '../src/t3/types'
import { EXPIRE_MS, TITLE, Notifier, type EventKind } from './notify'
import { addKey, hashKey, isBound, loadKeyring, matchKey, newKey, saveKeyring, type StateDir } from './state'
import { offlineText, summaryOf, unlinkedText, widgetText } from './widget'

/**
 * The HTTP side of the adapter, under /g2/ (the only path the reverse proxy sends here):
 *   POST /g2/register   the plugin trades its own T3 bearer for a widget key
 *   GET  /g2/widget     the Even app's widget data request (?key=)
 *   POST /g2/notify     the Even app's notification poll, gated by an interruption policy when one answers
 *   GET  /g2/summary    the counts and what needs you, for other apps on this Mac only (e.g. ContextOS)
 *   GET  /g2/health
 */

/** Loopback addresses always permitted to talk to the adapter. */
export const LOOPBACK_PEERS: ReadonlySet<string> = new Set(['127.0.0.1', '::1'])

/** Parses comma/whitespace-separated extra reverse-proxy IPs and always includes loopback. */
export function parsePeers(raw?: string): Set<string> {
  const peers = new Set(LOOPBACK_PEERS)
  for (const ip of (raw ?? '').split(/[\s,]+/)) {
    const clean = ip.trim().replace(/^::ffff:/, '')
    if (clean) peers.add(clean)
  }
  return peers
}

export const allowedPeer = (address: string | undefined, peers: ReadonlySet<string> = LOOPBACK_PEERS) =>
  Boolean(address && peers.has(address.replace(/^::ffff:/, '')))
export const localPeer = (address: string | undefined) => Boolean(address && LOOPBACK_PEERS.has(address.replace(/^::ffff:/, '')))

export interface Credentials {
  token(): Promise<string>
  /** T3 rejected `token`: a new one. */
  rejected(token: string): Promise<string>
}

export interface AdapterOptions {
  t3Origin: string
  state: StateDir
  credentials: Credentials
  now?: () => number
  log?: (line: string) => void
  /**
   * An interruption policy on this machine (e.g. ContextOS's GET /api/policy/interrupt), asked before each
   * notification. Fails open: no answer within POLICY_TIMEOUT_MS, or anything but `allow: false`, lets it through.
   */
  policyUrl?: string | null
  /** IP addresses permitted to reach the adapter (loopback is always allowed). */
  allowedPeers?: ReadonlySet<string>
}

const POLICY_TIMEOUT_MS = 150
/** A held-back notification is offered again after the policy's deferSec, kept within these bounds. */
const MIN_DEFER_MS = 60_000, DEFAULT_DEFER_MS = 5 * 60_000
const URGENCY: Record<EventKind, 'high' | 'normal'> = { req: 'high', fail: 'high', done: 'normal' }

const T3_TIMEOUT_MS = 10_000
/** Refresh provider usage limits at most once per minute so /g2/widget stays instant. */
const LIMITS_TTL_MS = 60_000
const LIMITS_TIMEOUT_MS = 3_000
const LIMITS_WAIT_MS = 500
/** What the adapter's token may do, and what a bearer must be allowed to trade for a widget key. */
const READ = 'orchestration:read'
const MAX_BODY = 64 * 1024
const NONE = { notification: { available: false } }

type Reply = { status: number; body?: unknown }

/** T3's GET /api/auth/session. `permissions` lists every scope granted; older servers only send `scopes`. */
interface SessionState { authenticated?: unknown; scopes?: unknown; permissions?: unknown }
const granted = (scopes: unknown) => Array.isArray(scopes) && scopes.includes(READ)

/** The recipient the Even app names (older builds send the glasses' serial instead). */
function recipientOf(req: IncomingMessage): string | null {
  const value = req.headers['x-evenhub-recipient-id'] ?? req.headers['x-evenhub-device-sn']
  return typeof value === 'string' && /^[\x21-\x7e]{1,256}$/.test(value) ? value : null
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}

export function createAdapter({ t3Origin, state, credentials, now = Date.now, log = console.log, policyUrl = null, allowedPeers = LOOPBACK_PEERS }: AdapterOptions) {
  let ring = loadKeyring(state)
  const notifier = new Notifier()
  const timed = (input: string | URL | Request, init?: RequestInit) => fetch(input, { ...init, signal: AbortSignal.timeout(T3_TIMEOUT_MS) })
  const net = { fetch: timed, WebSocket: globalThis.WebSocket, inEven: false }
  const session = (accessToken: string) => ({ origin: t3Origin, accessToken, expiresAt: Infinity, scope: READ })

  let reading: Promise<ShellSnapshot> | null = null
  /** The thread list, read with the adapter's own token (renewed once if T3 rejects it). One read at a time. */
  const readShell = () => {
    reading ??= (async () => {
      const token = await credentials.token()
      try {
        return await fetchShell(net, session(token))
      } catch (error) {
        if (!(error instanceof AuthError)) throw error
        return fetchShell(net, session(await credentials.rejected(token)))
      }
    })().finally(() => { reading = null })
    return reading
  }

  let offline = false
  /** Reads the threads and lets the notifier see them. Null when T3 cannot be read (logged once per outage). */
  const look = async (): Promise<ShellSnapshot | null> => {
    try {
      const shell = await readShell()
      if (offline) log('T3 reachable again')
      offline = false
      notifier.observe(shell.threads, Object.keys(ring.recipients).filter(r => isBound(ring, r)), now())
      return shell
    } catch (error) {
      if (!offline) log(`T3 unreachable: ${error instanceof AuthError ? 'it rejected the adapter token' : error instanceof Error ? error.message : 'unknown error'}`)
      offline = true
      return null
    }
  }

  async function register(req: IncomingMessage): Promise<Reply> {
    const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]
    if (!bearer) return { status: 401, body: { error: 'A T3 bearer is required.' } }
    const answer = await timed(`${t3Origin}/api/auth/session`, { headers: { authorization: `Bearer ${bearer}` } })
      .then(async r => (r.ok ? (await r.json()) as SessionState : { authenticated: false }))
      .catch(() => null)
    if (!answer) return { status: 502, body: { error: 'T3 is not reachable.' } }
    if (answer.authenticated !== true) return { status: 401, body: { error: 'T3 did not accept that bearer.' } }
    // The key shows what the threads say, so only a session that may read them gets one.
    if (!granted(answer.permissions) && !granted(answer.scopes)) return { status: 403, body: { error: 'That T3 session cannot read threads.' } }
    const key = newKey()
    ring = addKey(ring, hashKey(key))
    saveKeyring(state, ring)
    return { status: 200, body: { key } }
  }

  let cachedLimits: { at: number; accounts: LimitAccount[] } = { at: -Infinity, accounts: [] }
  let readingLimits: Promise<LimitAccount[]> | null = null
  /**
   * Reads live AI usage limits (Claude / Codex / Gemini) with a 60s cache. Never delays `/g2/widget`
   * past `LIMITS_WAIT_MS`, and skips immediately if the server doesn't expose `/api/auth/websocket-ticket`.
   */
  const readCachedLimits = async (): Promise<LimitAccount[]> => {
    if (now() - cachedLimits.at < LIMITS_TTL_MS) return cachedLimits.accounts
    if (!readingLimits) {
      readingLimits = (async () => {
        try {
          const token = await credentials.token()
          const s = session(token)
          const probe = await timed(`${t3Origin}/api/auth/websocket-ticket`, {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'x-t3-orchestration-protocol': '2', 'content-type': 'application/json' },
            body: '{}',
          })
          if (!probe.ok) {
            cachedLimits = { at: now(), accounts: cachedLimits.accounts }
            return cachedLimits.accounts
          }
          const accounts = await readLimits(net, s, 'local', LIMITS_TIMEOUT_MS, 1_200)
          cachedLimits = { at: now(), accounts }
        } catch {
          cachedLimits = { at: now() - LIMITS_TTL_MS + 15_000, accounts: cachedLimits.accounts }
        }
        return cachedLimits.accounts
      })().finally(() => { readingLimits = null })
    }
    if (cachedLimits.accounts.length) return cachedLimits.accounts
    return Promise.race([
      readingLimits,
      new Promise<LimitAccount[]>(resolve => setTimeout(() => resolve(cachedLimits.accounts), LIMITS_WAIT_MS)),
    ])
  }

  async function widget(req: IncomingMessage, url: URL): Promise<Reply> {
    const hash = matchKey(url.searchParams.get('key'), ring.keys)
    if (!hash) return { status: 200, body: unlinkedText() }
    const recipient = recipientOf(req)
    if (recipient && ring.recipients[recipient] !== hash) {
      ring = { ...ring, recipients: { ...ring.recipients, [recipient]: hash } }
      saveKeyring(state, ring)
    }
    const [shell, limits] = await Promise.all([look(), readCachedLimits()])
    return { status: 200, body: shell ? widgetText(shell, now(), limits) : offlineText(now()) }
  }

  /** Whether now is a good time for this urgency, and if not, until when to hold it. Fails open. */
  async function policy(urgency: 'high' | 'normal'): Promise<{ allow: boolean; holdMs: number }> {
    if (!policyUrl) return { allow: true, holdMs: 0 }
    const answer = await fetch(`${policyUrl}?category=agent_alert&urgency=${urgency}`, { signal: AbortSignal.timeout(POLICY_TIMEOUT_MS) })
      .then(r => (r.ok ? r.json() as Promise<{ allow?: unknown; deferSec?: unknown; situation?: unknown }> : null))
      .catch(() => null)
    if (answer?.allow !== false) return { allow: true, holdMs: 0 }
    const sec = typeof answer.deferSec === 'number' && answer.deferSec > 0 ? answer.deferSec * 1000 : DEFAULT_DEFER_MS
    log(`holding ${urgency} alerts: ${typeof answer.situation === 'string' ? answer.situation.slice(0, 40) : 'policy said not now'}`)
    return { allow: false, holdMs: Math.min(Math.max(sec, MIN_DEFER_MS), EXPIRE_MS) }
  }

  async function notify(req: IncomingMessage): Promise<Reply> {
    const recipient = recipientOf(req)
    if (!isBound(ring, recipient)) return { status: 200, body: NONE }
    const body = (await readJson(req)) as { receivedIds?: unknown } | null
    const received = Array.isArray(body?.receivedIds) ? body.receivedIds.filter((id): id is string => typeof id === 'string') : []
    await look()
    // Ask the policy at most once per urgency per poll; a held-back event steps aside for the next one.
    const verdicts = new Map<'high' | 'normal', Promise<{ allow: boolean; holdMs: number }>>()
    for (let event = notifier.next(recipient, received, now()); event; event = notifier.next(recipient, received, now())) {
      const urgency = URGENCY[event.kind]
      if (!verdicts.has(urgency)) verdicts.set(urgency, policy(urgency))
      const verdict = await verdicts.get(urgency)!
      if (verdict.allow) return { status: 200, body: { notification: { available: true, id: event.id, title: TITLE[event.kind], description: event.description } } }
      notifier.defer(recipient, event.id, now() + verdict.holdMs)
    }
    return { status: 200, body: NONE }
  }

  async function summary(req: IncomingMessage): Promise<Reply> {
    // Thread titles, no key: only for apps on this Mac, never through the reverse proxy.
    if (!localPeer(req.socket.remoteAddress)) return { status: 403, body: { error: 'Only this Mac may ask.' } }
    const [shell, limits] = await Promise.all([look(), readCachedLimits()])
    return shell ? { status: 200, body: summaryOf(shell, now(), limits) } : { status: 503, body: { error: 'T3 is not reachable.' } }
  }

  async function route(req: IncomingMessage, url: URL): Promise<Reply> {
    const at = `${req.method} ${url.pathname}`
    if (req.method === 'OPTIONS' && url.pathname.startsWith('/g2/')) return { status: 204 }
    if (at === 'GET /g2/health') return { status: 200, body: { ok: true } }
    if (at === 'POST /g2/register') return register(req)
    if (at === 'GET /g2/widget') return widget(req, url)
    if (at === 'POST /g2/notify') return notify(req)
    if (at === 'GET /g2/summary') return summary(req)
    return { status: 404, body: { error: 'Not found.' } }
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const started = performance.now()
    let url: URL
    try { url = new URL(req.url ?? '/', 'http://adapter') } catch { url = new URL('http://adapter/') }
    res.on('finish', () => log(`${req.method} ${url.pathname} ${res.statusCode} ${Math.round(performance.now() - started)}ms`))
    if (!allowedPeer(req.socket.remoteAddress, allowedPeers)) {
      res.writeHead(403).end()
      return
    }
    const reply = await route(req, url).catch((error: unknown): Reply => {
      log(`error: ${error instanceof Error ? error.message : 'unknown'}`)
      return { status: 500, body: { error: 'Something went wrong.' } }
    })
    res.writeHead(reply.status, {
      'cache-control': 'no-store',
      // The plugin calls /g2/register from the Even app's WebView, whose origin differs.
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      ...(reply.body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' }),
    })
    res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body))
  }
}
