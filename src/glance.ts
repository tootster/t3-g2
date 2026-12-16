// The extension lets plain Node (type stripping) load this file as it is.
import { clipWidth } from './glasses/font.ts'
import type { PinnedThread, ThreadStatus } from './t3/types'

/**
 * What needs you, at a glance: one mark per thread and the counts every header shows. Pure, with no
 * DOM or SDK, so code outside the app (a widget) can use it too.
 */

export type Mark = 'run' | 'ask' | 'new' | 'done' | 'idle' | 'fail' | 'stop'

/**
 * One meaning per glyph, everywhere: ★ needs you, ▶ running, ● new reply, ■ failed or blocked. Settled
 * threads get no mark, only a blank as wide as one, so titles stay lined up.
 */
export const NO_MARK = '    '
export const MARK: Record<Mark, string> = { run: '▶', ask: '★', new: '●', done: NO_MARK, idle: NO_MARK, fail: '■', stop: NO_MARK }

const BUSY = new Set(['preparing', 'queued', 'starting', 'running'])

export function markFor(status: ThreadStatus, needsInput: boolean, unread: boolean): Mark {
  if (needsInput || status === 'waiting') return 'ask'
  if (BUSY.has(status)) return 'run'
  if (status === 'failed') return 'fail'
  if (status === 'interrupted' || status === 'cancelled' || status === 'rolled_back') return 'stop'
  if (unread) return 'new'
  return status === 'completed' ? 'done' : 'idle'
}

/** How many threads need you, are running, have a new reply, or failed. Each thread counts once, by its mark. */
export interface GlanceCounts { ask: number; run: number; fresh: number; failed: number }

type GlanceThread = Pick<PinnedThread, 'status' | 'needsInput'>

export function glance<T extends GlanceThread>(threads: readonly T[], unread: (t: T) => boolean = () => false): GlanceCounts {
  const counts: GlanceCounts = { ask: 0, run: 0, fresh: 0, failed: 0 }
  for (const t of threads) {
    const mark = markFor(t.status, t.needsInput, unread(t))
    if (mark === 'ask') counts.ask++
    else if (mark === 'run') counts.run++
    else if (mark === 'new') counts.fresh++
    else if (mark === 'fail') counts.failed++
  }
  return counts
}

/**
 * "★ 2 need you   ▶ 1 running   ● 6 new", leaving out what is zero; "All quiet" when it all is. To fit
 * `maxWidthPx`, the gaps narrow first, then the words after ■, ● and ▶ go (each mark means one thing).
 */
export function glanceText(g: GlanceCounts, maxWidthPx?: number): string {
  const groups = [
    g.ask ? [`${MARK.ask} ${g.ask}`, ` ${g.ask === 1 ? 'needs' : 'need'} you`] : null,
    g.run ? [`${MARK.run} ${g.run}`, ' running'] : null,
    g.fresh ? [`${MARK.new} ${g.fresh}`, ' new'] : null,
    g.failed ? [`${MARK.fail} ${g.failed}`, ' failed'] : null,
  ].filter((x): x is string[] => x !== null)
  if (!groups.length) return 'All quiet'
  /** The text with the words of the last `terse` groups left out (never "need you"). */
  const text = (gap: string, terse: number) => groups.map(([mark, words], i) => (i >= groups.length - terse && !(g.ask && i === 0) ? mark : mark + words)).join(gap)
  if (maxWidthPx === undefined) return text('   ', 0)
  const tries = [text('   ', 0), ...groups.map((_, terse) => text('  ', terse))]
  return tries.find(t => clipWidth(t, maxWidthPx) === t) ?? clipWidth(text('  ', groups.length), maxWidthPx)
}
