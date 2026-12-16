import { MARK, markFor, type Mark } from '../glance'
import { age, clock } from '../time'
import { byteLength, charWidth, clipWidth, fitBytes, fitWidth, LINE_PX, SAFETY_PX, textWidth, wrapWidth } from './font'
import { chunkG2Lines, formatG2Markdown, inlineMarkdown, truncateWord, wrapMeasured } from './g2text'
import type { ListField } from '../settings'
import type { FileDiff, ProposedPlan, ThreadErrorNotice, TodoStep } from '../t3/activity'
import type { PinnedThread, ThreadMessage } from '../t3/types'

/**
 * Even-OS screen geometry. Every screen sits inside a clean 16 px side margin (`CONTENT_W = 544`)
 * so headers, rounded cards, native full-width pill lists and footers share one crisp vertical grid.
 */
export const TOP = 4
export const MARGIN_X = 16
export const FULL_W = 576
export const CONTENT_W = FULL_W - MARGIN_X * 2 // 544
export const rowY = (row: number) => TOP + row * LINE_PX
export const rowsH = (rows: number) => rows * LINE_PX
export const ROWS = 10

/**
 * Text inside a rounded scrolling reading card (`x=16, w=544, paddingLength=10, borderWidth=1`):
 * subtract left/right padding (20), border (2), firmware scrollbar gutter (16) and safety (6).
 */
export const SCROLL_TEXT_W = CONTENT_W - 44 // 500
/** The most a text container takes in one write (bytes, not characters). */
export const MAX_TEXT_BYTES = 999
/** Even G2 firmware allows up to 1,999 UTF-8 bytes via `textContainerUpgrade` / `updateText` (2x create/rebuild). */
export const MAX_UPGRADE_BYTES = 1999

/** Thread screen: title row, status row, rounded reading card. */
export const THREAD_BODY_ROWS = ROWS - 2

/** Keep only the tail of a conversation in the live fallback view. */
export const MAX_MESSAGES = 12

// --- symbols ---------------------------------------------------------------------------------

/** No flat frame: the first one read as an underscore. */
const SPINNER = ['▃', '▄', '▅', '▆', '▇', '▆', '▅', '▄']
export const spinner = (tick: number) => SPINNER[((tick % SPINNER.length) + SPINNER.length) % SPINNER.length]

const LEVELS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
/** Peak (0..32768) to a meter glyph, on a log-ish curve so normal speech moves the bars. */
export function levelGlyph(peak: number): string {
  const n = Math.max(0, Math.min(1, Math.log10(1 + peak / 120) / Math.log10(1 + 32768 / 120)))
  return LEVELS[Math.round(n * (LEVELS.length - 1))]
}

/**
 * Right-aligns `text` inside `widthPx` by padding with spaces (the font has no alignment). It stops
 * `SAFETY_PX` short of the edge: a line that spills over wraps and shoves every row below it.
 */
export function alignRight(text: string, widthPx: number): string {
  const pad = Math.max(0, Math.floor((widthPx - SAFETY_PX - textWidth(text)) / charWidth(' ')))
  return ' '.repeat(pad) + text
}

// --- header ----------------------------------------------------------------------------------

/** Room for the time of day ("17:42") at the right end of the header row. */
export const CLOCK_W = 66
/** The longest page name the header gives room to. */
const NAME_W = 156

