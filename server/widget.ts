import layout from '../public/widget/layout.json'
import { glance, glanceText, MARK, markFor } from '../src/glance'
import { fitWidth, textWidth, wrapWidth } from '../src/glasses/font'
import { formatClock, titleWithDetail } from '../src/glasses/screens'
import { APPROVAL_WHAT } from '../src/t3/activity'
import { meterSummaries, type LimitAccount, type ProviderMeter } from '../src/t3/limits'
import { isOtherThread, pinnedThreads, toPinned } from '../src/t3/pinned'
import type { PinnedThread, ShellSnapshot, ThreadShell } from '../src/t3/types'
import { age } from '../src/time'
import type { Field } from '../src/widget/manifest'

/**
 * The Dashboard widget's text, ready to show: every line already fitted to its container with the
 * glasses' font metrics, since the widget wraps and clips but cannot shorten.
 *
 * Keeps the hardware-verified Even App 2.5.0 container schema (`headline`, `needs`, `running`,
 * `asOf`, `wideHeadline`, `wideNeeds`, `wideRunning`) while packing live Takashi-style AI Usage
 * Meter rows right alongside active T3 agent status.
 */

export type WidgetText = Record<Field, string> & { ok: boolean }

type View = keyof typeof layout
interface ViewText { headline: string; needs: string; running: string }
const CONTAINER: Record<View, Record<keyof ViewText, Field>> = {
  card: { headline: 'headline', needs: 'needs', running: 'running' },
  expanded: { headline: 'wideHeadline', needs: 'wideNeeds', running: 'wideRunning' },
}
const INSET: Record<View, number> = { card: 32, expanded: 48 }
const ROW_PX = 28
export const MAX_BYTES = 512

const bytes = (text: string) => new TextEncoder().encode(text).length

export function box(view: View, name: Field): { width: number; rows: number } {
  const c = layout[view].textObject.find(o => o.containerName === name)
  if (!c) throw new Error(`layout.json has no ${name} in ${view}`)
  return { width: c.width - INSET[view], rows: Math.floor(c.height / ROW_PX) }
}

export function block(lines: string[], rows: number, widthPx: number): string {
  const shown = (lines.length > rows ? [...lines.slice(0, rows - 1), `+${lines.length - rows + 1} more`] : lines).map(line => fitWidth(line, widthPx))
  while (shown.length && bytes(shown.join('\n')) > MAX_BYTES) shown.pop()
  return shown.join('\n') || ' '
}

export function openThreads(snapshot: ShellSnapshot, now: number): Array<{ shell: ThreadShell; thread: PinnedThread }> {
  const byId = new Map(snapshot.threads.map(t => [t.id, t]))
  const projects = new Map(snapshot.projects.map(p => [p.id, p.title]))
  const others = snapshot.threads
    .filter(t => isOtherThread(t, now))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id))
    .map(t => toPinned(t, projects, { id: '', label: '' }))
  return [...pinnedThreads(snapshot), ...others].map(thread => ({ shell: byId.get(thread.id)!, thread }))
}

export function wants(shell: ThreadShell): string {
  const kind = shell.pendingRuntimeRequest?.kind ?? ''
  if (kind === 'user_input') return 'A question'
  if (kind === 'auth_refresh') return 'Sign in again'
  return APPROVAL_WHAT[kind] ?? 'Waiting for you'
}

const row = (mark: string, title: string, detail: string, widthPx: number) =>
  `${mark} ${titleWithDetail(title, detail, widthPx - textWidth(`${mark} `))}`

const asOf = (now: number) => `as of ${formatClock(new Date(now), '24h')}`

/** Formats one Takashi-style AI Usage Meter row fitted for Card (compact) or Expanded (detailed). */
export function widgetMeterLine(m: ProviderMeter, wide: boolean): string {
  const win = (w: ProviderMeter['primary'], withReset: boolean) =>
    `${w.tag} ${w.usedPercent}%${withReset && w.reset ? ` ${w.reset}` : ''}`
  const name = m.provider.slice(0, 7)
  if (wide) {
    const parts = [win(m.primary, true)]
    if (m.secondary) parts.push(win(m.secondary, true))
    if (m.counted > 1) parts.push(`${m.free}/${m.counted} free`)
    if (m.credits > 0) parts.push(`${m.credits} cr`)
    return `${name}  ${parts.join(' · ')}`
  }
  const parts = [win(m.primary, true)]
  if (m.secondary) parts.push(win(m.secondary, false))
  else if (m.counted > 1) parts.push(`${m.free}/${m.counted}`)
  return `${name}  ${parts.join(' · ')}`
}

