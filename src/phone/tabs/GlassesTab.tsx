import { useState } from 'react'
import { Button } from 'even-toolkit/web/button'
import { Input } from 'even-toolkit/web/input'
import { Select } from 'even-toolkit/web/select'
import { Textarea } from 'even-toolkit/web/textarea'
import { Toggle } from 'even-toolkit/web/toggle'
import type { Fleet, FleetState } from '../../fleet'
import {
  BUDGETS, CLOCKS, DENSITIES, isThreadPage, LIMIT_THRESHOLDS, LIST_FIELDS, PAGE_UPDATES, PAGES,
  type AlertSettings, type ClockFormat, type Density, type ListField, type Page, type PageUpdates,
} from '../../settings'
import { Row, Section, ToggleRow, type Toast } from '../ui'

const UPDATE_OPTIONS = PAGE_UPDATES.map(u => ({ value: u.value, label: u.label }))

const toggleField = (fields: ListField[], field: ListField, on: boolean): ListField[] =>
  LIST_FIELDS.map(f => f.value).filter(v => (v === field ? on : fields.includes(v)))

/** Everything about the glasses: which pages they have, how they look, and what they tell you. */
export function GlassesTab({ fleet, state, onToast }: { fleet: Fleet; state: FleetState; onToast: (t: Toast) => void }) {
  const s = state.settings
  const a = s.alerts
  const setAlerts = (patch: Partial<AlertSettings>) => void fleet.updateSettings({ alerts: { ...a, ...patch } })
  const [idea, setIdea] = useState('')
  const [updates, setUpdates] = useState<PageUpdates>('timer')
  const [busy, setBusy] = useState(false)
  const [adopt, setAdopt] = useState('')
  const label = (page: Page) => (isThreadPage(page) ? s.threadPages.find(p => p.id === page)?.title ?? 'Page' : PAGES.find(p => p.value === page)?.label ?? page)
  const candidates = [...state.threads, ...state.others].filter(t => !s.threadPages.some(p => p.machineId === t.machineId && p.threadId === t.id))
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true)
    try { await work(); onToast({ text: done, ok: true }) } catch (error) { onToast({ text: error instanceof Error ? error.message : String(error), ok: false }) }
    setBusy(false)
  }
  return (
    <>
      <Section label="Pages" note="On the glasses, tap then hold opens the menu, where you switch pages; double tap goes back to the page they open on.">
        {PAGES.map(p => <ToggleRow key={p.value} label={p.label} hint={p.hint} checked={s.pages.includes(p.value)} onChange={on => void fleet.setPageEnabled(p.value, on)} />)}
        <Row label="Open on">
          <Select value={s.startPage} options={s.pages.map(p => ({ value: p, label: label(p) }))} onValueChange={startPage => void fleet.updateSettings({ startPage: startPage as Page })} />
        </Row>
        <ToggleRow label="Answer from the dashboard" hint="On a line that needs you, tap twice to allow, or pick Allow or Deny in the menu." checked={s.dashboardActions} onChange={dashboardActions => void fleet.updateSettings({ dashboardActions })} />
      </Section>

      {s.threadPages.length > 0 && (
        <Section label="Your pages" note="Changing how a page updates tells its thread.">
          {s.threadPages.map(p => (
            <div key={p.id} className="bg-surface px-4 py-3 space-y-2">
              <div className="flex items-center gap-3">
                <Input value={p.title} onChange={e => void fleet.renamePage(p.id, e.target.value)} aria-label="Page name" className="min-w-0 flex-1" />
                <label><span className="sr-only">Show {p.title} on the glasses</span><Toggle checked={s.pages.includes(p.id)} onChange={on => void fleet.setPageEnabled(p.id, on)} /></label>
              </div>
              <div className="flex items-center justify-between gap-3">
                <Select value={p.updates} options={UPDATE_OPTIONS} onValueChange={v => void fleet.setPageUpdates(p.id, v as PageUpdates)} />
                <Button size="sm" variant="ghost" onClick={() => void fleet.removePage(p.id)}>Remove</Button>
              </div>
              <p className="text-[13px] text-text-dim m-0">{state.machines.find(m => m.id === p.machineId)?.label ?? 'Unpaired machine'}</p>
            </div>
          ))}
        </Section>
      )}

      <Section label="Make a page" note="A thread builds the page and keeps it current; hold to talk on the page to change it.">
        <div className="bg-surface p-3 space-y-2">
          <Textarea value={idea} onChange={e => setIdea(e.target.value)} rows={2} placeholder="My open PRs and CI status" aria-label="What the new page should show" />
          <div className="flex items-center justify-between gap-3">
            <Select value={updates} options={UPDATE_OPTIONS} onValueChange={v => setUpdates(v as PageUpdates)} />
            <Button size="sm" disabled={!idea.trim() || busy} onClick={() => void run(async () => { await fleet.makePage(idea.trim(), updates); setIdea('') }, 'Page added. Its thread is building it now.')}>Make page</Button>
          </div>
        </div>
        {candidates.length > 0 && (
          <Row label="Use a thread" hint="Turns a thread you already have into a page.">
            <Select
              value={adopt}
              placeholder="Pick a thread"
              options={candidates.slice(0, 30).map(t => ({ value: `${t.machineId}\u0000${t.id}`, label: t.title }))}
              onValueChange={v => {
                setAdopt(v)
                const [machineId, threadId] = v.split('\u0000')
                void run(() => fleet.adoptPage(machineId, threadId, updates), 'Page added.').then(() => setAdopt(''))
              }}
            />
          </Row>
        )}
      </Section>

      <Section label="Display">
        <Row label="Density" hint="Compact fits more and drops the gaps between chat messages.">
          <Select value={s.density} options={DENSITIES} onValueChange={density => void fleet.updateSettings({ density: density as Density })} />
        </Row>
        <Row label="Clock" hint="At the top right of every page and thread.">
          <Select value={s.clock} options={CLOCKS} onValueChange={clock => void fleet.updateSettings({ clock: clock as ClockFormat })} />
        </Row>
        <ToggleRow label="Per-model limits" hint="Limits for one model, like “Weekly · Fable”, on Usage and in counts and warnings." checked={s.perModelLimits} onChange={perModelLimits => void fleet.updateSettings({ perModelLimits })} />
      </Section>

      <Section label="Beside each thread in the list" note="Shown after the title when there is room.">
        {LIST_FIELDS.map(f => (
          <ToggleRow key={f.value} label={f.label} hint={f.hint} checked={s.listFields.includes(f.value)} onChange={on => void fleet.updateSettings({ listFields: toggleField(s.listFields, f.value, on) })} />
        ))}
      </Section>

      <Section label="Alerts" note="An alert replaces the top row for a few seconds; in a thread, on the dashboard or on Usage, the menu opens what it is about.">
        <ToggleRow label="A thread needs me" hint="It asks a question or wants an approval." checked={a.needsYou} onChange={needsYou => setAlerts({ needsYou })} />
        <ToggleRow label="A thread finishes" checked={a.finished} onChange={finished => setAlerts({ finished })} />
        <ToggleRow label="A thread fails" checked={a.failed} onChange={failed => setAlerts({ failed })} />
        <ToggleRow label="One of my pages is rewritten" checked={a.pageUpdated} onChange={pageUpdated => setAlerts({ pageUpdated })} />
      </Section>

      <Section label="Limits and spend" note="With several accounts, a limit warning waits until they are nearly all used.">
        <Row label="Warn when a limit passes">
          <Select
            value={String(a.limitPercent)}
            options={LIMIT_THRESHOLDS.map(v => ({ value: String(v), label: v === 0 ? 'Never' : `${v}% used` }))}
            onValueChange={v => setAlerts({ limitPercent: Number(v) })}
          />
        </Row>
        <Row label="Daily budget" hint="The header shows today's spend once it reaches this.">
          <Select
            value={String(s.dailyBudget)}
            options={BUDGETS.map(v => ({ value: String(v), label: v === 0 ? 'No budget' : `$${v} a day` }))}
            onValueChange={v => void fleet.updateSettings({ dailyBudget: Number(v) })}
          />
        </Row>
      </Section>
    </>
  )
}
