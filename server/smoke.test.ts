import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ISSUE_ARGS } from './credential'
import { fakeThread, PLUGIN_TOKEN, startFakeT3 } from './fake-t3'

/** The bundled adapter, as the LaunchAgent runs it: plain Node, no node_modules, a fake T3 and a fake CLI. */

const BUNDLE = resolve('dist-server/t3-g2-adapter.mjs')
const ADAPTER_TOKEN = 'adapter-token-0123456789abcdef'
const dir = mkdtempSync(join(tmpdir(), 't3-g2-smoke-'))
const cli = join(dir, 't3')
const state = join(dir, 'state')
let fake: Awaited<ReturnType<typeof startFakeT3>>
let child: ChildProcess
let output = ''
let base = ''

const freePort = () => new Promise<number>(done => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => done(port))
  })
})

beforeAll(async () => {
  execFileSync('npm', ['run', '-s', 'build:adapter'], { stdio: 'inherit' })
  writeFileSync(cli, `#!/bin/sh\nprintf '%s\\n' "$@" > '${dir}/args'\necho ${ADAPTER_TOKEN}\n`)
  chmodSync(cli, 0o755)
  fake = await startFakeT3([ADAPTER_TOKEN])
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, [BUNDLE], {
    cwd: dir,
    env: { PATH: process.env.PATH, PORT: String(port), T3_ORIGIN: fake.origin, T3_CLI: cli, T3_G2_STATE: state },
  })
  child.stdout?.on('data', chunk => { output += chunk })
  child.stderr?.on('data', chunk => { output += chunk })
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/g2/health`).then(r => r.ok, () => false)) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`adapter did not start:\n${output}`)
}, 60_000)

afterAll(async () => {
  child?.kill()
  await fake?.close()
})

const post = (path: string, headers: Record<string, string>, body?: unknown) =>
  fetch(base + path, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }).then(r => r.json())

describe('bundled adapter', () => {
  it('registers, serves the widget, and notifies', async () => {
    const running = fakeThread('a', { status: 'running', activityRunStatus: 'running', title: 'Ship the widget', activityRunStartedAt: new Date().toISOString() })
    fake.t3.shell.threads = [running]

    const { key } = await post('/g2/register', { authorization: `Bearer ${PLUGIN_TOKEN}` })
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const widget = await fetch(`${base}/g2/widget?key=${key}`, { headers: { 'x-evenhub-recipient-id': 'R1' } }).then(r => r.json())
    expect(widget).toMatchObject({ ok: true, headline: '▶ 1 running', running: '▶ Ship the widget · now' })

    const poll = (receivedIds: string[]) => post('/g2/notify', { 'x-evenhub-recipient-id': 'R1', 'content-type': 'application/json' }, { receivedIds })
    expect(await poll([])).toEqual({ notification: { available: false } })
    fake.t3.shell.threads = [{ ...running, activityRunStatus: null, pendingRuntimeRequest: { id: 'q1', kind: 'command', createdAt: '' } }]
    expect(await poll([])).toEqual({ notification: { available: true, id: 'req:a:q1', title: 'Needs you', description: 'Ship the widget' } })
    fake.t3.shell.threads = [{ ...running, status: 'failed', activityRunStatus: null, latestRunId: 'run2' }]
    expect(await poll(['req:a:q1'])).toEqual({ notification: { available: true, id: 'fail:a:run2', title: 'Failed', description: 'Ship the widget' } })
    expect(await post('/g2/notify', { 'x-evenhub-recipient-id': 'stranger' }, { receivedIds: [] })).toEqual({ notification: { available: false } })
  })

  it('got its own token from the CLI, kept it private, and logged no secret', () => {
    expect(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')).toEqual(ISSUE_ARGS)
    expect(statSync(state).mode & 0o777).toBe(0o700)
    expect(statSync(join(state, 'credential.json')).mode & 0o777).toBe(0o600)
    expect(statSync(join(state, 'widget.json')).mode & 0o777).toBe(0o600)
    expect(output).toMatch(/POST \/g2\/register 200 \d+ms/)
    expect(output).toMatch(/GET \/g2\/widget 200 \d+ms/)
    expect(output).not.toContain('key=')
    expect(output).not.toContain(ADAPTER_TOKEN)
    expect(output).not.toContain(PLUGIN_TOKEN)
  })
})
