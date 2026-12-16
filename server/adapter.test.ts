import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { allowedPeer, createAdapter, localPeer, parsePeers, type AdapterOptions } from './adapter'
import { fakeThread, NARROW_TOKEN, PLUGIN_TOKEN, startFakeT3 } from './fake-t3'
import { hashKey, loadKeyring, MAX_KEYS, StateDir } from './state'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const c of cleanup.splice(0)) await c() })

/** The adapter in this process against a fake T3, with a fake credential that T3 can be told to reject. */
async function setup(t3Up = true, extra: Partial<AdapterOptions> = {}) {
  const fake = await startFakeT3(['adapter-1', 'adapter-2'])
  cleanup.push(fake.close)
  const state = new StateDir(mkdtempSync(join(tmpdir(), 't3-g2-adapter-')))
  const lines: string[] = []
  let token = 'adapter-1'
  const credentials = { token: async () => token, rejected: async () => (token = 'adapter-2') }
  const server: Server = createServer(createAdapter({ t3Origin: t3Up ? fake.origin : 'http://127.0.0.1:9', state, credentials, log: line => lines.push(line), ...extra }))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
    const res = await fetch(base + path, { method, headers, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body) })
    return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() }
  }
  const register = async () => (await call('POST', '/g2/register', { authorization: `Bearer ${PLUGIN_TOKEN}` })).body.key as string
  return { fake, state, lines, call, register }
}

describe('peers', () => {
  it('allows only loopback by default, plus any configured reverse-proxy IPs', () => {
    for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(allowedPeer(ok)).toBe(true)
    for (const no of ['203.0.113.10', '192.0.2.5', '', undefined]) expect(allowedPeer(no)).toBe(false)

    const withProxy = parsePeers('203.0.113.10, ::ffff:198.51.100.5')
    for (const ok of ['127.0.0.1', '::1', '203.0.113.10', '::ffff:203.0.113.10', '198.51.100.5']) expect(allowedPeer(ok, withProxy)).toBe(true)
    for (const no of ['203.0.113.11', '192.0.2.5', '100.64.0.1', '', undefined]) expect(allowedPeer(no, withProxy)).toBe(false)
  })
})

