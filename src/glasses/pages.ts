import { MARK, NO_MARK } from '../glance'
import type { PendingRequest } from '../t3/activity'
import { isMissing, type DailySpend, type Insights, type ScheduledTask } from '../t3/insights'
import { accountOrder, dedupeAccounts, families, freeAt, isFree, isFull, meterSummaries, shortNames, type LimitAccount, type ProviderMeter } from '../t3/limits'
import { isBusy } from '../t3/pinned'
import type { PinnedThread } from '../t3/types'
import { clock, span } from '../time'
import { charWidth, fitWidth, SAFETY_PX, textWidth } from './font'
import { listLabel, type ListItem } from './screens'

/** One line of a text page. `select` makes it a choice (the key of what it picks). */
export interface PageLine {
  text: string
  select?: string
  dim?: boolean
}

export function money(usd: number): string {
  if (usd >= 1000) return `$${(usd / 1000).toFixed(1)}k`
  if (usd >= 100) return `$${Math.round(usd)}`
  return `$${usd.toFixed(2)}`
}

export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(n)
}

/** A meter of `cells`: thick for what is left, thin for what is used, so a long bar means plenty. */
export function meter(percentLeft: number, cells = 8): string {
  const left = Math.max(0, Math.min(cells, Math.round((percentLeft / 100) * cells)))
  return '━'.repeat(left) + '─'.repeat(cells - left)
}

/** Pads with spaces to roughly `px` wide, so columns line up in the proportional font. */
export function padTo(text: string, px: number): string {
  const fitted = textWidth(text) <= px - charWidth(' ') ? text : fitWidth(text, px - charWidth(' ') + SAFETY_PX)
  return fitted + ' '.repeat(Math.max(1, Math.round((px - textWidth(fitted)) / charWidth(' '))))
}

const shortModel = (model: string) => model.replace(/^claude-/, '').replace(/^models\//, '')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export interface PageMachine {
  id: string
  label: string
  online: boolean
  insights: Insights
}

// --- usage ----------------------------------------------------------------------------------

/** Every account across machines, each once. */
export function usageAccounts(machines: PageMachine[]): LimitAccount[] {
  return dedupeAccounts(machines.map(m => (m.insights.limits && !isMissing(m.insights.limits) ? m.insights.limits : [])))
}

/** The key of a choosable provider line on the overview. */
export const familyKey = (driver: string) => `fam:${driver}`
/** The key of a choosable account line. */
export const accountKey = (key: string) => `acct:${key}`
export const SPEND_KEY = 'info:spend'

/** Combined 7-day daily spend across all reporting machines for the Usage bar chart. */
export function combinedDailySpend(machines: PageMachine[]): DailySpend[] {
  const byDay = new Map<string, DailySpend>()
  for (const m of machines) {
    const u = m.insights.usage
    if (!u || isMissing(u) || !u.daily?.length) continue
    for (const d of u.daily) {
      const prev = byDay.get(d.day)
      byDay.set(d.day, prev
        ? { day: d.day, costUsd: prev.costUsd + d.costUsd, tokens: prev.tokens + d.tokens }
        : { ...d })
    }
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-7)
}

/** Combined week spend & cached share across reporting machines. */
export function combinedSpendStats(machines: PageMachine[]): { today: number | null; week: number | null; cachedShare: number | null; topModels: Array<{ model: string; costUsd: number }> } {
  const spends = machines.map(m => m.insights.usage).filter((u): u is Exclude<typeof u, null | { missing: string }> => Boolean(u) && !isMissing(u))
  if (!spends.length) return { today: null, week: null, cachedShare: null, topModels: [] }
  const today = spends.reduce((s, u) => s + u.today.costUsd, 0)
  const week = spends.reduce((s, u) => s + u.week.costUsd, 0)
  const weekTokens = spends.reduce((s, u) => s + u.week.tokens, 0)
  const cachedShare = weekTokens > 0
    ? spends.reduce((s, u) => s + u.week.cachedShare * u.week.tokens, 0) / weekTokens
    : spends[0].today.cachedShare
  const byModel = new Map<string, number>()
  for (const u of spends) for (const m of u.models) byModel.set(m.model, (byModel.get(m.model) ?? 0) + m.costUsd)
  const topModels = [...byModel].map(([model, costUsd]) => ({ model, costUsd })).sort((a, b) => b.costUsd - a.costUsd)
  return { today, week, cachedShare, topModels }
}

