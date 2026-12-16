import { effectiveStatus, isBusy, isOpenThread } from '../src/t3/pinned'
import type { ThreadShell, ThreadStatus } from '../src/t3/types'

/**
 * Glasses notifications: what changed between two looks at the threads, queued for each bound Even
 * app recipient until it acknowledges it. The Even app polls with the ids it received and shows the
 * one event we return; it may ask again with the same ids, so everything here is idempotent.
 */

export type EventKind = 'req' | 'done' | 'fail'

export interface Event {
  /** `req:<thread>:<request>`, `done:<thread>:<run>` or `fail:<thread>:<run>`. */
  id: string
  kind: EventKind
  threadId: string
  /** For `req`: the request it announces, so it can be dropped once answered. */
  requestId: string | null
  description: string
  at: number
  /** Held back until then (the interruption policy said not now). */
  notBefore?: number
}

export const TITLE: Record<EventKind, string> = { req: 'Needs you', done: 'Done', fail: 'Failed' }

/** Unacknowledged events are dropped after this. */
export const EXPIRE_MS = 30 * 60_000
/** Per recipient, the oldest go first past this. */
const MAX_QUEUE = 64
/** The glasses show at most 1,000 characters of a description. */
const MAX_DESCRIPTION = 1000

interface Seen { status: ThreadStatus; busy: boolean; run: string | null; request: string | null }
export type Snapshot = Map<string, Seen>

/** A request you can answer: anything pending except a provider sign-in refresh. */
const requestOf = (t: ThreadShell) => (t.pendingRuntimeRequest && t.pendingRuntimeRequest.kind !== 'auth_refresh' ? t.pendingRuntimeRequest.id : null)

export function snapshotOf(threads: ThreadShell[], now: number): Snapshot {
  return new Map(threads.filter(t => isOpenThread(t, now)).map(t => {
    const status = effectiveStatus(t)
    return [t.id, { status, busy: isBusy(status), run: t.latestRunId ?? null, request: requestOf(t) }]
  }))
}

/**
 * Events between two snapshots. Nothing on the first one (`prev` null). A run counts as finished when
 * the thread was seen busy, or its latest run changed, and it has now completed or failed; a thread
 * not seen before (new, or back from snoozed or settled) only announces a new request.
 */
export function diff(prev: Snapshot | null, next: Snapshot, threads: ThreadShell[], now: number): Event[] {
  if (!prev) return []
  const events: Event[] = []
  for (const t of threads) {
    const after = next.get(t.id)
    if (!after) continue
    const before = prev.get(t.id)
    const description = [...(t.title.trim() || 'Untitled thread')].slice(0, MAX_DESCRIPTION).join('')
    const event = (kind: EventKind, ref: string, requestId: string | null = null) =>
      events.push({ id: `${kind}:${t.id}:${ref}`, kind, threadId: t.id, requestId, description, at: now })
    if (after.request && after.request !== before?.request) event('req', after.request, after.request)
    if (!before || after.busy || !(before.busy || (after.run !== null && after.run !== before.run))) continue
    const run = after.run ?? t.updatedAt
    if (after.status === 'failed') event('fail', run)
    else if (after.status === 'completed' && !after.request && !t.latestRunBackgroundWake) event('done', run)
  }
  return events
}

export class Notifier {
  private prev: Snapshot | null = null
  private queues = new Map<string, Event[]>()

  /** Takes a fresh look at the threads: queues what changed for every bound recipient, and drops answered requests. */
  observe(threads: ThreadShell[], recipients: readonly string[], now: number) {
    const next = snapshotOf(threads, now)
    const events = diff(this.prev, next, threads, now)
    this.prev = next
    for (const r of [...this.queues.keys()]) if (!recipients.includes(r)) this.queues.delete(r)
    const pending = new Set([...next].flatMap(([id, s]) => (s.request ? [`${id}:${s.request}`] : [])))
    for (const recipient of recipients) {
      const queue = (this.queues.get(recipient) ?? []).filter(e => e.kind !== 'req' || pending.has(`${e.threadId}:${e.requestId}`))
      for (const e of events) if (!queue.some(q => q.id === e.id)) queue.push(e)
      this.queues.set(recipient, queue.slice(-MAX_QUEUE))
    }
  }

  /** Drops what the recipient acknowledged and what expired, then returns the oldest event not held back (still queued). */
  next(recipient: string, received: readonly string[], now: number): Event | null {
    const acked = new Set(received)
    const queue = (this.queues.get(recipient) ?? []).filter(e => !acked.has(e.id) && now - e.at < EXPIRE_MS)
    this.queues.set(recipient, queue)
    return queue.find(e => !(e.notBefore && e.notBefore > now)) ?? null
  }

  /** Holds an event back until `until` (it still expires as usual). */
  defer(recipient: string, id: string, until: number) {
    const queue = this.queues.get(recipient) ?? []
    this.queues.set(recipient, queue.map(e => (e.id === id ? { ...e, notBefore: until } : e)))
  }
}
