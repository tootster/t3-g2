import { describe, expect, it } from 'vitest'
import type { ThreadShell } from '../src/t3/types'
import { EXPIRE_MS, Notifier } from './notify'

const NOW = Date.parse('2026-12-16T03:00:00Z')
const thread = (id: string, over: Partial<ThreadShell> = {}): ThreadShell => ({
  id, projectId: 'p', title: `Thread ${id}`, status: 'completed', pinnedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z',
  archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: { relationshipToParent: null }, latestRunId: 'run1', ...over,
})
const busy = (id: string, over: Partial<ThreadShell> = {}) => thread(id, { status: 'running', activityRunStatus: 'running', ...over })
const asking = (id: string, request: string, kind = 'user_input') => busy(id, { pendingRuntimeRequest: { id: request, kind, createdAt: '2026-12-16T00:00:00Z' } })

/** A notifier that has seen `first`, with one bound recipient. */
function seen(first: ThreadShell[], at = NOW) {
  const n = new Notifier()
  n.observe(first, ['R'], at)
  return n
}
const ids = (n: Notifier, received: string[] = [], at = NOW) => {
  const out: string[] = []
  for (let e = n.next('R', received, at); e; e = n.next('R', [...received, ...out, e.id], at)) out.push(e.id)
  return out
}

describe('notify', () => {
  it('announces nothing on the first look', () => {
    const n = seen([asking('a', 'q1'), thread('b', { status: 'failed' })])
    expect(n.next('R', [], NOW)).toBeNull()
  })
  it('announces a new request, but not a provider sign-in refresh', () => {
    const n = seen([busy('a'), busy('b')])
    n.observe([asking('a', 'q1'), asking('b', 'q2', 'auth_refresh')], ['R'], NOW)
    expect(n.next('R', [], NOW)).toMatchObject({ id: 'req:a:q1', kind: 'req', description: 'Thread a' })
    expect(ids(n)).toEqual(['req:a:q1'])
  })
  it('announces a request on a thread it had not seen', () => {
    const n = seen([])
    n.observe([asking('new', 'q1')], ['R'], NOW)
    expect(ids(n)).toEqual(['req:new:q1'])
  })
  it('announces runs that finish or fail, once each', () => {
    const n = seen([busy('a'), busy('b'), thread('c')])
    const after = [thread('a', { latestRunId: 'run1' }), thread('b', { status: 'failed', latestRunId: 'run1' }), thread('c', { latestRunId: 'run2' })]
    n.observe(after, ['R'], NOW)
    n.observe(after, ['R'], NOW)
    expect(ids(n)).toEqual(['done:a:run1', 'fail:b:run1', 'done:c:run2'])
  })
  it('stays quiet for threads first seen finished, background wakes, stops, and runs that end asking', () => {
    const n = seen([busy('wake'), busy('stop'), busy('ask')])
    n.observe([
      thread('fresh'), thread('wake', { latestRunBackgroundWake: true }), thread('stop', { status: 'interrupted' }),
      thread('ask', { pendingRuntimeRequest: { id: 'q9', kind: 'command', createdAt: '' } }),
    ], ['R'], NOW)
    expect(ids(n)).toEqual(['req:ask:q9'])
  })
  it('ignores subagents, archived and snoozed threads', () => {
    const n = seen([busy('sub', { lineage: { relationshipToParent: 'subagent' } }), busy('arch'), busy('snooze')])
    n.observe([
      thread('sub', { lineage: { relationshipToParent: 'subagent' } }), thread('arch', { archivedAt: '2026-12-16T00:00:00Z' }),
      thread('snooze', { snoozedUntil: '2027-01-01T00:00:00Z' }),
    ], ['R'], NOW)
    expect(n.next('R', [], NOW)).toBeNull()
  })
  it('returns the oldest event until it is acknowledged', () => {
    const n = seen([busy('a'), busy('b')])
    n.observe([thread('a'), busy('b')], ['R'], NOW)
    n.observe([thread('a'), thread('b')], ['R'], NOW + 1000)
    expect(n.next('R', [], NOW)?.id).toBe('done:a:run1')
    expect(n.next('R', [], NOW)?.id).toBe('done:a:run1')
    expect(n.next('R', ['done:a:run1', 'unknown'], NOW)?.id).toBe('done:b:run1')
    expect(n.next('R', ['done:a:run1'], NOW)?.id).toBe('done:b:run1')
    expect(n.next('R', ['done:b:run1'], NOW)).toBeNull()
  })
  it('drops a request once it is answered', () => {
    const n = seen([busy('a')])
    n.observe([asking('a', 'q1')], ['R'], NOW)
    n.observe([busy('a')], ['R'], NOW)
    expect(n.next('R', [], NOW)).toBeNull()
  })
  it('expires events after 30 minutes', () => {
    const n = seen([busy('a')])
    n.observe([thread('a')], ['R'], NOW)
    expect(n.next('R', [], NOW + EXPIRE_MS - 1)?.id).toBe('done:a:run1')
    expect(n.next('R', [], NOW + EXPIRE_MS)).toBeNull()
  })
  it('queues for each bound recipient separately, and forgets unbound ones', () => {
    const n = new Notifier()
    n.observe([busy('a'), busy('b')], ['R', 'S'], NOW)
    n.observe([thread('a'), busy('b')], ['R', 'S'], NOW)
    expect(n.next('R', ['done:a:run1'], NOW)).toBeNull()
    expect(n.next('S', [], NOW)?.id).toBe('done:a:run1')
    n.observe([thread('a'), thread('b')], ['R'], NOW)
    expect(n.next('R', [], NOW)?.id).toBe('done:b:run1')
    expect(n.next('S', [], NOW)).toBeNull()
  })
  it('keeps descriptions non-blank and within the glasses limit', () => {
    const n = seen([busy('a'), busy('b')])
    n.observe([thread('a', { title: '  ' }), thread('b', { title: 'x'.repeat(5000) })], ['R'], NOW)
    expect(n.next('R', [], NOW)?.description).toBe('Untitled thread')
    expect(n.next('R', ['done:a:run1'], NOW)?.description).toHaveLength(1000)
  })
})