/**
 * Formats one provider meter row for the native smooth-scrolling list under the circular rings,
 * in Takashi's scannable rhythm: `Claude  5h 36% 59m · 7d 65% · 2/6 free`.
 */
export function meterRowText(m: ProviderMeter): string {
  const parts: string[] = []
  const fmtWin = (w: ProviderMeter['primary']) => `${w.tag} ${w.usedPercent}%${w.reset ? ` ${w.reset}` : ''}`
  parts.push(fmtWin(m.primary))
  if (m.secondary) parts.push(fmtWin(m.secondary))
  if (m.counted > 1) parts.push(`${m.free}/${m.counted} free`)
  if (m.credits > 0) parts.push(`${m.credits} cr`)
  return `${m.provider}  ${parts.join(' · ')}`
}

/**
 * Native smooth-scrolling list items below the circular AI Usage Meter rings:
 * one tappable row per provider (tap -> drill into Accounts & Reset Credits), followed by
 * 7-day spend and top models so nothing at the bottom of Usage is ever cut off.
 */
export function usageItems(machines: PageMachine[], now: number): ListItem[] {
  const accounts = usageAccounts(machines)
  const meters = meterSummaries(accounts, now)
  const items: ListItem[] = meters.map(m => ({ key: familyKey(m.driver), label: listLabel(meterRowText(m)) }))

  const stats = combinedSpendStats(machines)
  if (stats.today !== null && stats.week !== null) {
    const cache = stats.cachedShare !== null ? ` · ${Math.round(stats.cachedShare * 100)}% cached` : ''
    items.push({ key: `${SPEND_KEY}:totals`, label: listLabel(`Spend  ${money(stats.today)} today · ${money(stats.week)} 7d${cache}`) })
    if (stats.topModels.length) {
      const top = stats.topModels.slice(0, 3).map(x => `${shortModel(x.model)} ${money(x.costUsd)}`).join(' · ')
      items.push({ key: `${SPEND_KEY}:models`, label: listLabel(`Top  ${top}`) })
    }
  }
  return items
}

function overviewLines(accounts: LimitAccount[], now: number): PageLine[] {
  const lines: PageLine[] = []
  for (const f of families(accounts).filter(f => f.counted > 0)) {
    const credits = f.credits ? ` · ${plural(f.credits, 'reset credit')}` : ''
    const head = f.counted > 1
      ? `${padTo(f.provider, 80)}${f.free} of ${f.counted} free${f.nextFree ? ` · next free in ${span(f.nextFree.at - now)}` : ''}${credits}`
      : `${padTo(f.provider, 80)}${f.accounts[0].plan ?? f.accounts[0].name}${credits}`
    lines.push({ text: head, select: familyKey(f.driver) })
    for (const w of f.windows) {
      const left = Math.round(100 - w.usedPercent)
      const room = f.counted > 1 ? `${w.withRoom}/${w.accounts} free` : ''
      const reset = w.firstReset ? span(w.firstReset.at - now) : ''
      lines.push({ text: `${padTo('', 24)}${padTo(w.label, 128)}${meter(left, 5)} ${padTo(`${left}% left`, 88)}${[room, reset].filter(Boolean).join(' · ')}`, dim: true })
    }
  }
  const reporting = new Set(accounts.filter(a => a.windows.length).map(a => a.driver))
  const quiet = [...new Set(accounts.filter(a => !a.windows.length && !reporting.has(a.driver)).map(a => a.provider))]
  if (quiet.length) lines.push({ text: `${quiet.join(', ')}: no limits reported`, dim: true })
  return lines
}

