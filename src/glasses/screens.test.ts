import { describe, expect, it } from 'vitest'
import { byteLength, SAFETY_PX, textWidth } from './font'
import {
  alignRight, approvalView, attentionFirst, chatLines, choiceLayers, choiceStart, CLOCK_W, DONE_KEY, formatClock, FULL_W, headerSide,
  historyLines, levelGlyph, listDetail, listLabel, listWindow, MAX_MESSAGES, MORE_KEY, NEW_ITEM, questionView, rowY, RULE, SCROLL_TEXT_W, SEP_KEY,
  spinner, tailFollowText, threadItem, threadItems, threadMetaLine, thumb, titleBadge, titleWithDetail, type ListItem,
} from './screens'
import type { PinnedThread, ThreadMessage } from '../t3/types'

const thread = (over: Partial<PinnedThread> = {}): PinnedThread => ({
  machineId: 'm', machineLabel: 'Mac', id: 'a', title: 'Fix login', project: 'app', status: 'completed',
  needsInput: false, updatedAt: '2026-01-01T00:00:00Z', runStartedAt: null, ...over,
})
const msg = (role: string, text: string, streaming = false): ThreadMessage => ({ id: text, role, text, streaming, createdAt: '' })
const NOW = Date.parse('2026-01-01T01:00:00Z')
const texts = (lines: Array<{ text: string }>) => lines.map(l => l.text)

describe('geometry', () => {
  it('fits 10 rows of 27 px inside 288 px', () => {
    expect(rowY(10)).toBeLessThanOrEqual(288)
  })
})

describe('header', () => {
  const at = (h: number, m: number) => new Date(2026, 9, 27, h, m)
  it('shows the time in 24 hours, or not at all', () => {
    expect(formatClock(at(17, 42), '24h')).toBe('17:42')
    expect(formatClock(at(0, 7), '24h')).toBe('00:07')
    expect(formatClock(at(15, 5), 'off')).toBe('')
  })
  it('names the page beside the time, in room that does not change as the minutes tick', () => {
    const a = headerSide('Dashboard', '17:42')
    expect(a.text.trimStart()).toBe('Dashboard  17:42')
    expect(headerSide('Dashboard', '00:00').widthPx).toBe(a.widthPx)
    expect(textWidth(a.text)).toBeLessThanOrEqual(a.widthPx - SAFETY_PX)
    for (let h = 0; h < 24; h++) for (const m of [0, 8, 41, 59]) expect(textWidth(formatClock(at(h, m), '24h')) + SAFETY_PX).toBeLessThanOrEqual(CLOCK_W)
  })
  it('cuts a long page name rather than the summary beside it', () => {
    expect(headerSide('My open pull requests and their CI runs', '17:42').widthPx).toBeLessThan(260)
    expect(headerSide('Usage', '').text.trimStart()).toBe('Usage')
  })
  it('right-aligns with spaces', () => {
    const padded = alignRight('12h', 80)
    expect(padded.trimStart()).toBe('12h')
    expect(textWidth(padded)).toBeLessThanOrEqual(80 - SAFETY_PX)
    expect(textWidth(padded)).toBeGreaterThan(80 - SAFETY_PX - 6)
  })
})

