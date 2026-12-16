import { execFile } from 'node:child_process'
import type { StateDir } from './state'

/**
 * The adapter's own read-only T3 bearer, issued by T3's CLI on this Mac and renewed before it runs
 * out. Kept in the state folder; never logged.
 */

const DAY = 86_400_000
export const TOKEN_TTL_MS = 30 * DAY
export const RENEW_BEFORE_MS = 3 * DAY
/** After the CLI fails, or T3 rejects the token, wait at least this long before asking the CLI again. */
export const RETRY_MS = 5 * 60_000

export const ISSUE_ARGS = ['auth', 'session', 'issue', '--scope', 'orchestration:read', '--ttl', '30d', '--label', 't3-g2-adapter', '--token-only']

export interface Credential { token: string; issuedAt: number }

export const needsRenewal = (c: Credential | null, now: number) => !c || now >= c.issuedAt + TOKEN_TTL_MS - RENEW_BEFORE_MS

/** Runs `t3 auth session issue`, which prints only the token. */
export function issueToken(cli: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cli, ISSUE_ARGS, { timeout: 60_000 }, (error, stdout) => {
      const token = String(stdout).trim()
      if (error) reject(new Error(`T3's CLI failed (${(error as { code?: unknown }).code ?? error.name})`))
      else if (!/^\S{16,}$/.test(token)) reject(new Error("T3's CLI printed no token"))
      else resolve(token)
    })
  })
}

const FILE = 'credential.json'

function stored(raw: unknown): Credential | null {
  const c = raw as Partial<Credential> | null
  return c && typeof c.token === 'string' && c.token && typeof c.issuedAt === 'number' ? { token: c.token, issuedAt: c.issuedAt } : null
}

export class Credentials {
  private current: Credential | null
  private pending: Promise<string> | null = null
  private failedAt = -Infinity
  private rejectedAt = -Infinity
  private rejectWait = RETRY_MS
  /** The token issued because T3 rejected the one before. */
  private reissued: string | null = null

  constructor(
    private readonly state: StateDir,
    private readonly issue: () => Promise<string>,
    private readonly now: () => number = Date.now,
  ) {
    this.current = stored(state.read(FILE))
  }

  /**
   * A token that still works. One with fewer than three days left keeps serving while the CLI issues
   * the next (and if the CLI fails, until it runs out), so a request never waits on the CLI for it.
   */
  token(): Promise<string> {
    const c = this.current
    if (!c || this.now() >= c.issuedAt + TOKEN_TTL_MS) return this.renew()
    if (needsRenewal(c, this.now())) this.renew().catch(() => { /* logged by `issue` */ })
    return Promise.resolve(c.token)
  }

  /** T3 answered 401 to `token`: issue a new one, unless that already happened or was tried moments ago. */
  rejected(token: string): Promise<string> {
    const c = this.current
    if (c && c.token !== token) return Promise.resolve(c.token)
    if (this.now() - this.rejectedAt < this.rejectWait) return Promise.reject(new Error('T3 rejected the adapter token'))
    // T3 rejecting the token issued at its last rejection points at a setup problem (T3_ORIGIN and T3_CLI
    // on different servers?): wait twice as long each time, up to a day, rather than fill T3 with sessions.
    this.rejectWait = token === this.reissued ? Math.min(this.rejectWait * 2, DAY) : RETRY_MS
    this.rejectedAt = this.now()
    return this.renew().then(next => (this.reissued = next))
  }

  /** Asks the CLI, once at a time, and not again for a few minutes after it fails. */
  private renew(): Promise<string> {
    if (this.now() - this.failedAt < RETRY_MS) return Promise.reject(new Error("T3's CLI failed moments ago"))
    this.pending ??= this.issue()
      .then(token => {
        this.current = { token, issuedAt: this.now() }
        this.state.write(FILE, this.current)
        return token
      })
      .catch((error: unknown) => {
        this.failedAt = this.now()
        throw error
      })
      .finally(() => { this.pending = null })
    return this.pending
  }
}