/**
 * A provider's accounts, one native list item each, free ones first: `finley · 88% left`, or for a
 * blocked one `■ casey · back in 59m · session`. Reset credits come last.
 */
export function accountItems(accounts: LimitAccount[], driver: string, now: number): ListItem[] {
  const family = families(accounts).find(f => f.driver === driver)
  if (!family) return []
  const names = shortNames(family.accounts)
  return accountOrder(family.accounts.filter(a => a.windows.length)).map(a => {
    const name = names.get(a.key) ?? a.name
    const credits = a.credits ? ` · ${plural(a.credits, 'credit')}` : ''
    const back = freeAt(a)
    const blocking = a.windows.filter(isFull).sort((x, y) => Date.parse(y.resetsAt ?? '') - Date.parse(x.resetsAt ?? ''))[0]
    const state = isFree(a)
      ? `${NO_MARK} ${name} · ${Math.round(100 - Math.max(0, ...a.windows.map(w => w.usedPercent)))}% left`
      : `${MARK.fail} ${name} · ${back === null ? 'blocked' : `back in ${span(back - now)}`}${blocking ? ` · ${blocking.label.toLowerCase()}` : ''}`
    return { key: accountKey(a.key), label: listLabel(state + credits) }
  })
}

export function usageLines(machines: PageMachine[], now: number): PageLine[] {
  const accounts = usageAccounts(machines)
  const lines: PageLine[] = []
  const states = machines.map(m => m.insights.limits)
  if (accounts.length) lines.push(...overviewLines(accounts, now))
  else if (states.every(l => !l)) lines.push({ text: 'Limits: loading…', dim: true })
  else {
    const reason = states.find(isMissing)
    lines.push({ text: reason && isMissing(reason) ? `Limits: ${reason.missing}` : 'No usage limits reported.', dim: true })
  }

  const several = machines.length > 1
  for (const m of machines) {
    const usage = m.insights.usage
    const prefix = several ? `${m.label}  ` : ''
    if (!usage) lines.push({ text: `${prefix}Spend: loading…`, dim: true })
    else if (isMissing(usage)) lines.push({ text: `${prefix}Spend: ${usage.missing}`, dim: true })
    else {
      const t = usage.today, w = usage.week
      const cached = (x: typeof t) => `${padTo(money(x.costUsd), 80)}${padTo(`${tokens(x.tokens)} tokens`, 130)}${Math.round(x.cachedShare * 100)}% cached`
      lines.push({ text: `${several ? `${padTo(m.label, 130)}${padTo('today', 60)}` : padTo('Today', 80)}${cached(t)}` })
      lines.push({ text: `${several ? `${padTo('', 130)}${padTo('7 days', 60)}` : padTo('7 days', 80)}${cached(w)}` })
      if (usage.models.length && !several) {
        lines.push({ text: `${padTo('Top', 80)}${usage.models.slice(0, 3).map(x => `${shortModel(x.model)} ${money(x.costUsd)}`).join(' · ')}`, dim: true })
      }
    }
  }
  return lines
}

// --- dashboard ------------------------------------------------------------------------------

export interface DashboardInput {
  threads: PinnedThread[]
  step: (t: PinnedThread) => string | null
  request?: (t: PinnedThread) => PendingRequest | null
  budget?: number
  actions?: boolean
  machines: PageMachine[]
  now: number
}

export const askKey = (t: { machineId: string; id: string }) => `ask:${t.machineId}:${t.id}`
export const runKey = (t: { machineId: string; id: string }) => `run:${t.machineId}:${t.id}`
export const OPEN_USAGE_KEY = 'nav:usage'
export const OPEN_TASKS_KEY = 'nav:tasks'

const APPROVAL_VERB: Record<string, (detail: string) => string> = {
  'Run a command?': detail => `run ${detail}`,
  'Read a file?': detail => `read ${detail}`,
  'Change files?': () => 'edit files',
}

