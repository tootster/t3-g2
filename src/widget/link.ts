import type { Net } from '../net'
import type { Session, Store } from '../t3/session'
import { KEY_PATTERN, WIDGET_KEY } from './manifest'

/**
 * Links the Dashboard widget to a paired machine: trades the machine's bearer for a widget key at the
 * adapter on that machine (POST /g2/register), and saves the key where the widget's config reads it.
 * The widget never sees the bearer; the key only reads the dashboard text.
 */

export type WidgetStatus =
  | { state: 'off' }
  | { state: 'linking' }
  | { state: 'linked' }
  | { state: 'failed'; reason: string }

/** Which pairing the saved key belongs to, so a new pairing gets a new key. */
const LINKED_FOR = 't3g2.widgetFor'
/** After a failure, try again this much later (or straight away when the pairing changes). */
export const RETRY_MS = 10 * 60_000
/** A hung request must not hold up linking for good. */
const TIMEOUT_MS = 15_000

const pairingOf = (session: Session) => `${session.origin} ${session.expiresAt}`

/** Asks the adapter whether it still knows the key. */
async function keyWorks(net: Net, origin: string, key: string): Promise<boolean> {
  const response = await net.fetch(`${origin}/g2/widget?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  return response.ok && ((await response.json().catch(() => ({}))) as { ok?: unknown }).ok === true
}

async function register(net: Net, session: Session): Promise<string> {
  const response = await net.fetch(`${session.origin}/g2/register`, {
    method: 'POST', headers: { authorization: `Bearer ${session.accessToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 404) throw new Error('no t3-g2 adapter on this machine')
  if (!response.ok) throw new Error(`the adapter answered ${response.status}`)
  const { key } = (await response.json().catch(() => ({}))) as { key?: unknown }
  if (typeof key !== 'string' || !new RegExp(KEY_PATTERN).test(key)) throw new Error('the adapter sent no key')
  return key
}

export class WidgetLink {
  status: WidgetStatus = { state: 'off' }
  private queue = Promise.resolve()
  private tried = { pairing: '', at: 0 }

  constructor(
    private readonly net: Net,
    private readonly store: Store,
    private readonly onChange: () => void,
  ) {}

  /**
   * Makes sure the widget has a working key for this pairing, or none without one. Calls take turns, so
   * a pairing that changes during one is linked right after it. Cheap when nothing changed.
   */
  sync(session: Session | null, now = Date.now(), force = false): Promise<void> {
    this.queue = this.queue
      .then(() => this.run(session, now, force))
      .catch((error: unknown) => this.set({ state: 'failed', reason: error instanceof Error ? error.message : 'unknown error' }))
    return this.queue
  }

  private async run(session: Session | null, now: number, force: boolean) {
    if (!session) {
      if (this.status.state === 'off' && !(await this.store.get(WIDGET_KEY))) return
      this.tried = { pairing: '', at: 0 }
      await this.store.remove(LINKED_FOR)
      // An empty key leaves the widget waiting for setup. If the Even app keeps the old one, the next sync tries again.
      if (!(await this.store.set(WIDGET_KEY, ''))) throw new Error('the Even app did not clear the key')
      return this.set({ state: 'off' })
    }
    const pairing = pairingOf(session)
    if (!force && this.tried.pairing === pairing && (this.status.state === 'linked' || now - this.tried.at < RETRY_MS)) return
    this.tried = { pairing, at: now }
    this.set({ state: 'linking' })
    const saved = await this.store.get(WIDGET_KEY)
    const reuse = saved && (await this.store.get(LINKED_FOR)) === pairing && (await keyWorks(this.net, session.origin, saved))
    // The widget reads the Even app's storage, which has been known to lose data, so write the key every
    // time and only count it once that write succeeds.
    if (!(await this.store.set(WIDGET_KEY, reuse ? saved : await register(this.net, session)))) throw new Error('the Even app did not save the key')
    await this.store.set(LINKED_FOR, pairing)
    this.set({ state: 'linked' })
  }

  private set(status: WidgetStatus) {
    this.status = status
    this.onChange()
  }
}