describe('native list items', () => {
  const minsAgo = (n: number) => new Date(NOW - n * 60_000).toISOString()
  it('shows how long a thread has waited for you, and no timer that would freeze on a running one', () => {
    expect(threadItem(thread({ title: 'Migrate billing to v2 API', needsInput: true, updatedAt: minsAgo(4) }), false, NOW).label).toBe('★ Migrate billing to v2 API  4m')
    expect(threadItem(thread({ title: 'Fix flaky test', status: 'running', runStartedAt: minsAgo(3) }), false, NOW).label).toBe('▶ Fix flaky test')
    expect(threadItem(thread({ title: 'Release notes', updatedAt: minsAgo(25) }), true, NOW).label).toBe('● Release notes  25m')
    expect(threadItem(thread({ title: 'Rate limit', status: 'failed', updatedAt: minsAgo(120) }), false, NOW).label).toBe('■ Rate limit  2h')
  })
  it('gives settled threads a blank as wide as a mark, so every title lines up', () => {
    const done = threadItem(thread({ title: 'Why did CI get slow?' }), false, NOW).label
    expect(done.startsWith('     Why')).toBe(true)
    expect(textWidth(done.slice(0, done.indexOf('W')))).toBe(textWidth('★ '))
    expect(textWidth(NEW_ITEM.label.slice(0, NEW_ITEM.label.indexOf('N')))).toBe(textWidth('★ '))
  })
  it('keeps every item on one line: at most 58 bytes and the list width', () => {
    for (const title of ['x'.repeat(120), 'W'.repeat(60), '▶'.repeat(40), 'Fix flaky checkout e2e test on the payment step']) {
      const { label } = threadItem(thread({ title, needsInput: true }), false, NOW, 'storefront · MacBook Pro')
      expect(byteLength(label)).toBeLessThanOrEqual(58)
      expect(textWidth(label)).toBeLessThanOrEqual(FULL_W - 30)
      expect(label.endsWith('  now') || label.endsWith('  1h')).toBe(true)
    }
    expect(byteLength(listLabel('★ '.repeat(40)))).toBeLessThanOrEqual(58)
  })
  it('adds fixed details beside the title when there is room', () => {
    expect(threadItem(thread({ title: 'Fix login' }), false, NOW, 'app').label).toBe('     Fix login · app  1h')
  })
  it('puts a divider before the threads that are not pinned', () => {
    const list = ['a', 'b', 'c'].map(id => thread({ id, title: id }))
    const keys = threadItems(list, t => ({ key: t.id, label: t.title }), 2).map(i => i.key)
    expect(keys).toEqual(['a', 'b', SEP_KEY, 'c'])
    expect(threadItems(list, t => ({ key: t.id, label: t.title })).map(i => i.key)).toEqual(['a', 'b', 'c'])
  })
})

describe('list windows', () => {
  const entries: ListItem[] = Array.from({ length: 40 }, (_, i) => ({ key: `t${i}`, label: `Thread ${i}` }))
  it('shows everything, then the last item, when it fits', () => {
    const { items, window } = listWindow(entries.slice(0, 5), 0, [NEW_ITEM])
    expect(items.map(i => i.key)).toEqual(['t0', 't1', 't2', 't3', 't4', 'new'])
    expect(window).toBe(0)
  })
  it('stays within the firmware\'s 20 items, ending in ▼ More with what is left', () => {
    const first = listWindow(entries, 0, [NEW_ITEM]).items
    expect(first).toHaveLength(20)
    expect(first.at(-2)?.key).toBe('new')
    expect(first.at(-1)).toEqual({ key: MORE_KEY, label: '▼ 22 more' })
    const last = listWindow(entries, 2, [NEW_ITEM]).items
    expect(last.map(i => i.key)).toEqual(['t36', 't37', 't38', 't39', 'new'])
  })
  it('keeps the window in range when the list shrinks', () => {
    expect(listWindow(entries.slice(0, 3), 4).window).toBe(0)
  })
})

describe('ordering', () => {
  const named = (id: string, over: Partial<PinnedThread> = {}) => thread({ id, title: id, status: 'completed', ...over })
  it('puts what needs you first, then what is running, then new replies and failures, then the rest', () => {
    const list = [named('a'), named('b'), named('c', { needsInput: true }), named('d', { status: 'failed' }), named('e', { status: 'running' })]
    const unread = (t: PinnedThread) => t.id === 'b' || t.id === 'e' // a running thread's updates are not "new"
    expect(attentionFirst(list, unread).map(t => t.id)).toEqual(['c', 'e', 'b', 'd', 'a'])
  })
})

describe('thumb', () => {
  it('is empty when everything fits', () => {
    expect(thumb(5, 0, 8)).toBe('')
  })
  it('marks where the view is with a short thumb and no track', () => {
    expect(thumb(16, 0, 8).split('\n')).toEqual(['┃', '┃', '', '', '', '', '', ''])
    expect(thumb(9, 1, 8).split('\n')).toEqual(['', '', '', '', '', '', '┃', '┃'])
    expect(thumb(80, 36, 8).split('\n').filter(Boolean)).toHaveLength(1)
  })
})

