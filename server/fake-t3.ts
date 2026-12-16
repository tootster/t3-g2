import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ShellSnapshot, ThreadShell } from '../src/t3/types'

/** For tests: a stand-in T3 server with the two routes the adapter uses, on a random local port. */

export const PLUGIN_TOKEN = 'plugin-token-0123456789'
/** A bearer T3 accepts, but without orchestration:read. */
export const NARROW_TOKEN = 'narrow-token-0123456789'

export const fakeThread = (id: string, over: Partial<ThreadShell> = {}): ThreadShell => ({
  id, projectId: 'p', title: `Thread ${id}`, status: 'completed', pinnedAt: null, createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-16T00:00:00Z', archivedAt: null, deletedAt: null, pendingRuntimeRequest: null,
  lineage: { relationshipToParent: null }, latestRunId: 'run1', ...over,
})

export async function startFakeT3(adapterTokens: string[]) {
  const t3 = {
    shell: { threads: [], projects: [{ id: 'p', title: 'App' }] } as ShellSnapshot,
    /** Bearers T3 accepts for the shell; the plugin's own bearers are checked by /api/auth/session. */
    accepted: new Set(adapterTokens),
    shellReads: 0,
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://t3')
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (url.pathname === '/api/auth/session') {
      if (bearer === PLUGIN_TOKEN) return json(200, { authenticated: true, scopes: ['orchestration:read', 'orchestration:operate'], permissions: ['orchestration:read', 'orchestration:operate', 'diagnostics:read'] })
      if (bearer === NARROW_TOKEN) return json(200, { authenticated: true, scopes: [], permissions: ['diagnostics:read'] })
      return json(200, { authenticated: false })
    }
    if (url.pathname === '/api/orchestration/shell') {
      t3.shellReads++
      if (url.search !== '?omitIdleSubagents=1&omitOlderSettled=1' || req.headers['x-t3-orchestration-protocol'] !== '2') return json(400, {})
      return t3.accepted.has(bearer) ? json(200, t3.shell) : json(401, {})
    }
    json(404, {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { t3, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }) }
}