describe('register', () => {
  it('needs a bearer T3 accepts', async () => {
    const { call } = await setup()
    expect((await call('POST', '/g2/register')).status).toBe(401)
    expect((await call('POST', '/g2/register', { authorization: 'Bearer wrong-token' })).status).toBe(401)
    expect((await call('POST', '/g2/register', { authorization: `Basic ${PLUGIN_TOKEN}` })).status).toBe(401)
  })
  it('needs a bearer that may read the threads', async () => {
    const { call } = await setup()
    expect((await call('POST', '/g2/register', { authorization: `Bearer ${NARROW_TOKEN}` })).status).toBe(403)
  })
  it('says so when T3 cannot check it', async () => {
    const { call } = await setup(false)
    expect((await call('POST', '/g2/register', { authorization: `Bearer ${PLUGIN_TOKEN}` })).status).toBe(502)
  })
  it(`returns a new key, keeping only its hash and the newest ${MAX_KEYS}`, async () => {
    const { state, register } = await setup()
    const keys: string[] = []
    for (let i = 0; i <= MAX_KEYS; i++) keys.push(await register())
    expect(new Set(keys).size).toBe(keys.length)
    expect(loadKeyring(state).keys).toEqual(keys.slice(1).reverse().map(hashKey))
  })
  it('answers the WebView preflight, without credentials', async () => {
    const { call } = await setup()
    const res = await call('OPTIONS', '/g2/register', { origin: 'http://127.0.0.1:1234', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-headers')).toBe('authorization, content-type')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })
})

describe('widget', () => {
  it('asks you to open the app when the key is missing or unknown', async () => {
    const { call, register } = await setup()
    await register()
    for (const path of ['/g2/widget', `/g2/widget?key=${'A'.repeat(43)}`]) {
      const res = await call('GET', path)
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ ok: false, headline: 'Widget not linked' })
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
  })
  it('shows the threads with a valid key, and binds the recipient', async () => {
    const { fake, state, call, register } = await setup()
    fake.t3.shell.threads = [fakeThread('a', { status: 'running', activityRunStatus: 'running', title: 'Fix login', pendingRuntimeRequest: { id: 'q', kind: 'user_input', createdAt: '' } })]
    const key = await register()
    const res = await call('GET', `/g2/widget?key=${key}`, { 'x-evenhub-recipient-id': 'R1' })
    expect(res.body).toMatchObject({ ok: true, headline: '★ 1 needs you', needs: '★ Fix login · A question' })
    expect(loadKeyring(state).recipients).toEqual({ R1: hashKey(key) })
    // Older Even app builds name the glasses instead.
    await call('GET', `/g2/widget?key=${key}`, { 'x-evenhub-device-sn': 'SN1' })
    expect(Object.keys(loadKeyring(state).recipients).sort()).toEqual(['R1', 'SN1'])
  })
  it('renews its own token when T3 rejects it', async () => {
    const { fake, call, register } = await setup()
    fake.t3.accepted.delete('adapter-1')
    const res = await call('GET', `/g2/widget?key=${await register()}`)
    expect(res.body).toMatchObject({ ok: true, headline: 'All quiet' })
  })
  it('says T3 is offline, with the time, and logs it once', async () => {
    const { fake, call, register, lines } = await setup()
    const key = await register()
    await fake.close()
    for (let i = 0; i < 2; i++) expect((await call('GET', `/g2/widget?key=${key}`)).body).toMatchObject({ ok: true, headline: expect.stringMatching(/^T3 offline · as of \d\d:\d\d$/) })
    expect(lines.filter(l => l.startsWith('T3 unreachable'))).toHaveLength(1)
    expect(lines.at(-1)).toMatch(/^GET \/g2\/widget 200 \d+ms$/)
    expect(lines.join('\n')).not.toContain(key)
  })
})

describe('notify', () => {
  const NONE = { notification: { available: false } }
  const running = fakeThread('a', { status: 'running', activityRunStatus: 'running', title: 'Fix login' })
  it('only answers bound recipients', async () => {
    const { call } = await setup()
    expect((await call('POST', '/g2/notify', {}, { receivedIds: [] })).body).toEqual(NONE)
    expect((await call('POST', '/g2/notify', { 'x-evenhub-recipient-id': 'R1' }, { receivedIds: [] })).body).toEqual(NONE)
  })
  it('announces a finished run to a bound recipient until it is acknowledged', async () => {
    const { fake, call, register } = await setup()
    fake.t3.shell.threads = [running]
    const key = await register()
    await call('GET', `/g2/widget?key=${key}`, { 'x-evenhub-recipient-id': 'R1' })
    const poll = (receivedIds: string[]) => call('POST', '/g2/notify', { 'x-evenhub-recipient-id': 'R1', 'content-type': 'application/json' }, { receivedIds })
    expect((await poll([])).body).toEqual(NONE)
    fake.t3.shell.threads = [{ ...running, status: 'completed', activityRunStatus: null }]
    const res = await poll([])
    expect(res.body).toEqual({ notification: { available: true, id: 'done:a:run1', title: 'Done', description: 'Fix login' } })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await poll([])).body.notification.id).toBe('done:a:run1')
    expect((await poll(['done:a:run1'])).body).toEqual(NONE)
    // A bad body counts as no acknowledgements.
    expect((await call('POST', '/g2/notify', { 'x-evenhub-recipient-id': 'R1' }, 'not json')).body).toEqual(NONE)
  })
})

describe('interruption policy', () => {
  const running = fakeThread('a', { status: 'running', activityRunStatus: 'running', title: 'Fix login' })
  /** A stand-in for ContextOS's GET /api/policy/interrupt that answers by urgency. */
  async function startPolicy(answer: (urgency: string) => unknown) {
    const asked: string[] = []
    const server = createServer((req, res) => {
      const urgency = new URL(req.url ?? '/', 'http://p').searchParams.get('urgency') ?? ''
      asked.push(urgency)
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer(urgency)))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => new Promise(resolve => server.close(resolve)))
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/policy/interrupt`, asked }
  }
  async function finishedRun(extra: Partial<AdapterOptions>) {
    const { fake, call, register, lines } = await setup(true, extra)
    fake.t3.shell.threads = [running]
    const key = await register()
    await call('GET', `/g2/widget?key=${key}`, { 'x-evenhub-recipient-id': 'R1' })
    const poll = (receivedIds: string[] = []) => call('POST', '/g2/notify', { 'x-evenhub-recipient-id': 'R1', 'content-type': 'application/json' }, { receivedIds })
    await poll()
    fake.t3.shell.threads = [{ ...running, status: 'completed', activityRunStatus: null }]
    return { poll, lines }
  }
  it('holds a routine "done" while the policy says not now, then offers it again', async () => {
    let clock = 1_000_000
    let meeting = true
    const policy = await startPolicy(u => (u === 'normal' && meeting ? { allow: false, deferSec: 120, situation: 'IN_MEETING' } : { allow: true }))
    const { poll, lines } = await finishedRun({ policyUrl: policy.url, now: () => clock })
    expect((await poll()).body).toEqual({ notification: { available: false } })
    expect(policy.asked).toEqual(['normal'])
    expect(lines).toContain('holding normal alerts: IN_MEETING')
    // While held, polls don't ask the policy again.
    clock += 60_000
    expect((await poll()).body.notification.available).toBe(false)
    expect(policy.asked).toEqual(['normal'])
    // After the hold it asks again: still in the meeting, so held again; once out, offered.
    clock += 61_000
    expect((await poll()).body.notification.available).toBe(false)
    meeting = false
    clock += 121_000
    expect((await poll()).body.notification.id).toBe('done:a:run1')
    expect(policy.asked).toEqual(['normal', 'normal', 'normal'])
  })
  it('fails open when the policy is down or answers nonsense', async () => {
    for (const policyUrl of ['http://127.0.0.1:9/api/policy/interrupt', (await startPolicy(() => ({ allow: 'maybe' }))).url]) {
      const { poll } = await finishedRun({ policyUrl })
      expect((await poll()).body.notification.id).toBe('done:a:run1')
    }
  })
})

describe('summary', () => {
  it('gives this Mac the counts and what needs you', async () => {
    const { fake, call } = await setup()
    fake.t3.shell.threads = [fakeThread('a', { status: 'running', activityRunStatus: 'running', title: 'Fix login', pendingRuntimeRequest: { id: 'q', kind: 'user_input', createdAt: '' } })]
    const res = await call('GET', '/g2/summary')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ask: 1, needs: [{ title: 'Fix login', wants: 'A question' }] })
    expect(res.body.line).toContain('1 need')
  })
  it('is for this Mac only, never the reverse proxy', () => {
    for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(localPeer(ok)).toBe(true)
    for (const no of ['203.0.113.10', '::ffff:203.0.113.10', '198.51.100.20', undefined]) expect(localPeer(no)).toBe(false)
  })
})

describe('routes', () => {
  it('answers health without asking T3, and 404 elsewhere', async () => {
    const { fake, call } = await setup()
    expect((await call('GET', '/g2/health')).body).toEqual({ ok: true })
    expect(fake.t3.shellReads).toBe(0)
    expect((await call('GET', '/api/orchestration/shell')).status).toBe(404)
    expect((await call('GET', '/g2/register')).status).toBe(404)
  })
})
