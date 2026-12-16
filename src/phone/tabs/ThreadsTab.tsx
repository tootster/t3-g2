import { useEffect, useState } from 'react'
import { ListItem } from 'even-toolkit/web/list-item'
import { StatGrid } from 'even-toolkit/web/stat-grid'
import type { Fleet, FleetState } from '../../fleet'
import { glance, markFor } from '../../glance'
import { money } from '../../glasses/pages'
import { isMissing } from '../../t3/insights'
import { dedupeAccounts, meterSummaries, visibleLimits, type ProviderMeter } from '../../t3/limits'
import type { PinnedThread } from '../../t3/types'
import { Section, ThreadRow, useTick, type Toast } from '../ui'

/** Each list shows this many threads until you ask for the rest. */
const LIMIT = 5

/** Crisp Even-style concentric SVG circular gauge matching the glasses' AI Usage Meter rings. */
function UsageRing({ meter }: { meter: ProviderMeter }) {
  const outerR = 26
  const innerR = 19.5
  const outerC = 2 * Math.PI * outerR
  const innerC = 2 * Math.PI * innerR
  const outerDash = outerC * (1 - meter.primary.usedPercent / 100)
  const innerDash = meter.secondary ? innerC * (1 - meter.secondary.usedPercent / 100) : innerC
  const reset = meter.primary.reset || meter.nextFree || meter.secondary?.reset || ''
  return (
    <div className="flex flex-col items-center gap-1.5 min-w-0">
      <div className="relative size-16 flex items-center justify-center">
        <svg viewBox="0 0 64 64" className="-rotate-90 size-full" aria-hidden="true">
          <circle cx="32" cy="32" r={outerR} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="5" />
          <circle
            cx="32" cy="32" r={outerR} fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round"
            strokeDasharray={outerC} strokeDashoffset={outerDash}
          />
          {meter.secondary && (
            <>
              <circle cx="32" cy="32" r={innerR} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="3" />
              <circle
                cx="32" cy="32" r={innerR} fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="3" strokeLinecap="round"
                strokeDasharray={innerC} strokeDashoffset={innerDash}
              />
            </>
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className="text-[14px] font-semibold tabular-nums">{meter.primary.usedPercent}%</span>
          <span className="text-[9px] uppercase tracking-wider text-text-dim mt-0.5">{meter.primary.tag}</span>
        </div>
      </div>
      <div className="text-center leading-tight">
        <div className="text-[13px] font-medium truncate">{meter.provider}</div>
        <div className="text-[11px] text-text-dim tabular-nums">
          {[reset, meter.counted > 1 ? `${meter.free}/${meter.counted}` : ''].filter(Boolean).join(' · ') || `${meter.primary.leftPercent}% left`}
        </div>
      </div>
    </div>
  )
}

function ThreadList({ title, empty, threads, multi, onOpen }: { title: string; empty: string; threads: PinnedThread[]; multi: boolean; onOpen: (t: PinnedThread) => void }) {
  const [all, setAll] = useState(false)
  return (
    <Section label={title}>
      {threads.length
        ? (
          <>
            {(all ? threads : threads.slice(0, LIMIT)).map(t => <ThreadRow key={`${t.machineId}:${t.id}`} thread={t} multi={multi} onOpen={() => onOpen(t)} />)}
            {threads.length > LIMIT && <ListItem title={all ? 'Show fewer' : `Show ${threads.length - LIMIT} more`} onPress={() => setAll(v => !v)} />}
          </>
        )
        : <div className="bg-surface px-4 py-4 text-[15px] text-text-dim">{empty}</div>}
    </Section>
  )
}

const groupOf = (t: PinnedThread) => {
  const mark = markFor(t.status, t.needsInput, false)
  return mark === 'ask' || mark === 'run' ? mark : 'rest'
}

/** Your threads and AI usage rings at a glance, what needs you first. Tap a thread to open it on the glasses. */
export function ThreadsTab({ fleet, state, onToast }: { fleet: Fleet; state: FleetState; onToast: (t: Toast) => void }) {
  const every = [...state.threads, ...state.others]
  useTick(every.some(t => t.runStartedAt))
  useEffect(() => {
    for (const m of state.machines) fleet.machine(m.id)?.refreshInsights(false, ['limits', 'usage'])
  }, [fleet, state.machines.length])

  const multi = state.machines.length > 1
  const counts = glance(every)
  const ask = every.filter(t => groupOf(t) === 'ask')
  const running = every.filter(t => groupOf(t) === 'run')
  const pinned = state.threads.filter(t => groupOf(t) === 'rest')
  const others = state.others.filter(t => groupOf(t) === 'rest')

  const accounts = dedupeAccounts(state.machines.map(m => {
    const raw = fleet.machine(m.id)?.insights.limits
    return raw && !isMissing(raw) ? visibleLimits(raw, state.settings.perModelLimits) : []
  }))
  const meters = meterSummaries(accounts, Date.now())
  const todayCost = state.machines.reduce<number | null>((sum, m) => {
    const u = fleet.machine(m.id)?.insights.usage
    return u && !isMissing(u) ? (sum ?? 0) + u.today.costUsd : sum
  }, null)

  const open = async (thread: PinnedThread) => {
    const result = await fleet.openOnGlasses(thread.machineId, thread.id)
    onToast(result === 'ok'
      ? { text: `Opened “${thread.title}” on your glasses`, ok: true }
      : { text: result === 'busy' ? 'Finish what you are doing on the glasses first' : 'Open this app from the glasses to connect them', ok: false })
  }
  const list = (title: string, threads: PinnedThread[], empty = '') => <ThreadList title={title} empty={empty} threads={threads} multi={multi} onOpen={open} />
  return (
    <>
      <StatGrid stats={[{ label: 'Need you', value: counts.ask }, { label: 'Running', value: counts.run }, { label: 'Failed', value: counts.failed }]} />
      {meters.length > 0 && (
        <Section label={todayCost !== null ? `AI Usage · ${money(todayCost)} today` : 'AI Usage'}>
          <div className="bg-surface px-4 py-4 grid grid-cols-3 gap-3">
            {meters.slice(0, 3).map(m => <UsageRing key={m.driver} meter={m} />)}
          </div>
        </Section>
      )}
      <p className="mt-2 px-1 text-[13px] text-text-dim">Tap a thread to open it on your glasses.</p>
      {ask.length > 0 && list('Needs you', ask)}
      {running.length > 0 && list('Running', running)}
      {(pinned.length > 0 || !state.threads.length) && list('Pinned', pinned, 'Pin a thread in T3 and it shows up here and on your glasses.')}
      {(others.length > 0 || !state.others.length) && list('Other chats', others, 'No other open threads.')}
    </>
  )
}