describe('chat lines', () => {
  it('marks your lines, separates turns, and ends a streaming reply with an ellipsis', () => {
    expect(texts(chatLines([msg('user', 'hi'), msg('system', 'x'), msg('assistant', 'hello', true)]))).toEqual(['> hi', '', 'hello…'])
  })
  it('dims your lines and other agents\', not the replies', () => {
    const fromAgent: ThreadMessage = { ...msg('user', 'CI is blocked'), createdBy: 'agent', senderThreadId: 't9' }
    const lines = chatLines([msg('user', 'hi'), fromAgent, msg('assistant', 'On it.')])
    expect(lines.filter(l => l.text).map(l => l.dim)).toEqual([true, true, false])
  })
  it('keeps your messages to one line, cut with an ellipsis', () => {
    const lines = texts(chatLines([msg('user', 'word '.repeat(80)), msg('assistant', 'ok')]))
    expect(lines[0].startsWith('> ')).toBe(true)
    expect(lines[0].endsWith('…')).toBe(true)
    expect(textWidth(lines[0])).toBeLessThanOrEqual(FULL_W)
    expect(lines).toEqual([lines[0], '', 'ok'])
  })
  it('uses the full width, with no scrollbar beside it, but never exceeds it', () => {
    const lines = texts(chatLines([msg('assistant', 'word '.repeat(200))]))
    for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(FULL_W)
    expect(textWidth(lines[0])).toBeGreaterThan(FULL_W - 60)
  })
  it('only keeps the last few messages', () => {
    const many = Array.from({ length: 40 }, (_, i) => msg('assistant', `m${i}`))
    const lines = texts(chatLines(many))
    expect(lines.filter(Boolean)).toHaveLength(MAX_MESSAGES)
    expect(lines.at(-1)).toBe('m39')
  })
  it('shows a message from another agent as one line with the sending thread name', () => {
    const fromAgent: ThreadMessage = { ...msg('user', 'GATE2 → DESK: #6707 not merged yet because the proof heading is missing'), createdBy: 'agent', senderThreadId: 't9' }
    const lines = texts(chatLines([fromAgent, msg('assistant', 'On it.')], FULL_W, MAX_MESSAGES, id => (id === 't9' ? 'Keel gate runner 2' : undefined)))
    expect(lines[0].startsWith('▷ Keel gate runner 2: GATE2 → DESK')).toBe(true)
    expect(textWidth(lines[0])).toBeLessThanOrEqual(FULL_W)
    expect(lines.slice(1)).toEqual(['', 'On it.'])
  })
  it('falls back to "agent" when the sending thread is unknown', () => {
    expect(texts(chatLines([{ ...msg('user', 'hi'), createdBy: 'agent' }]))).toEqual(['▷ agent: hi'])
  })
  it('collapses our old voice prompt', () => {
    const old = 'Voice message from my Even G2 glasses (WAV attached). Transcribe it locally.\n\nI read your reply on small glasses.'
    expect(texts(chatLines([msg('user', old)]))).toEqual(['> (voice message)'])
  })
  it('drops the blank line between messages when compact', () => {
    const ms = [msg('user', 'hi'), msg('assistant', 'hello')]
    expect(texts(chatLines(ms))).toEqual(['> hi', '', 'hello'])
    expect(texts(chatLines(ms, undefined, undefined, undefined, false))).toEqual(['> hi', 'hello'])
  })
})

