import { describe, expect, it } from 'vitest'
import { diagnose } from './diagnose'
import type { Session } from './session'

const session: Session = { origin: 'https://t3.test', accessToken: 'stale', expiresAt: Infinity, scope: 'orchestration:read orchestration:operate' }

const reply = (url: string) => {
  if (url.endsWith('/.well-known/t3/environment')) return new Response(JSON.stringify({ environmentId: 'env', label: 'Mac' }))
  if (url.endsWith('/api/auth/session')) return new Response(JSON.stringify({ authenticated: false }))
  return new Response('{}', { status: 401 })
}

describe('diagnose', () => {
  it('does not call a token signed in just because the session check answered', async () => {
    const net = { fetch: async (url: string) => reply(url), WebSocket: class {}, inEven: false } as never
    const steps = await diagnose(net, session)
    expect(steps.find(s => s.name === 'Reach server')?.ok).toBe(true)
    expect(steps.find(s => s.name === 'Signed in')).toMatchObject({ ok: false, detail: 'Session expired. Pair again.' })
  })
})
