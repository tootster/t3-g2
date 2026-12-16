import { describe, expect, it } from 'vitest'
import { SAFETY_PX, textWidth } from '../src/glasses/font'
import type { ShellSnapshot, ThreadShell } from '../src/t3/types'
import { FIELDS } from '../src/widget/manifest'
import { block, box, MAX_BYTES, offlineText, openThreads, unlinkedText, widgetText, type WidgetText } from './widget'

const NOW = Date.parse('2026-12-16T03:04:00Z')
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()
const thread = (id: string, over: Partial<ThreadShell> = {}): ThreadShell => ({
  id, projectId: 'p', title: `Thread ${id}`, status: 'completed', pinnedAt: null, createdAt: iso(86_400_000), updatedAt: iso(60_000),
  archivedAt: null, deletedAt: null, pendingRuntimeRequest: null, lineage: { relationshipToParent: null }, ...over,
})
const shell = (threads: ThreadShell[]): ShellSnapshot => ({ threads, projects: [{ id: 'p', title: 'App' }] })
const ask = (id: string, kind = 'user_input', over: Partial<ThreadShell> = {}) =>
  thread(id, { status: 'running', activityRunStatus: 'running', pendingRuntimeRequest: { id: `r-${id}`, kind, createdAt: iso(0) }, ...over })
const run = (id: string, minutes: number, over: Partial<ThreadShell> = {}) =>
  thread(id, { status: 'running', activityRunStatus: 'running', activityRunStartedAt: iso(minutes * 60_000), ...over })

const bytes = (text: string) => new TextEncoder().encode(text).length
const rows = (text: string) => text.split('\n')

/** Every container's text is within its width, its rows and the refresh byte limit. */
function expectFits(text: WidgetText) {
  for (const f of FIELDS) {
    const view = f.startsWith('wide') ? 'expanded' : 'card'
    const { width, rows: max } = box(view, f)
    expect(bytes(text[f])).toBeLessThanOrEqual(MAX_BYTES)
    expect(text[f].length).toBeGreaterThan(0)
    expect(rows(text[f]).length).toBeLessThanOrEqual(max)
    for (const line of rows(text[f])) expect(textWidth(line)).toBeLessThanOrEqual(width - SAFETY_PX)
  }
}

describe('widget boxes', () => {
  it('leaves 320 px in the card and 528 px expanded, with one headline row and four-row blocks', () => {
    expect(box('card', 'headline')).toEqual({ width: 320, rows: 1 })
    expect(box('expanded', 'wideHeadline')).toEqual({ width: 528, rows: 1 })
    expect(box('card', 'needs').rows).toBe(4)
    expect(box('expanded', 'wideRunning').rows).toBe(4)
    expect(box('card', 'asOf').rows).toBe(1)
  })
})

