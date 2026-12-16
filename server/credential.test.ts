import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Credentials, needsRenewal, RENEW_BEFORE_MS, RETRY_MS, TOKEN_TTL_MS } from './credential'
import { StateDir } from './state'

const DAY = 86_400_000
const tempState = () => new StateDir(mkdtempSync(join(tmpdir(), 't3-g2-cred-')))
/** Lets a renewal started in the background finish. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

/** Credentials over a fake CLI that hands out numbered tokens (or fails when told to), and a clock we move. */
function setup(state = tempState()) {
  const clock = { now: 1_000 * DAY }
  const cli = { fails: false, runs: 0 }
  const creds = new Credentials(state, async () => {
    cli.runs++
    if (cli.fails) throw new Error("T3's CLI failed (1)")
    return `token-${String(cli.runs).padStart(16, '0')}`
  }, () => clock.now)
  return { creds, clock, state, cli }
}

describe('token renewal', () => {
  it('renews with fewer than three of its thirty days left', () => {
    const issuedAt = 0
    expect(TOKEN_TTL_MS).toBe(30 * DAY)
    expect(RENEW_BEFORE_MS).toBe(3 * DAY)
    expect(needsRenewal(null, 0)).toBe(true)
    expect(needsRenewal({ token: 't', issuedAt }, 27 * DAY - 1)).toBe(false)
    expect(needsRenewal({ token: 't', issuedAt }, 27 * DAY)).toBe(true)
  })
  it('issues on first use, then reuses the stored token until it is due', async () => {
    const { creds, clock, state, cli } = setup()
    const first = await creds.token()
    expect(await creds.token()).toBe(first)
    expect(cli.runs).toBe(1)
    expect(statSync(join(state.dir, 'credential.json')).mode & 0o777).toBe(0o600)
    // A restart reads it back.
    expect(await setup(state).creds.token()).toBe(first)
    // Due: the old token serves while the CLI issues the next.
    clock.now += 27 * DAY
    expect(await creds.token()).toBe(first)
    await settle()
    expect(cli.runs).toBe(2)
    expect(await creds.token()).not.toBe(first)
  })
  it('keeps a due token while the CLI fails, asks again only after a while, and has none once it runs out', async () => {
    const { creds, clock, cli } = setup()
    const first = await creds.token()
    cli.fails = true
    clock.now += 28 * DAY
    for (let i = 0; i < 3; i++) expect(await creds.token()).toBe(first)
    await settle()
    expect(cli.runs).toBe(2)
    clock.now += RETRY_MS
    expect(await creds.token()).toBe(first)
    await settle()
    expect(cli.runs).toBe(3)
    clock.now += 2 * DAY
    await expect(creds.token()).rejects.toThrow()
  })
  it('asks the CLI once for concurrent callers', async () => {
    const { creds, cli } = setup()
    const tokens = await Promise.all([creds.token(), creds.token(), creds.token()])
    expect(new Set(tokens).size).toBe(1)
    expect(cli.runs).toBe(1)
  })
  it('renews after a 401, once, and not again for a few minutes', async () => {
    const { creds, clock, cli } = setup()
    const first = await creds.token()
    clock.now += DAY
    const second = await creds.rejected(first)
    expect(second).not.toBe(first)
    // Another request that failed with the old token gets the new one without a second renewal.
    expect(await creds.rejected(first)).toBe(second)
    await expect(creds.rejected(second)).rejects.toThrow()
    expect(cli.runs).toBe(2)
    clock.now += RETRY_MS
    expect(await creds.rejected(second)).not.toBe(second)
  })
  it('waits longer each time T3 rejects a token it was just given', async () => {
    const { creds, clock, cli } = setup()
    let token = await creds.token()
    const gaps: number[] = []
    let last = clock.now
    // T3 rejects every token, and a request comes every minute.
    while (cli.runs < 6) {
      const runs = cli.runs
      token = await creds.rejected(token).catch(() => token)
      if (cli.runs > runs) { gaps.push((clock.now - last) / RETRY_MS); last = clock.now }
      clock.now += 60_000
    }
    expect(gaps).toEqual([0, 1, 2, 4, 8])
  })
  it('keeps no token when the CLI fails, and does not run it on every request', async () => {
    const { creds, cli } = setup()
    cli.fails = true
    await expect(creds.token()).rejects.toThrow("T3's CLI failed")
    await expect(creds.token()).rejects.toThrow()
    expect(cli.runs).toBe(1)
  })
})