/** "17:42", or '' when hidden. */
export function formatClock(date: Date, format: 'off' | '24h'): string {
  if (format === 'off') return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * The right end of a page's header: its name and the time. The width depends only on the name, so the
 * minutes ticking over never change the layout.
 */
export function headerSide(name: string, time: string): { text: string; widthPx: number } {
  const shown = fitWidth(name, NAME_W)
  const widthPx = textWidth(shown) + SAFETY_PX + (time ? CLOCK_W : 8)
  return { text: alignRight(time ? `${shown}  ${time}` : shown, widthPx), widthPx }
}

// --- native lists ------------------------------------------------------------------------------

/** The firmware draws, highlights and scrolls a native list itself; a tap tells the app which item. */
export interface ListItem {
  /** What a tap means: a thread key, a task or account key, or one of the keys below. */
  key: string
  label: string
}

export const NEW_KEY = 'new'
export const MORE_KEY = 'more'
export const SEP_KEY = 'sep'

/** Native list rows are 40 px apart, whatever their font. */
export const LIST_PITCH = 40
/** Full-width native list item width inside our 16 px side margins -> sleek rounded pill border! */
export const LIST_ITEM_W = CONTENT_W // 544
/** The firmware takes 20 items; one is kept for `▼ More`, one for `+ New thread`. */
export const LIST_ITEMS = 20
const PER_WINDOW = LIST_ITEMS - 2
/** Items past ~58 bytes wrap and misalign native lists; 63 is the hard limit. */
const ITEM_BYTES = 58
/** Inner text room inside the 544 px full-width pill highlight (24 px firmware inset + 8 px margin). */
const ITEM_ROOM = LIST_ITEM_W - 32 // 512

/** One line of a native list, within its UTF-8 byte cap and pill width. */
export function listLabel(text: string): string {
  let out = truncateWord(text.replace(/\s+$/, ''), ITEM_ROOM)
  while (byteLength(out) > ITEM_BYTES) {
    out = truncateWord(out.slice(0, -1), Math.max(80, textWidth(out) - 10))
  }
  return fitBytes(out, ITEM_BYTES)
}

/** `+` is half as wide as a mark: padded so `New thread` lines up cleanly with titles. */
export const NEW_ITEM: ListItem = { key: NEW_KEY, label: '+   New thread' }
export const SEP_ITEM: ListItem = { key: SEP_KEY, label: '── Other chats ──' }

/** `★ Migrate billing to v2 API   4m`: clean mark, word-safe title, detail if it fits, then age. */
export function threadItem(t: PinnedThread, unread: boolean, now: number, detail = ''): ListItem {
  const mark = markFor(t.status, t.needsInput, unread)
  const tail = mark === 'run' ? '' : `  ${age(t.updatedAt, now)}`
  const head = `${MARK[mark]} `
  const roomPx = ITEM_ROOM - textWidth(head) - textWidth(tail)
  const maxBodyBytes = ITEM_BYTES - byteLength(head) - byteLength(tail)
  const withDetail = detail ? `${t.title} · ${detail}` : t.title
  const rawBody = detail && textWidth(withDetail) <= roomPx && byteLength(withDetail) <= maxBodyBytes
    ? withDetail
    : truncateWord(t.title, roomPx)
  const body = fitBytes(rawBody, maxBodyBytes)
  return { key: `${t.machineId}:${t.id}`, label: listLabel(head + body + tail) }
}

/** Rows for a list of threads; a divider goes before the first one that is not pinned. */
export function threadItems(threads: PinnedThread[], item: (t: PinnedThread) => ListItem, split = threads.length): ListItem[] {
  const items = threads.map(item)
  return items.length > split ? [...items.slice(0, split), SEP_ITEM, ...items.slice(split)] : items
}

/**
 * One window of a long list: 18 entries, then `last` (like `+ New thread`), then `▼ More` when there is
 * more. Tapping More shows the next window. Returns the window actually shown, kept in range.
 */
export function listWindow(entries: ListItem[], window: number, last: ListItem[] = []): { items: ListItem[]; window: number } {
  const windows = Math.max(1, Math.ceil(entries.length / PER_WINDOW))
  const at = Math.max(0, Math.min(window, windows - 1))
  const shown = entries.slice(at * PER_WINDOW, (at + 1) * PER_WINDOW)
  const rest = entries.length - (at + 1) * PER_WINDOW
  return { items: [...shown, ...last, ...(rest > 0 ? [{ key: MORE_KEY, label: `▼ ${rest} more` }] : [])], window: at }
}

/** What the user chose to see beside a thread's title, in a fixed order, as one line. */
export function listDetail(fields: readonly ListField[], t: PinnedThread, showMachine: boolean): string {
  return [fields.includes('project') ? t.project : '', fields.includes('machine') && showMachine ? t.machineLabel : ''].filter(Boolean).join(' · ')
}

/** Needs you, then running, then new replies and failures, then the rest. Each group keeps its order. */
export function attentionFirst(threads: PinnedThread[], unread: (t: PinnedThread) => boolean): PinnedThread[] {
  const RANK: Record<Mark, number> = { ask: 0, run: 1, new: 2, fail: 2, done: 3, idle: 3, stop: 3 }
  const rank = (t: PinnedThread) => RANK[markFor(t.status, t.needsInput, unread(t))]
  return threads.map((t, i) => ({ t, i, r: rank(t) })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.t)
}

const DETAIL_SEP = ' · '
const MIN_DETAIL_PX = 70

/** The title, then the detail in whatever room is left. The title keeps at least 55% of the room. */
export function titleWithDetail(title: string, detail: string, room: number): string {
  if (!detail) return fitWidth(title, room)
  const titleRoom = Math.max(Math.floor(room * 0.55), Math.min(textWidth(title), room - MIN_DETAIL_PX - textWidth(DETAIL_SEP)))
  const detailRoom = room - titleRoom - textWidth(DETAIL_SEP)
  if (detailRoom < MIN_DETAIL_PX) return fitWidth(title, room)
  const shownTitle = fitWidth(title, titleRoom)
  const spare = room - textWidth(shownTitle) - textWidth(DETAIL_SEP)
  return shownTitle + DETAIL_SEP + fitWidth(detail, spare)
}

/** Scroll thumb helper kept for compatibility and tests. */
export function thumb(total: number, start: number, visibleRows: number): string {
  if (total <= visibleRows) return ''
  const size = Math.min(2, Math.max(1, Math.round((visibleRows / total) * visibleRows)))
  const maxStart = total - visibleRows
  const top = Math.round((Math.min(start, maxStart) / maxStart) * (visibleRows - size))
  return Array.from({ length: visibleRows }, (_, i) => (i >= top && i < top + size ? '┃' : '')).join('\n')
}

// --- thread (News-style smooth-scrolling article) --------------------------------------------

export const TITLE_SIDE_W = 144

/** Strips markdown markers the glasses can't render, optionally wrapped to `widthPx`. */
export function plainText(markdown: string, widthPx = FULL_W): string {
  return formatG2Markdown(markdown, widthPx).join('\n')
}

const VOICE_PREFIX = 'Voice message from my Even G2 glasses'

export function displayText(message: Pick<ThreadMessage, 'role' | 'text'>, widthPx = FULL_W): string {
  if (message.role === 'user' && message.text.startsWith(VOICE_PREFIX)) return '(voice message)'
  return plainText(message.text, widthPx).trim()
}

export const AGENT_MARK = '▷'

export const isFromAgent = (m: Pick<ThreadMessage, 'role' | 'createdBy' | 'senderThreadId'>) =>
  m.role === 'user' && (m.createdBy === 'agent' || Boolean(m.senderThreadId))

export interface ChatLine { text: string; dim: boolean }

type Said = Pick<ThreadMessage, 'role' | 'text' | 'streaming' | 'createdBy' | 'senderThreadId' | 'attachments'>
const chatOnly = (m: Said) => m.role === 'user' || m.role === 'assistant'

/**
 * Live bottom-anchored lines (kept for compatibility/tests).
 */
export function chatLines(
  messages: Said[],
  widthPx = FULL_W,
  limit = MAX_MESSAGES,
  senderName: (threadId: string) => string | undefined = () => undefined,
  gap = true,
): ChatLine[] {
  const lines: ChatLine[] = []
  for (const message of messages.filter(chatOnly).slice(-limit)) {
    const text = displayText(message, widthPx - charWidth('…'))
    if (!text) continue
    if (gap && lines.length) lines.push({ text: '', dim: false })
    if (isFromAgent(message)) {
      const from = (message.senderThreadId && senderName(message.senderThreadId)) || 'agent'
      lines.push({ text: fitWidth(`${AGENT_MARK} ${from}: ${text.replace(/\s+/g, ' ')}`, widthPx), dim: true })
    } else if (message.role === 'user') {
      lines.push({ text: `> ${fitWidth(text, widthPx - textWidth('> '))}`, dim: true })
    } else {
      const body = wrapWidth(text, widthPx - charWidth('…'))
      if (message.streaming) body[body.length - 1] = `${body.at(-1) ?? ''}…`
      lines.push(...body.map(line => ({ text: line, dim: false })))
    }
  }
  return lines
}

/** Between turns when reading a thread like a News article. */
export const RULE = '────────'
export const END_LINE = '────  end  ────'

/**
 * Formats an entire thread into a News-style smooth-scrolling article:
 * - Newest turn first so opening a thread immediately shows the latest reply at the top, ready to
 *   glide down with 60Hz native firmware scrolling.
 * - Each turn shows a brief prompt opener (`> ...` or `▷ agent: ...`) followed by the full
 *   News-formatted Markdown reply (headings, bullets with hanging indents, code blocks, tables).
 * - Clean dividers separate older turns below; ends cleanly when finished.
 */
export interface ArticleExtras {
  plan?: ProposedPlan | null
  diffs?: readonly FileDiff[]
  todos?: readonly TodoStep[]
  errorNotice?: ThreadErrorNotice | null
}

/** Clean 1-line model, mode, PR & project bar, e.g. `OPUS 5.5 · PLAN · #482 √ · storefront`. */
export function threadMetaLine(thread: Pick<PinnedThread, 'modelLabel' | 'modelEffort' | 'interactionMode' | 'prBadge' | 'project'>): string {
  const model = thread.modelLabel
    ? [thread.modelLabel, thread.modelEffort].filter(Boolean).join(' · ')
    : ''
  const mode = thread.interactionMode === 'plan' ? 'PLAN' : ''
  return [model, mode, thread.prBadge ?? '', thread.project].filter(Boolean).join('  ·  ')
}

export function historyLines(
  messages: Said[],
  widthPx = SCROLL_TEXT_W,
  senderName: (threadId: string) => string | undefined = () => undefined,
  finished = false,
  metaLine = '',
  extras?: ArticleExtras,
): string[] {
  const visible = messages.filter(chatOnly).filter(m => m.text.trim() || (m.attachments && m.attachments.length > 0))
  const hasRichExtras = Boolean(extras?.plan?.markdown || extras?.errorNotice?.text || extras?.todos?.length)
  if (!visible.length && !hasRichExtras) return []

  // Group into chronological turns: [optional user opener, ...assistant replies].
  const turns: Array<{ opener: Said | null; replies: Said[] }> = []
  for (const m of visible) {
    if (m.role === 'user') {
      turns.push({ opener: m, replies: [] })
    } else {
      const cur = turns.at(-1)
      if (cur) cur.replies.push(m)
      else turns.push({ opener: null, replies: [m] })
    }
  }

  // Render newest turn first so opening a thread puts the latest reply right in front of your eyes.
  const lines: string[] = []
  if (metaLine) {
    lines.push(truncateWord(metaLine.toUpperCase(), widthPx))
    lines.push('')
  }
  if (extras?.errorNotice?.text) {
    const tag = extras.errorNotice.level === 'error' ? 'ERROR' : extras.errorNotice.level === 'warning' ? 'WARN' : 'NOTE'
    lines.push(...wrapMeasured(`${tag} · ${extras.errorNotice.text}`, widthPx, '┃ ', '┃ '))
    lines.push('')
  }
  if (extras?.plan?.markdown) {
    const dash = Math.max(3, Math.floor((widthPx * 0.86 - textWidth('╭─ PROPOSED PLAN ')) / charWidth('─')))
    lines.push(`╭─ PROPOSED PLAN ${'─'.repeat(dash)}`)
    lines.push(...formatG2Markdown(extras.plan.markdown, widthPx))
    lines.push('')
  }

  const ordered = turns.reverse()
  const headerLen = lines.length
  ordered.forEach((turn, turnIdx) => {
    if (lines.length > headerLen) lines.push('', RULE, '')
    if (turn.opener) {
      const raw = turn.opener.text.startsWith(VOICE_PREFIX) ? '(voice message)' : inlineMarkdown(turn.opener.text.replace(/\s+/g, ' '), widthPx)
      const fromAgent = isFromAgent(turn.opener)
      const head = fromAgent
        ? `${AGENT_MARK} ${(turn.opener.senderThreadId && senderName(turn.opener.senderThreadId)) || 'agent'}: `
        : '› '
      const openerLines = raw ? wrapMeasured(raw, widthPx, head, '  ').slice(0, fromAgent ? 6 : 3) : []
      lines.push(...openerLines)
      const imgAtts = (turn.opener.attachments ?? []).filter(a => a.type === 'image')
      for (const att of imgAtts) lines.push(truncateWord(`[Photo: ${att.name || 'image'}]`, widthPx))
      if (turn.replies.length) lines.push('')
    }
    // Show newest assistant reply first inside a long multi-reply turn so you never scroll past hours of progress logs.
    ;[...turn.replies].reverse().forEach((reply, idx) => {
      if (idx > 0) lines.push('')
      const body = reply.text.trim() ? formatG2Markdown(reply.text, widthPx) : []
      if (reply.streaming && body.length) body[body.length - 1] = `${body.at(-1) ?? ''}…`
      lines.push(...body)
      const imgAtts = (reply.attachments ?? []).filter(a => a.type === 'image')
      for (const att of imgAtts) lines.push(truncateWord(`[Photo: ${att.name || 'image'}]`, widthPx))
    })

    // Place inline diffs & active plan checklist cleanly right below the latest reply so the main
    // text opens immediately at the top of the full-screen reader, and diffs read inline as you scroll.
    if (turnIdx === 0) {
      if (extras?.diffs?.length) {
        const add = extras.diffs.reduce((s, d) => s + d.additions, 0)
        const del = extras.diffs.reduce((s, d) => s + d.deletions, 0)
        const n = extras.diffs.length
        lines.push('', truncateWord(`● ${n} ${n === 1 ? 'file' : 'files'} changed · +${add} -${del}`, widthPx))
        for (const d of extras.diffs.slice(0, 2)) {
          if (!d.diff.trim()) continue
          const file = d.fileName.split('/').slice(-1)[0] || d.fileName
          const hunk = d.diff.split('\n').filter(l => l.trim() && !l.startsWith('diff --git') && !l.startsWith('index ')).slice(0, 10)
          if (hunk.length) {
            lines.push(...formatG2Markdown(['```diff title="' + `${file} +${d.additions} -${d.deletions}` + '"', ...hunk, '```'].join('\n'), widthPx))
          }
        }
      }
      if (extras?.todos?.length && extras.todos.some(s => s.status !== 'completed')) {
        const done = extras.todos.filter(s => s.status === 'completed').length
        lines.push('', `PLAN ${done}/${extras.todos.length}`)
        for (const s of extras.todos.slice(0, 5)) {
          const mark = s.status === 'completed' ? '■' : s.status === 'running' ? '▶' : '□'
          lines.push(truncateWord(`${mark} ${s.text}`, widthPx))
        }
      }
    }
  })

  if (!ordered.length && extras?.todos?.length && extras.todos.some(s => s.status !== 'completed')) {
    const done = extras.todos.filter(s => s.status === 'completed').length
    lines.push(`PLAN ${done}/${extras.todos.length}`)
    for (const s of extras.todos.slice(0, 5)) {
      const mark = s.status === 'completed' ? '■' : s.status === 'running' ? '▶' : '□'
      lines.push(truncateWord(`${mark} ${s.text}`, widthPx))
    }
  }
  if (finished && lines.length) lines.push('', END_LINE)
  return lines
}

/** Splits News-formatted thread lines into 1,999-byte native scroll chunks (upgraded post-create). */
export function articleChunks(
  messages: Said[],
  widthPx = SCROLL_TEXT_W,
  senderName?: (threadId: string) => string | undefined,
  finished = false,
  metaLine = '',
  extras?: ArticleExtras,
): string[] {
  const lines = historyLines(messages, widthPx, senderName, finished, metaLine, extras)
  return lines.length ? chunkG2Lines(lines, MAX_UPGRADE_BYTES) : []
}

/**
 * Bottom-pinned thread renderer: formats the trailing messages in chronological order (with
 * optional smooth typewriter reveal on the latest assistant reply) and slices strictly to the
 * final `maxRows` lines so opening or tapping a thread always lands at the very bottom.
 */
export function tailFollowText(
  messages: Said[],
  widthPx = SCROLL_TEXT_W,
  revealChars = Number.MAX_SAFE_INTEGER,
  metaLine = '',
  senderName: (threadId: string) => string | undefined = () => undefined,
  maxRows = 7,
  cursor = true,
  reasoning?: string | null,
): { text: string; totalChars: number; lineCount: number } {
  const visible = messages.filter(chatOnly).filter(m => m.text.trim() || (m.attachments && m.attachments.length > 0))
  if (!visible.length && !reasoning) {
    const head = metaLine ? `${truncateWord(metaLine.toUpperCase(), widthPx)}\n\n` : ''
    return { text: `${head}Waiting for reply…`, totalChars: 0, lineCount: 1 }
  }

  // Keep only the last few messages so huge 16-hour threads render instantaneously at the bottom.
  const recent = visible.slice(-6)
  const lastAssistantIdx = recent.findLastIndex(m => m.role === 'assistant' && m.text.trim())
  const latestAssistant = lastAssistantIdx >= 0 ? recent[lastAssistantIdx].text.trim() : ''
  const totalChars = latestAssistant.length
  const shownChars = Math.max(0, Math.min(totalChars, revealChars))

  const lines: string[] = []
  if (metaLine && recent.length <= 2 && shownChars < 120) {
    lines.push(truncateWord(metaLine.toUpperCase(), widthPx))
  }

  recent.forEach((m, idx) => {
    if (lines.length) lines.push('')
    if (m.role === 'user') {
      const raw = m.text.startsWith(VOICE_PREFIX) ? '(voice message)' : inlineMarkdown(m.text.replace(/\s+/g, ' '), widthPx)
      const fromAgent = isFromAgent(m)
      const head = fromAgent
        ? `${AGENT_MARK} ${(m.senderThreadId && senderName(m.senderThreadId)) || 'agent'}: `
        : '› '
      if (raw) lines.push(...wrapMeasured(raw, widthPx, head, '  ').slice(0, 3))
      for (const att of (m.attachments ?? []).filter(a => a.type === 'image')) {
        lines.push(truncateWord(`[Photo: ${att.name || 'image'}]`, widthPx))
      }
      return
    }
    const text = idx === lastAssistantIdx ? m.text.trim().slice(0, shownChars) : m.text.trim()
    if (text) {
      const formatted = formatG2Markdown(text, widthPx)
      if (idx === lastAssistantIdx && cursor && formatted.length) {
        const tip = formatted[formatted.length - 1]
        formatted[formatted.length - 1] = textWidth(`${tip}┃`) <= widthPx ? `${tip}┃` : tip
      }
      lines.push(...formatted)
    }
    for (const att of (m.attachments ?? []).filter(a => a.type === 'image')) {
      lines.push(truncateWord(`[Photo: ${att.name || 'image'}]`, widthPx))
    }
  })

  // If waiting for the next assistant reply while busy, show live reasoning or cursor at the bottom.
  const lastMsg = recent.at(-1)
  if (lastMsg?.role === 'user' || (lastAssistantIdx >= 0 && !latestAssistant.slice(0, shownChars).trim())) {
    if (reasoning?.trim()) {
      const clean = inlineMarkdown(reasoning.replace(/\s+/g, ' '), widthPx)
      const rLines = wrapMeasured(clean, widthPx, '· ', '  ').slice(-3)
      if (cursor && rLines.length) rLines[rLines.length - 1] = `${rLines[rLines.length - 1]}┃`
      if (lines.length) lines.push('')
      lines.push(...rLines)
    } else if (cursor) {
      if (lines.length) lines.push('')
      lines.push('┃')
    }
  }

  // Pin strictly to the trailing `maxRows` lines so the latest words always sit at the bottom,
  // skipping any orphan closing rule (`╰───` / `────`) or blank line right at the top edge.
  const tail = lines.slice(-maxRows)
  while (tail.length > 1 && (!tail[0].trim() || /^[╰─]+$/.test(tail[0].trim()))) tail.shift()
  return { text: fitBytes(tail.join('\n'), MAX_TEXT_BYTES), totalChars, lineCount: lines.length }
}

/** How the thread stands, beside its title: `▶ 3:12`, `★ needs you`, `■ failed`, `stopped`, `done`. */
export function titleBadge(mark: Mark, runMs: number | null): string {
  if (mark === 'run') return runMs === null ? MARK.run : `${MARK.run} ${clock(runMs)}`
  if (mark === 'ask') return `${MARK.ask} needs you`
  if (mark === 'fail') return `${MARK.fail} failed`
  if (mark === 'stop') return 'stopped'
  return mark === 'idle' ? '' : 'done'
}

// --- answering questions and approvals --------------------------------------------------------

export interface ChoiceRow {
  key: string
  label: string
  detail?: string
  mark: string
}

export interface AnswerView {
  head: string
  side: string
  prompt: string[]
  rows: ChoiceRow[]
}

export const DONE_KEY = '__done'

/** One question of a request: its options, checkboxes for multi-select, and a Done row. */
export function questionView(
  q: { header: string; question: string; options: Array<{ label: string; description?: string; value?: string }>; multiSelect?: boolean },
  index: number,
  total: number,
  chosen: string[],
  voiced: boolean,
): AnswerView {
  const valueOf = (o: { label: string; value?: string }) => o.value ?? o.label
  const rows: ChoiceRow[] = q.options.map(o => ({
    key: valueOf(o),
    label: o.label,
    detail: o.description,
    mark: q.multiSelect ? (chosen.includes(valueOf(o)) ? '■' : '□') : chosen.includes(valueOf(o)) ? '●' : '○',
  }))
  if (q.multiSelect) rows.push({ key: DONE_KEY, label: chosen.length ? `Send answer (${chosen.length})` : 'Send answer', mark: '→' })
  return {
    head: `${MARK.ask} ${total > 1 ? `Question ${index + 1} of ${total}` : 'Question'}`,
    side: voiced ? 'answered by voice' : q.header,
    prompt: wrapMeasured(inlineMarkdown(q.question, CONTENT_W - 24), CONTENT_W - 24).slice(0, 2),
    rows,
  }
}

/** An approval: the agent's own options. */
export function approvalView(what: string, detail: string, options: Array<{ decision: string; label: string }>): AnswerView {
  return {
    head: `${MARK.ask} ${what}`,
    side: '',
    prompt: detail ? wrapMeasured(inlineMarkdown(detail, CONTENT_W - 24), CONTENT_W - 24).slice(0, 2) : [],
    rows: options.map(o => ({ key: o.decision, label: o.label, mark: '' })),
  }
}

/** Native full-width pill list items for Answer screens (approvals & questions). */
export function answerListItems(rows: ChoiceRow[]): ListItem[] {
  return rows.map(r => {
    const head = r.mark ? `${r.mark} ` : ''
    const combined = r.detail ? `${r.label} · ${r.detail}` : r.label
    return { key: r.key, label: listLabel(head + combined) }
  })
}

const DESC_LINES = 3
const COUNTER_W = 60

function choiceBlock(row: ChoiceRow, widthPx: number): string[] {
  const head = clipWidth(row.mark ? `${row.mark} ${row.label}` : row.label, widthPx - 4)
  if (!row.detail) return [head]
  const indent = row.mark ? ' '.repeat(Math.round(textWidth(`${row.mark} `) / charWidth(' '))) : ''
  const wrapped = wrapWidth(row.detail, widthPx - textWidth(indent) - SAFETY_PX - 6)
  const shown = wrapped.slice(0, DESC_LINES)
  if (wrapped.length > DESC_LINES) shown[DESC_LINES - 1] = fitWidth(`${shown[DESC_LINES - 1]} ${wrapped[DESC_LINES]}`, widthPx - textWidth(indent) - 4)
  return [head, ...shown.map(line => indent + line)]
}

const linesOf = (rows: ChoiceRow[], from: number, to: number, widthPx: number) => {
  let lines = 0
  for (let i = from; i <= to; i++) lines += choiceBlock(rows[i], widthPx).length
  return lines
}

const choiceWidth = (rows: ChoiceRow[], visibleLines: number) =>
  linesOf(rows, 0, rows.length - 1, FULL_W) <= visibleLines ? FULL_W : FULL_W - COUNTER_W

export function choiceStart(rows: ChoiceRow[], cursor: number, previous: number, visibleLines: number): number {
  const widthPx = choiceWidth(rows, visibleLines)
  let start = Math.max(0, Math.min(previous, rows.length - 1))
  if (cursor < start) {
    start = cursor
    while (start > 0 && linesOf(rows, start - 1, cursor, widthPx) <= visibleLines) start--
    return start
  }
  return linesOf(rows, start, cursor, widthPx) > visibleLines ? cursor : start
}

export function choiceLayers(rows: ChoiceRow[], cursor: number, start: number, visibleLines: number) {
  const widthPx = choiceWidth(rows, visibleLines)
  const fits = widthPx === FULL_W
  const dim: string[] = []
  const bright: string[] = []
  for (let i = start; i < rows.length; i++) {
    const block = choiceBlock(rows[i], widthPx)
    if (dim.length + block.length > visibleLines && i > start) break
    block.slice(0, visibleLines - dim.length).forEach((line, n) => {
      dim.push(line)
      const counter = !fits && n === 0 ? `${cursor + 1}/${rows.length}` : ''
      bright.push(i !== cursor ? '' : counter ? line + alignRight(counter, FULL_W - textWidth(line)) : line)
    })
  }
  return { dim: dim.join('\n'), bright: bright.join('\n') }
}
