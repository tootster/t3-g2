import { describe, expect, it } from 'vitest'
import { readScheduled } from './insights'
import type { Session } from './session'

const session: Session = { origin: 'https://t3.test', accessToken: 'tok', expiresAt: Infinity, scope: 'orchestration:read' }

/** A socket that answers the first request with `values` as one chunk. */
class FakeSocket {
  static last: FakeSocket
  sent: Array<{ _tag: string; id?: string; tag?: string; payload?: unknown }> = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  static values: unknown[] = []
  constructor(readonly url: string) {
    FakeSocket.last = this
    queueMicrotask(() => this.onopen?.())
  }
  send(raw: string) {
    const frame = JSON.parse(raw)
    this.sent.push(frame)
    if (frame._tag === 'Request') queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ _tag: 'Chunk', requestId: frame.id, values: FakeSocket.values }) }))
  }
  close() { this.closed = true }
}

const net = {
  fetch: async () => new Response(JSON.stringify({ ticket: 'ticket' })),
  WebSocket: FakeSocket,
  inEven: false,
} as never

describe('readScheduled', () => {
  it('takes the whole list from the first item of the task stream, sorted, then hangs up', async () => {
    FakeSocket.values = [
      { tasks: [
        { id: 'late', title: 'Weekly report', enabled: true, nextRunAt: '2026-12-20T09:00:00Z', lastRunAt: null, lastRunStatus: 'never' },
        { id: 'off', title: 'Paused one', enabled: false, nextRunAt: null, lastRunAt: '2026-12-01T09:00:00Z', lastRunStatus: 'failed' },
        { id: 'soon', title: 'Nightly bump', enabled: true, nextRunAt: '2026-12-17T02:00:00Z', lastRunAt: null, lastRunStatus: 'succeeded' },
      ], timeZone: 'Europe/London' },
      { tasks: [] },
    ]
    const tasks = await readScheduled(net, session)
    expect(tasks.map(t => t.id)).toEqual(['soon', 'late', 'off'])
    expect(tasks[2]).toEqual({ id: 'off', title: 'Paused one', enabled: false, nextRunAt: null, lastRunAt: '2026-12-01T09:00:00Z', lastRunStatus: 'failed' })
    expect(FakeSocket.last.sent[0]).toMatchObject({ _tag: 'Request', tag: 'scheduledTasks.subscribe', payload: {} })
    expect(FakeSocket.last.closed).toBe(true)
  })
})