function both(ok: boolean, asOfText: string, text: (view: View) => ViewText): WidgetText {
  const card = text('card'), wide = text('expanded')
  return {
    ok, asOf: asOfText,
    headline: card.headline, needs: card.needs, running: card.running,
    wideHeadline: wide.headline, wideNeeds: wide.needs, wideRunning: wide.running,
  }
}

/**
 * The Dashboard widget payload:
 * - Headline: live T3 attention summary (`★ 2 need you · ▶ 1 running` or `All quiet`)
 * - When AI usage limits are present: top block shows active threads (waiting + running), and bottom
 *   block shows crisp Takashi-style AI Usage Meter lines (Claude / Gemini / Codex % + reset timers).
 * - When no limits are passed: top block shows waiting threads and bottom block shows running threads.
 */
export function widgetText(snapshot: ShellSnapshot, now: number, limits: LimitAccount[] = []): WidgetText {
  const open = openThreads(snapshot, now).map(o => ({ ...o, mark: markFor(o.thread.status, o.thread.needsInput, false) }))
  const counts = glance(open.map(o => o.thread))
  const meters = meterSummaries(limits, now)
  return both(true, fitWidth(asOf(now), box('card', 'asOf').width), view => {
    const wide = view === 'expanded'
    const head = box(view, CONTAINER[view].headline), ask = box(view, CONTAINER[view].needs), run = box(view, CONTAINER[view].running)
    const asking = open.filter(o => o.mark === 'ask').map(o => row(MARK.ask, o.thread.title, wants(o.shell), ask.width))
    const running = open.filter(o => o.mark === 'run').map(o => row(MARK.run, o.thread.title, o.thread.runStartedAt ? age(o.thread.runStartedAt, now) : '', run.width))
    if (meters.length) {
      const threads = [...asking, ...running]
      const usageLines = meters.slice(0, run.rows).map(m => widgetMeterLine(m, wide))
      return {
        headline: glanceText(counts, head.width),
        needs: block(threads, ask.rows, ask.width),
        running: block(usageLines, run.rows, run.width),
      }
    }
    return { headline: glanceText(counts, head.width), needs: block(asking, ask.rows, ask.width), running: block(running, run.rows, run.width) }
  })
}

/** The counts, what needs you, and compact AI usage meters for apps on this Mac (GET /g2/summary). */
export function summaryOf(snapshot: ShellSnapshot, now: number, limits: LimitAccount[] = []) {
  const open = openThreads(snapshot, now).map(o => ({ ...o, mark: markFor(o.thread.status, o.thread.needsInput, false) }))
  const counts = glance(open.map(o => o.thread))
  const meters = meterSummaries(limits, now)
  return {
    ...counts,
    line: glanceText(counts),
    needs: open.filter(o => o.mark === 'ask').slice(0, 3).map(o => ({ title: o.thread.title, wants: wants(o.shell) })),
    ...(meters.length ? {
      usage: meters.map(m => ({
        provider: m.provider,
        tag: m.primary.tag,
        usedPercent: m.primary.usedPercent,
        reset: m.primary.reset,
        ...(m.secondary ? { secondaryTag: m.secondary.tag, secondaryUsedPercent: m.secondary.usedPercent, secondaryReset: m.secondary.reset } : {}),
        free: m.free,
        counted: m.counted,
      })),
    } : {}),
    asOf: new Date(now).toISOString(),
  }
}

function notice(ok: boolean, headline: string, body: string): WidgetText {
  return both(ok, ' ', view => {
    const head = box(view, CONTAINER[view].headline), under = box(view, CONTAINER[view].needs)
    return { headline: fitWidth(headline, head.width), needs: block(body ? wrapWidth(body, under.width) : [], under.rows, under.width), running: ' ' }
  })
}

export const offlineText = (now: number) => notice(true, `T3 offline · ${asOf(now)}`, '')
export const unlinkedText = () => notice(false, 'Widget not linked', 'Open T3 Code on your glasses once to link this widget.')