export function requestSummary(request: PendingRequest | null | undefined): string {
  if (!request) return ''
  if (request.kind === 'question') return request.questions[0]?.question ?? 'a question'
  const detail = request.detail.split('\n')[0].trim()
  const verb = APPROVAL_VERB[request.what]
  return (verb ? verb(detail) : `${request.what.replace(/\?$/, '').toLowerCase()}${detail ? ` ${detail}` : ''}`).trim()
}

export function approvalDecisions(request: Extract<PendingRequest, { kind: 'approval' }>): { allow: string; deny: string } {
  const decisions = request.options.map(o => o.decision)
  const isDeny = (d: string) => /decline|deny|reject|cancel/i.test(d)
  return {
    allow: decisions.includes('accept') ? 'accept' : decisions.find(d => !isDeny(d)) ?? decisions[0] ?? 'accept',
    deny: decisions.find(d => d === 'decline') ?? decisions.find(isDeny) ?? 'decline',
  }
}

/**
 * Actionable native smooth-scrolling list items below the Dashboard's 3 rounded glance cards:
 * waiting threads (tap -> answer/open), running threads (tap -> open News reader), next scheduled
 * run (tap -> Tasks), and quick jump to Usage.
 */
export function dashboardItems({ threads, step, request, machines, now }: DashboardInput): ListItem[] {
  const items: ListItem[] = []
  for (const t of threads.filter(t => t.needsInput || t.status === 'waiting').slice(0, 6)) {
    const what = requestSummary(request?.(t))
    items.push({ key: askKey(t), label: listLabel(`${MARK.ask} ${t.title}${what ? ` · ${what}` : ''}`) })
  }
  for (const t of threads.filter(t => isBusy(t.status) && !t.needsInput && t.status !== 'waiting').slice(0, 4)) {
    const doing = step(t)
    items.push({ key: runKey(t), label: listLabel(`${MARK.run} ${t.title}${doing ? ` · ${doing}` : ''}`) })
  }
  const next = machines.flatMap(m => (m.insights.scheduled && !isMissing(m.insights.scheduled) ? m.insights.scheduled : []))
    .filter((t): t is ScheduledTask & { nextRunAt: string } => t.enabled && t.nextRunAt !== null)
    .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt))[0]
  if (next) {
    items.push({ key: OPEN_TASKS_KEY, label: listLabel(`Next  ${next.title} · in ${span(Date.parse(next.nextRunAt) - now)}`) })
  }
  const meters = meterSummaries(usageAccounts(machines), now)
  if (meters.length) {
    const summary = meters.slice(0, 3).map(m => `${m.provider} ${m.primary.usedPercent}%`).join(' · ')
    items.push({ key: OPEN_USAGE_KEY, label: listLabel(`Usage  ${summary}`) })
  }
  if (!items.length) {
    items.push({ key: OPEN_USAGE_KEY, label: listLabel('All quiet · open Usage') })
  }
  return items
}