describe('widget text', () => {
  it('counts, lists what needs you and what is running, and says when', () => {
    const text = widgetText(shell([
      ask('a', 'user_input', { title: 'Fix login', pinnedAt: iso(0), pinOrderKey: 'a' }),
      ask('b', 'command', { title: 'Migrate billing' }),
      run('c', 12, { title: 'Release notes' }),
      thread('d', { title: 'Done already' }),
      run('sub', 1, { lineage: { relationshipToParent: 'subagent' } }),
      run('gone', 1, { archivedAt: iso(0) }),
    ]), NOW)
    expect(text.ok).toBe(true)
    expect(text.headline).toBe('★ 2 need you   ▶ 1 running')
    expect(rows(text.wideNeeds)).toEqual(['★ Fix login · A question', '★ Migrate billing · Run a command?'])
    expect(rows(text.needs)).toEqual(['★ Fix login · A question', '★ Migrate billing · Run a command?'])
    expect(text.running).toBe('▶ Release notes · 12m')
    expect(text.asOf).toMatch(/^as of \d\d:\d\d$/)
    expectFits(text)
  })
  it('says all is quiet with nothing to list', () => {
    const text = widgetText(shell([thread('a')]), NOW)
    expect(text.headline).toBe('All quiet')
    expect(text.needs).toBe(' ')
    expect(text.running).toBe(' ')
    expectFits(text)
  })
  it('cuts long titles to each width, the expanded view keeping more', () => {
    const title = 'Rewrite the whole onboarding flow so new users reach their first thread in under a minute'
    const text = widgetText(shell([ask('a', 'file-change', { title })]), NOW)
    expect(text.needs).toMatch(/^★ Rewrite the .*…/)
    expect(text.wideNeeds.length).toBeGreaterThan(text.needs.length)
    expectFits(text)
  })
  it('shows as many rows as fit, then how many more', () => {
    const text = widgetText(shell(Array.from({ length: 9 }, (_, i) => run(`r${i}`, i))), NOW)
    expect(rows(text.running)).toHaveLength(4)
    expect(rows(text.running).at(-1)).toBe('+6 more')
    expectFits(text)
  })
  it('stays within 512 bytes with wide, multi-byte titles', () => {
    const title = '·'.repeat(200)
    const text = widgetText(shell(Array.from({ length: 12 }, (_, i) => ask(`a${i}`, 'permission', { title: `${i}${title}` }))), NOW)
    expectFits(text)
    expect(block(Array.from({ length: 8 }, () => '·'.repeat(400)), 8, 2000).length).toBeGreaterThan(0)
    expect(bytes(block(Array.from({ length: 8 }, () => '·'.repeat(400)), 8, 2000))).toBeLessThanOrEqual(MAX_BYTES)
  })
  it('lists pinned threads first, in pin order, then the rest newest first', () => {
    const order = openThreads(shell([
      thread('old', { updatedAt: iso(9_000) }), thread('new', { updatedAt: iso(1_000) }),
      thread('p2', { pinnedAt: iso(0), pinOrderKey: 'b' }), thread('p1', { pinnedAt: iso(0), pinOrderKey: 'a' }),
    ]), NOW).map(o => o.thread.id)
    expect(order).toEqual(['p1', 'p2', 'new', 'old'])
  })
  it('says T3 is offline, and how to link a widget whose key is unknown', () => {
    const offline = offlineText(NOW)
    expect(offline.ok).toBe(true)
    expect(offline.headline).toMatch(/^T3 offline · as of \d\d:\d\d$/)
    expectFits(offline)
    const unlinked = unlinkedText()
    expect(unlinked.ok).toBe(false)
    expect(unlinked.needs).toContain('Open T3 Code on your')
    expectFits(unlinked)
  })
  it('shows Takashi-style AI Usage Meter rows alongside active threads when limits are provided', () => {
    const atIso = (mins: number) => new Date(NOW + mins * 60_000).toISOString()
    const limits = [
      {
        key: 'p/a', driver: 'claudeAgent', provider: 'Claude', name: 'a', email: null, plan: null, source: null, machineId: 'm', workspaceId: null, credits: 0, reset: null, unavailable: null,
        windows: [
          { id: 'five_hour', kind: 'session', label: 'Session', usedPercent: 42, resetsAt: atIso(133), windowDurationMins: 300 },
          { id: 'seven_day', kind: 'weekly', label: 'Weekly', usedPercent: 18, resetsAt: atIso(4560), windowDurationMins: 10080 },
        ],
      },
      {
        key: 'p/g', driver: 'antigravity', provider: 'Antigravity', name: 'Antigravity', email: null, plan: null, source: null, machineId: 'm', workspaceId: null, credits: 0, reset: null, unavailable: null,
        windows: [
          { id: 'gemini-5h', kind: 'session', label: 'Gemini Models · 5-hour', usedPercent: 14, resetsAt: atIso(69), windowDurationMins: 300 },
          { id: 'gemini-weekly', kind: 'weekly', label: 'Gemini Models · Weekly', usedPercent: 51, resetsAt: atIso(5340), windowDurationMins: 10080 },
        ],
      },
    ]
    const text = widgetText(shell([ask('a', 'command', { title: 'Migrate billing' }), run('b', 4, { title: 'Checkout tests' })]), NOW, limits)
    expect(text.needs).toContain('Migrate billing')
    expect(text.needs).toContain('Checkout tests')
    expect(text.running).toContain('Claude')
    expect(text.running).toContain('5h 42% 2h13m')
    expect(text.running).toContain('Gemini')
    expect(text.wideRunning).toContain('7d 18% 3d4h')
    expectFits(text)
  })
})
