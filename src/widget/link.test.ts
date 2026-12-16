import { describe, expect, it } from 'vitest'
import type { Net } from '../net'
import type { Session, Store } from '../t3/session'
import { RETRY_MS, WidgetLink } from './link'
import { WIDGET_KEY } from './manifest'

const KEY_A = 'A'.repeat(43)
const KEY_B = 'B'.repeat(43)
const session = (expiresAt = 1): Session => ({ origin: 'https://t3.example.com', accessToken: 'bearer', expiresAt, scope: '' })

/** A memory store whose SDK writes can be made to fail, and an adapter that knows some keys. */
function setup() {
  const data = new Map<string, string>()
  const env = { saves: true, known: new Set<string>(), issue: [KEY_A, KEY_B], registered: 0, adapter: 200 as number }
  const store: Store = {
    get: async k => data.get(k) ?? null,
    set: async (k, v) => { if (env.saves) data.set(k, v); return env.saves },
    remove: async k => void data.delete(k),
  }
  const fetch = async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    if (path === '/g2/widget') return Response.json({ ok: env.known.has(new URL(url).searchParams.get('key') ?? '') })
    if (path === '/g2/register' && init?.method === 'POST' && new Headers(init.headers).get('authorization') === 'Bearer bearer') {
      if (env.adapter !== 200) return new Response('', { status: env.adapter })
      const key = env.issue[env.registered++]
      env.known.add(key)
      return Response.json({ key })
    }
    return new Response('', { status: 404 })
  }
  /** A new link over the same storage and adapter, like the app starting again. */
  const restart = () => new WidgetLink({ fetch, WebSocket, inEven: true } as unknown as Net, store, () => {})
  return { link: restart(), restart, data, env }
}

describe('widget link', () => {
  it('registers a key and saves it where the widget reads it', async () => {
    const { link, data, env } = setup()
    await link.sync(session())
    expect(data.get(WIDGET_KEY)).toBe(KEY_A)
    expect(link.status).toEqual({ state: 'linked' })
    await link.sync(session())
    expect(env.registered).toBe(1)
  })
  it('keeps a saved key the adapter still knows, and replaces one it forgot', async () => {
    const { link, restart, data, env } = setup()
    await link.sync(session())
    await restart().sync(session())
    expect(env.registered).toBe(1)
    env.known.clear()
    await restart().sync(session())
    expect(data.get(WIDGET_KEY)).toBe(KEY_B)
  })
  it('registers again when the pairing changes, even during a sync', async () => {
    const { link, data } = setup()
    await link.sync(session(1))
    await link.sync(session(2))
    expect(data.get(WIDGET_KEY)).toBe(KEY_B)
    const again = setup()
    void again.link.sync(session(1))
    await again.link.sync(session(2))
    expect(again.data.get(WIDGET_KEY)).toBe(KEY_B)
    expect(again.link.status).toEqual({ state: 'linked' })
  })
  it('tries again later when the Even app does not save the key', async () => {
    const { link, data, env } = setup()
    env.saves = false
    await link.sync(session(), 0)
    expect(link.status).toEqual({ state: 'failed', reason: 'the Even app did not save the key' })
    env.saves = true
    await link.sync(session(), RETRY_MS - 1)
    expect(data.get(WIDGET_KEY)).toBeUndefined()
    await link.sync(session(), RETRY_MS)
    expect(link.status).toEqual({ state: 'linked' })
    expect(data.get(WIDGET_KEY)).toBe(KEY_B)
  })
  it('says when there is no adapter', async () => {
    const { link, env } = setup()
    env.adapter = 404
    await link.sync(session())
    expect(link.status).toEqual({ state: 'failed', reason: 'no t3-g2 adapter on this machine' })
  })
  it('clears the key when the machine is unpaired, trying again until the Even app takes it', async () => {
    const { link, data, env } = setup()
    await link.sync(session())
    env.saves = false
    await link.sync(null)
    expect(data.get(WIDGET_KEY)).toBe(KEY_A)
    expect(link.status).toEqual({ state: 'failed', reason: 'the Even app did not clear the key' })
    env.saves = true
    await link.sync(null)
    expect(data.get(WIDGET_KEY)).toBe('')
    expect(link.status).toEqual({ state: 'off' })
  })
})