export function dashboardLines({ threads, step, request, budget = 0, actions = false, machines, now }: DashboardInput): PageLine[] {
  const lines: PageLine[] = []
  for (const t of threads.filter(t => t.needsInput || t.status === 'waiting').slice(0, 4)) {
    const what = requestSummary(request?.(t))
    lines.push({ text: `${MARK.ask} ${t.title}${what ? ` · ${what}` : ''}`, ...(actions ? { select: askKey(t) } : {}) })
  }
  for (const t of threads.filter(t => isBusy(t.status) && !t.needsInput && t.status !== 'waiting').slice(0, 3)) {
    const doing = step(t)
    const timer = t.runStartedAt ? `  ${clock(now - Date.parse(t.runStartedAt))}` : ''
    lines.push({ text: `${MARK.run} ${t.title}${timer}${doing ? ` · ${doing}` : ''}`, dim: true })
  }
  if (lines.length) lines.push({ text: '' })

  const labelW = Math.max(95, ...machines.map(m => textWidth(m.label) + 15))
  const spends = machines.map(m => m.insights.usage).filter((u): u is Exclude<typeof u, null | { missing: string }> => Boolean(u) && !isMissing(u))
  if (spends.length) {
    const week = spends.reduce((s, u) => s + u.week.costUsd, 0)
    const budgetNote = budget > 0 ? ` of $${budget}` : ''
    lines.push({ text: `${padTo('Spend', labelW)}${money(todaySpend(machines) ?? 0)}${budgetNote} today · ${money(week)} in 7 days` })
  }

  const pools = families(usageAccounts(machines)).filter(f => f.counted > 0).map(f => `${f.provider} ${f.free}/${f.counted} free`)
  if (pools.length) lines.push({ text: `${padTo('Limits', labelW)}${pools.join(' · ')}` })

  const next = machines.flatMap(m => (m.insights.scheduled && !isMissing(m.insights.scheduled) ? m.insights.scheduled : []))
    .filter((t): t is ScheduledTask & { nextRunAt: string } => t.enabled && t.nextRunAt !== null)
    .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt))[0]
  if (next) lines.push({ text: `${padTo('Next run', labelW)}${next.title} in ${span(Date.parse(next.nextRunAt) - now)}` })

  for (const m of machines) {
    const host = m.insights.host
    const stats = !m.online ? 'offline'
      : host && !isMissing(host) ? `CPU ${host.cpu === null ? '?' : Math.round(host.cpu * 100)}% · RAM ${Math.round(host.usedMemoryBytes / 1e9)} of ${Math.round(host.totalMemoryBytes / 1e9)} GB`
      : ''
    lines.push({ text: `${padTo(m.label, labelW)}${stats}`.trimEnd() })
  }
  return lines
}

export function todaySpend(machines: Array<{ insights: Insights }>): number | null {
  let total: number | null = null
  for (const m of machines) {
    const usage = m.insights.usage
    if (usage && !isMissing(usage)) total = (total ?? 0) + usage.today.costUsd
  }
  return total
}

// --- scheduled tasks ----------------------------------------------------------------------------

export const taskKey = (machineId: string, taskId: string) => `task:${machineId}:${taskId}`
const failedRun = (t: ScheduledTask) => /fail|error/i.test(t.lastRunStatus ?? '')

export function taskItems(machines: PageMachine[], now: number): ListItem[] {
  const several = machines.length > 1
  return machines.flatMap(m => {
    const tasks = m.insights.scheduled
    if (!tasks || isMissing(tasks)) return []
    return tasks.map(t => {
      const when = !t.enabled ? 'paused' : t.nextRunAt ? `in ${span(Date.parse(t.nextRunAt) - now)}` : 'done'
      const parts = [`${failedRun(t) ? MARK.fail : NO_MARK} ${t.title}`, when, failedRun(t) ? 'failed' : '', several ? m.label : '']
      return { key: taskKey(m.id, t.id), label: listLabel(parts.filter(Boolean).join(' · ')) }
    })
  })
}

export const taskSignature = (machines: PageMachine[]) => machines.flatMap(m => {
  const tasks = m.insights.scheduled
  return tasks && !isMissing(tasks) ? tasks.map(t => `${m.id}:${t.id}:${t.enabled}:${failedRun(t)}`) : [`${m.id}:${tasks ? tasks.missing : 'loading'}`]
}).join('|')

export function taskNotes(machines: PageMachine[]): PageLine[] {
  return machines.map(m => {
    const tasks = m.insights.scheduled
    const prefix = machines.length > 1 ? `${m.label}: ` : ''
    if (!tasks) return { text: `${prefix}Scheduled tasks: loading…`, dim: true }
    if (isMissing(tasks)) return { text: `${prefix}Scheduled tasks: ${tasks.missing}`, dim: true }
    return { text: `${prefix}No scheduled tasks. Ask a thread to schedule one.`, dim: true }
  })
}

export function pageWindow(count: number, top: number, rows: number, cursorLine: number): number {
  const last = Math.max(0, count - rows)
  const start = Math.max(0, Math.min(top, last))
  if (cursorLine < 0 || (cursorLine >= start && cursorLine < start + rows)) return start
  return Math.min(last, cursorLine - (cursorLine % rows))
}
