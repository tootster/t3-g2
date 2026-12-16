import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAdapter, parsePeers } from './adapter'
import { Credentials, issueToken } from './credential'
import { StateDir } from './state'

/**
 * The t3-g2 adapter: serves the Even app's Dashboard widget and glasses notifications from your T3
 * server's thread list. Runs next to T3 (scripts/install-adapter-mac.sh on macOS). Settings:
 *   PORT                  where to listen (8796)
 *   T3_ORIGIN             local T3 server (http://127.0.0.1:3773)
 *   T3_CLI                T3's CLI, which issues the adapter's read-only token (~/.t3/bin/t3)
 *   T3_G2_STATE           the adapter's state folder (~/Library/Application Support/t3-g2-adapter)
 *   ALLOWED_PEERS         optional comma-separated reverse-proxy IPs allowed to reach /g2/*
 *                         (loopback 127.0.0.1 and ::1 are always allowed)
 *   INTERRUPT_POLICY_URL  asked before each glasses notification; fails open
 *                         (http://127.0.0.1:8787/api/policy/interrupt, ContextOS's; empty turns it off)
 */

const env = process.env
const port = Number(env.PORT || 8796)
const t3Origin = (env.T3_ORIGIN || 'http://127.0.0.1:3773').replace(/\/+$/, '')
const cli = env.T3_CLI || join(homedir(), '.t3/bin/t3')
const state = new StateDir(env.T3_G2_STATE || join(homedir(), 'Library/Application Support/t3-g2-adapter'))
const allowedPeers = parsePeers(env.ALLOWED_PEERS)

const policyUrl = env.INTERRUPT_POLICY_URL ?? 'http://127.0.0.1:8787/api/policy/interrupt'

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`)
const issue = () => issueToken(cli).catch((error: unknown) => {
  log(`T3 token: ${error instanceof Error ? error.message : 'unknown error'}`)
  throw error
})
const credentials = new Credentials(state, issue)

/** Renews the token when it gets within three days of running out (a failure is logged by `issue`). */
const keepToken = () => credentials.token().catch(() => {})

createServer(createAdapter({ t3Origin, state, credentials, log, policyUrl: policyUrl || null, allowedPeers }))
  .listen(port, '0.0.0.0', () => log(`listening on ${port}, T3 at ${t3Origin}, peers=${allowedPeers.size}${policyUrl ? `, policy=${policyUrl}` : ''}`))
void keepToken()
setInterval(keepToken, 60 * 60_000)
