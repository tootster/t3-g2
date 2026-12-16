import { describe, expect, it } from 'vitest'
import { glance, glanceText, MARK, markFor } from './glance'
import { textWidth } from './glasses/font'
import type { PinnedThread } from './t3/types'

const thread = (over: Partial<PinnedThread> = {}): PinnedThread => ({
  machineId: 'm', machineLabel: 'Mac', id: 'a', title: 'Fix login', project: 'app', status: 'completed',
  needsInput: false, updatedAt: '2026-01-01T00:00:00Z', runStartedAt: null, ...over,
})

describe('marks', () => {
  it('ranks needs-you over running over the rest', () => {
    expect(markFor('running', true, false)).toBe('ask')
    expect(markFor('running', false, true)).toBe('run')
    expect(markFor('completed', false, true)).toBe('new')
    expect(markFor('completed', false, false)).toBe('done')
    expect(markFor('failed', false, false)).toBe('fail')
    expect(markFor('cancelled', false, false)).toBe('stop')
  })
  it('gives each mark one meaning, and settled threads a blank as wide as a mark', () => {
    expect([MARK.ask, MARK.run, MARK.new, MARK.fail]).toEqual(['★', '▶', '●', '■'])
    expect([MARK.done, MARK.idle, MARK.stop].every(m => m === '    ')).toBe(true)
    expect(textWidth(MARK.done)).toBe(textWidth(MARK.ask))
  })
})

describe('glance', () => {
  const threads = [
    thread({ id: 'a', needsInput: true }), thread({ id: 'b', status: 'waiting' }),
    thread({ id: 'c', status: 'running' }), thread({ id: 'd', status: 'failed' }),
    thread({ id: 'e' }), thread({ id: 'f' }), thread({ id: 'g', status: 'cancelled' }),
  ]
  it('counts each thread once, by its mark', () => {
    expect(glance(threads, t => t.id === 'e' || t.id === 'a')).toEqual({ ask: 2, run: 1, fresh: 1, failed: 1 })
    expect(glance(threads)).toEqual({ ask: 2, run: 1, fresh: 0, failed: 1 })
    expect(glance([])).toEqual({ ask: 0, run: 0, fresh: 0, failed: 0 })
  })
  it('reads as one line, leaving out what is zero', () => {
    expect(glanceText({ ask: 2, run: 1, fresh: 6, failed: 0 })).toBe('★ 2 need you   ▶ 1 running   ● 6 new')
    expect(glanceText({ ask: 1, run: 0, fresh: 0, failed: 1 })).toBe('★ 1 needs you   ■ 1 failed')
    expect(glanceText({ ask: 0, run: 0, fresh: 0, failed: 0 })).toBe('All quiet')
  })
  it('fits a width by narrowing the gaps, then leaving out the words after the other marks', () => {
    const g = { ask: 2, run: 1, fresh: 6, failed: 3 }
    expect(glanceText(g, 576)).toBe(glanceText(g))
    expect(glanceText(g, 440)).toBe('★ 2 need you  ▶ 1 running  ● 6 new  ■ 3 failed')
    expect(glanceText(g, 400)).toBe('★ 2 need you  ▶ 1 running  ● 6 new  ■ 3')
    expect(glanceText(g, 300)).toBe('★ 2 need you  ▶ 1  ● 6  ■ 3')
    const cut = glanceText(g, 150)
    expect(cut).toMatch(/^★ 2 need you.*…$/)
    expect(textWidth(cut)).toBeLessThanOrEqual(150)
    expect(glanceText({ ask: 0, run: 3, fresh: 0, failed: 0 }, 60)).toMatch(/^▶ 3/)
  })
})