describe('reading back', () => {
  it('puts the newest turn first (prompt then reply), separated by a rule', () => {
    const lines = historyLines([msg('user', 'first ask'), msg('assistant', 'first answer'), msg('user', 'second ask'), msg('assistant', 'second answer', true)])
    expect(lines).toEqual(['› second ask', '', 'second answer…', '', RULE, '', '› first ask', '', 'first answer'])
  })
  it('puts the newest reply first and renders framed code blocks and file diffs inline below it', () => {
    const lines = historyLines(
      [msg('user', 'Fix checkout'), msg('assistant', 'Fixed the race:\n\n```ts\nconst ok = true\n```')],
      500,
      undefined,
      false,
      'Opus 5.5 · #482 √',
      {
        diffs: [{ id: 'd1', fileName: 'tests/checkout.spec.ts', additions: 1, deletions: 1, diff: '- old()\n+ next()' }],
        todos: [{ text: 'Verify CI', status: 'running' }],
      },
    )
    expect(lines[0]).toBe('OPUS 5.5 · #482 √')
    const replyAt = lines.findIndex(l => l.includes('Fixed the race:'))
    const codeAt = lines.findIndex(l => l.startsWith('╭─ TS '))
    const diffAt = lines.findIndex(l => l.startsWith('╭─ DIFF · checkout.spec.ts'))
    const planAt = lines.findIndex(l => l.startsWith('PLAN 0/1'))
    expect(replyAt).toBeGreaterThan(0)
    expect(codeAt).toBeGreaterThan(replyAt)
    expect(diffAt).toBeGreaterThan(codeAt)
    expect(planAt).toBeGreaterThan(diffAt)
  })
  it('shows the newest reply first even when a long turn has many assistant updates', () => {
    const lines = historyLines([
      msg('user', 'Run overnight job'),
      msg('assistant', 'Step 1 from 16 hours ago'),
      msg('assistant', 'Step 2 from 8 hours ago'),
      msg('assistant', 'Final answer right now'),
    ])
    const finalAt = lines.findIndex(l => l.includes('Final answer right now'))
    const oldAt = lines.findIndex(l => l.includes('Step 1 from 16 hours ago'))
    expect(finalAt).toBeGreaterThan(-1)
    expect(oldAt).toBeGreaterThan(finalAt)
  })
  it('keeps long finished threads pinned cleanly to the bottom without a blinking cursor', () => {
    const msgs = Array.from({ length: 12 }, (_, i) =>
      i % 2 === 0 ? msg('user', `Ask ${i}`) : msg('assistant', `Answer ${i}\n\nLine A of ${i}\nLine B of ${i}`),
    )
    const tail = tailFollowText(msgs, 500, Number.MAX_SAFE_INTEGER, 'Opus 5.5', undefined, 7, false)
    expect(tail.text).toContain('Line B of 11')
    expect(tail.text).not.toContain('Ask 0')
    expect(tail.text).not.toContain('┃')
  })
  it('shows other agents\' messages wrapped cleanly', () => {
    const long = 'word '.repeat(60)
    const lines = historyLines([{ ...msg('user', long), createdBy: 'agent', senderThreadId: 't9' }], 400, () => 'Gate')
    expect(lines.length).toBeGreaterThan(2)
    expect(lines[0].startsWith('▷ Gate: word')).toBe(true)
    for (const line of lines) expect(textWidth(line)).toBeLessThanOrEqual(400)
  })
  it('pins live streaming tail-follow to the trailing lines with a live typing cursor', () => {
    const longReply = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}: verified this module cleanly.`).join('\n')
    const partial = tailFollowText([msg('user', 'Run checks'), msg('assistant', longReply, true)], SCROLL_TEXT_W, 40, 'Opus 5.5 · app')
    expect(partial.text).toContain('OPUS 5.5')
    expect(partial.text).toContain('┃')
    expect(partial.totalChars).toBe(longReply.length)

    const full = tailFollowText([msg('user', 'Run checks'), msg('assistant', longReply, true)], SCROLL_TEXT_W, longReply.length, 'Opus 5.5 · app', undefined, 6, true)
    const rows = full.text.split('\n')
    expect(rows.length).toBeLessThanOrEqual(6)
    expect(full.text).toContain('Step 12:')
    expect(full.text).not.toContain('Step 1:')
    expect(threadMetaLine({ modelLabel: 'Opus 5.5', modelEffort: 'ultracode', project: 'storefront' })).toBe('Opus 5.5 · ultracode  ·  storefront')
  })
})

describe('live indicators', () => {
  it('cycles a spinner with no flat frame', () => {
    const frames = Array.from({ length: 8 }, (_, i) => spinner(i))
    expect(new Set(frames).size).toBe(5)
    expect(frames).not.toContain('▁')
  })
  it('maps silence low and loud speech high', () => {
    expect(levelGlyph(0)).toBe('▁')
    expect(levelGlyph(32767)).toBe('█')
    expect(['▄', '▅', '▆']).toContain(levelGlyph(2500))
  })
  it('says how the thread stands, with marks only for what needs attention', () => {
    expect(titleBadge('run', 65_000)).toBe('▶ 1:05')
    expect(titleBadge('ask', null)).toBe('★ needs you')
    expect(titleBadge('fail', null)).toBe('■ failed')
    expect(titleBadge('stop', null)).toBe('stopped')
    expect(titleBadge('done', null)).toBe('done')
  })
})

describe('answer screens', () => {
  const q = { header: 'Library', question: 'Which charting library should we use?', options: [{ label: 'Recharts', description: '98 kB' }, { label: 'Visx' }] }
  it('shows a single-choice question with radio marks and the header on the side', () => {
    const v = questionView(q, 0, 2, ['Visx'], false)
    expect(v.head).toBe('★ Question 1 of 2')
    expect(v.side).toBe('Library')
    expect(v.prompt).toEqual(['Which charting library should we use?'])
    expect(v.rows.map(r => `${r.mark} ${r.label}`)).toEqual(['○ Recharts', '● Visx'])
  })
  it('adds checkboxes and a Send answer row for multi-select', () => {
    const v = questionView({ ...q, multiSelect: true }, 1, 2, ['Recharts'], false)
    expect(v.rows.map(r => r.mark)).toEqual(['■', '□', '→'])
    expect(v.rows.at(-1)).toMatchObject({ key: DONE_KEY, label: 'Send answer (1)' })
    expect(choiceLayers(v.rows, 0, 0, 8).dim.split('\n').at(-1)).toBe('→ Send answer (1)')
  })
  it('says when the answer was given by voice, in words', () => {
    expect(questionView(q, 0, 1, [], true).side).toBe('answered by voice')
    expect(questionView(q, 0, 1, [], false).head).toBe('★ Question')
  })
  it('shows approvals as plain options: brightness alone marks the one a tap picks', () => {
    const v = approvalView('Run a command?', 'pnpm db:migrate', [{ decision: 'accept', label: 'Allow' }, { decision: 'decline', label: 'Deny' }])
    expect(v.head).toBe('★ Run a command?')
    expect(choiceLayers(v.rows, 0, 0, 6).dim.split('\n')).toEqual(['Allow', 'Deny'])
  })
  it('keeps every option on the dim layer and the cursor\'s again on the bright one, so a step is one write', () => {
    const v = questionView(q, 0, 1, [], false)
    const one = choiceLayers(v.rows, 0, 0, 6)
    const two = choiceLayers(v.rows, 1, 0, 6)
    expect(one.dim.split('\n')).toEqual(['○ Recharts', '     98 kB', '○ Visx'])
    expect(two.dim).toBe(one.dim)
    expect(one.bright.split('\n')).toEqual(['○ Recharts', '     98 kB', ''])
    expect(two.bright.split('\n')).toEqual(['', '', '○ Visx'])
  })
  it('wraps a long description to three lines under every option, the same whichever is highlighted', () => {
    const long = 'Reads the whole repository first, then proposes a plan, waits for your sign-off, and only then edits files, running the tests after every change so a regression is caught early, and writes up what changed.'
    const rows = [{ key: 'a', label: 'Careful', detail: long, mark: '○' }, { key: 'b', label: 'Fast', detail: long, mark: '○' }]
    const { dim } = choiceLayers(rows, 0, 0, 10)
    expect(dim.split('\n').filter(Boolean)).toHaveLength(8) // label + 3 lines, each
    expect(dim.split('\n')[3]).toMatch(/…$/)
    expect(choiceLayers(rows, 1, 0, 10).dim).toBe(dim)
    for (const line of dim.split('\n')) expect(textWidth(line)).toBeLessThan(576)
  })
  it('pages through options that do not fit, saying where the cursor is', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ key: `k${i}`, label: `Option ${i}`, detail: 'A short note about it', mark: '○' }))
    expect(choiceStart(rows, 1, 0, 6)).toBe(0)
    expect(choiceStart(rows, 3, 0, 6)).toBe(3) // the next page starts at the cursor
    expect(choiceStart(rows, 2, 3, 6)).toBe(0) // and the previous one ends at it
    const { dim, bright } = choiceLayers(rows, 4, 3, 6)
    expect(dim.split('\n')[0]).toBe('○ Option 3')
    expect(bright.split('\n')[2]).toMatch(/^○ Option 4 +5\/6$/)
    expect(choiceLayers(rows.slice(0, 2), 0, 0, 6).bright).not.toMatch(/\//)
  })
})

describe('list details', () => {
  const t = (over: Partial<PinnedThread> = {}) => thread({ title: 'Fix login', project: 'storefront', machineLabel: 'imaimain', status: 'running', ...over })
  it('shows only what is chosen, in a fixed order', () => {
    expect(listDetail(['machine', 'project'], t(), true)).toBe('storefront · imaimain')
    expect(listDetail(['project'], t({ project: '' }), true)).toBe('')
    expect(listDetail([], t(), true)).toBe('')
  })
  it('names the machine only when there are several', () => {
    expect(listDetail(['machine'], t(), false)).toBe('')
  })
  it('fits the detail beside the title without overflowing', () => {
    const room = 400
    for (const title of ['Hi', 'Fix flaky checkout e2e test', 'x'.repeat(120)]) {
      expect(textWidth(titleWithDetail(title, '$ pnpm test:e2e checkout --repeat 50', room))).toBeLessThanOrEqual(room)
    }
    expect(titleWithDetail('Fix flaky checkout e2e test', '$ pnpm test', room)).toContain(' · $ pnpm test')
  })
  it('keeps the title when there is no room to say anything useful', () => {
    expect(titleWithDetail('Fix flaky checkout e2e test', 'detail', 120)).not.toContain('·')
  })
  it('lets a long title keep most of the line', () => {
    const line = titleWithDetail('x'.repeat(120), 'detail text here', 400)
    expect(textWidth(line.split(' · ')[0])).toBeGreaterThanOrEqual(400 * 0.5)
  })
})
