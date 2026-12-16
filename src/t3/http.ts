import type { Net } from '../net'
import type { PairingTarget } from './pairing'
import type { Session } from './session'
import type { ShellSnapshot, ThreadBounded } from './types'

const PROTOCOL = { 'x-t3-orchestration-protocol': '2' }

export class AuthError extends Error {
  constructor(message = 'Session expired. Pair again.') {
    super(message)
    this.name = 'AuthError'
  }
}

const headers = (session: Session, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${session.accessToken}`,
  ...PROTOCOL,
  ...extra,
})

/** T3's error body; `reason` and `requiredScope` say what went wrong. */
interface Failure { code?: string; reason?: string; requiredScope?: string }

/**
 * Why a request failed, as one short line. Only a 401 means the pairing is gone: a 403 is a missing
 * scope or a device waiting for approval, and must not wipe the pairing.
 */
async function failure(response: Response, reasons: Record<string, string> = {}): Promise<Error> {
  if (response.status === 401) return new AuthError()
  const body = (await response.json().catch(() => ({}))) as Failure
  if (body.code === 'insufficient_scope') return new Error(`Needs ${body.requiredScope ?? 'more access'}. Pair again with it.`)
  if (body.code === 'connect_approval_pending') return new Error('Waiting for approval on the T3 machine.')
  return new Error((body.reason && reasons[body.reason]) || `T3 server returned ${response.status}.`)
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw await failure(response)
  return (await response.json()) as T
}

/**
 * What a pairing asks for, and no more: read and steer threads, spend (diagnostics) and reset credits
 * (providers). The server grants the part of this the pairing code allows.
 */
const SCOPES = 'orchestration:read orchestration:operate diagnostics:read providers:manage'

/** Exchange a one-time pairing credential for a long-lived bearer session. */
export async function exchangePairing(net: Net, target: PairingTarget, label: string): Promise<Session> {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: target.credential,
    subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
    requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    scope: SCOPES,
    client_label: label,
    client_device_type: 'mobile',
  })
  const response = await net.fetch(`${target.origin}/oauth/token`, { method: 'POST', body })
  if (response.status === 400 || response.status === 401) {
    throw new Error('Pairing code rejected. Codes are single-use and expire in minutes; make a new one.')
  }
  const result = await json<{ access_token: string; expires_in: number; scope: string }>(response)
  return {
    origin: target.origin,
    accessToken: result.access_token,
    expiresAt: Date.now() + result.expires_in * 1000,
    scope: result.scope,
  }
}

export async function fetchShell(net: Net, session: Session): Promise<ShellSnapshot> {
  const response = await net.fetch(
    `${session.origin}/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1`,
    { headers: headers(session) },
  )
  return json<ShellSnapshot>(response)
}

export async function fetchThread(net: Net, session: Session, threadId: string): Promise<ThreadBounded> {
  const response = await net.fetch(
    `${session.origin}/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded?compactTurnItems=1&dedupeBodies=1`,
    { headers: headers(session) },
  )
  return json<ThreadBounded>(response)
}

export async function mintSocketTicket(net: Net, session: Session): Promise<string> {
  const response = await net.fetch(`${session.origin}/api/auth/websocket-ticket`, {
    method: 'POST',
    headers: headers(session, { 'content-type': 'application/json' }),
    body: '{}',
  })
  return (await json<{ ticket: string }>(response)).ticket
}

/** How T3 transcribes: any language, filler words and silence removed. */
const SPEECH_OPTIONS = {
  speechLanguage: 'auto', speechTranslateToEnglish: false, speechCustomWords: [],
  speechRemoveFillerWords: true, speechSilenceFiltering: true,
}
/** Set on the options length to say the audio is 16-bit PCM (otherwise T3 expects 32-bit float). */
const PCM16 = 0x80000000

/** T3's voice body: the options' byte length (little-endian), the options JSON, then 16 kHz mono s16le PCM. */
export function speechBody(pcm: Uint8Array): Uint8Array {
  const options = new TextEncoder().encode(JSON.stringify(SPEECH_OPTIONS))
  const samples = pcm.subarray(0, pcm.byteLength - (pcm.byteLength % 2))
  const body = new Uint8Array(4 + options.byteLength + samples.byteLength)
  new DataView(body.buffer).setUint32(0, options.byteLength + PCM16, true)
  body.set(options, 4)
  body.set(samples, 4 + options.byteLength)
  return body
}

const SPEECH_REASONS: Record<string, string> = {
  speech_busy: 'T3 is busy with other audio. Try again.',
  speech_unavailable: "T3 can't transcribe on this machine.",
  invalid_audio: "T3 couldn't read the audio. Try again.",
  invalid_command: 'No speech model in T3. Set up voice in its settings.',
}

/** Speech to text by T3's own voice model, on that machine. The first call may wait for the model to load. */
export async function transcribe(net: Net, session: Session, pcm: Uint8Array, timeoutMs = 120_000): Promise<string> {
  const response = await net.fetch(`${session.origin}/api/voice/transcribe`, {
    method: 'POST',
    headers: headers(session, { 'content-type': 'application/octet-stream' }),
    body: speechBody(pcm) as BodyInit,
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((error: unknown) => {
    throw (error as Error)?.name === 'TimeoutError' ? new Error('T3 took too long to transcribe. Try again.') : error
  })
  // 415: the phone's fetch bridge dropped or changed the content-type on the binary body.
  if (response.status === 415) throw new Error("The phone sent the audio in a form T3 doesn't accept.")
  if (!response.ok) throw await failure(response, SPEECH_REASONS)
  // A leading "/" would make T3 queue the transcript as a slash command instead of steering with it.
  return (((await response.json()) as { text?: string }).text ?? '').trim().replace(/^\/+\s*/, '')
}

export interface Descriptor {
  environmentId: string
  label: string
  platform?: { os?: string }
}

/** Public identity of a server: lets re-pairing the same machine replace it instead of duplicating it. */
export async function fetchDescriptor(net: Net, origin: string, timeoutMs = 0): Promise<Descriptor> {
  const response = await net.fetch(`${origin}/.well-known/t3/environment`, timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : undefined)
  if (!response.ok) throw new Error('That address does not look like a T3 server.')
  const body = (await response.json()) as Partial<Descriptor>
  if (!body.environmentId) throw new Error('That address does not look like a T3 server.')
  return { environmentId: body.environmentId, label: body.label || new URL(origin).host }
}
