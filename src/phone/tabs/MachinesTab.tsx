import { useEffect, useMemo, useState } from 'react'
import { Button } from 'even-toolkit/web/button'
import { IcEditCopy } from 'even-toolkit/web/icons/svg-icons'
import { Input } from 'even-toolkit/web/input'
import { ListItem } from 'even-toolkit/web/list-item'
import { StatusDot } from 'even-toolkit/web/status-dot'
import { CANDIDATE_ORIGINS, DEFAULT_SERVER } from '../../config'
import type { Fleet, FleetState, FoundMachine } from '../../fleet'
import { normalizeCustomOrigins, normalizeOrigin } from '../../settings'
import type { DiagStep } from '../../t3/diagnose'
import { APP_VERSION, Diagnostics, EXAMPLE_SERVER, PairForm, REPO_URL, Section, type Toast } from '../ui'

/** The command that makes a pairing code with every scope the app can use. Only the first two are needed. */
export const PAIR_COMMAND = 't3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope diagnostics:read --scope providers:manage'

/** Paired machines, ones found nearby, custom server/widget config, and adding more. */
export function MachinesTab({ fleet, state, onToast }: { fleet: Fleet; state: FleetState; onToast: (t: Toast) => void }) {
  const candidates = useMemo(
    () => [...new Set([...CANDIDATE_ORIGINS, ...state.settings.customOrigins])],
    [state.settings.customOrigins],
  )
  const [found, setFound] = useState<FoundMachine[]>([])
  useEffect(() => {
    if (!candidates.length) { setFound([]); return }
    let live = true
    const scan = () => fleet.discover(candidates).then(f => live && setFound(f))
    void scan()
    const timer = setInterval(scan, 20_000)
    return () => { live = false; clearInterval(timer) }
  }, [fleet, state.machines.length, candidates])

  const [diag, setDiag] = useState<Record<string, DiagStep[] | 'running'>>({})
  const test = (id: string) => {
    setDiag(d => ({ ...d, [id]: 'running' }))
    void fleet.diagnose(id).then(steps => setDiag(d => ({ ...d, [id]: steps })))
  }
  const [addOpen, setAddOpen] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [originsText, setOriginsText] = useState(() => state.settings.customOrigins.join(', '))
  const [widgetInput, setWidgetInput] = useState(() => state.settings.widgetServer)

  useEffect(() => { setOriginsText(state.settings.customOrigins.join(', ')) }, [state.settings.customOrigins])
  useEffect(() => { setWidgetInput(state.settings.widgetServer) }, [state.settings.widgetServer])

  const copy = () => navigator.clipboard.writeText(PAIR_COMMAND).then(
    () => onToast({ text: 'Copied', ok: true }),
    () => onToast({ text: 'Could not copy. Select the command instead.', ok: false }),
  )

  const saveCustom = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmedWidget = widgetInput.trim()
    const normalizedWidget = trimmedWidget ? normalizeOrigin(trimmedWidget) : ''
    if (trimmedWidget && !normalizedWidget) {
      onToast({ text: 'Enter a valid HTTPS adapter address.', ok: false })
      return
    }
    const customOrigins = normalizeCustomOrigins(originsText)
    await fleet.updateSettings({ customOrigins, widgetServer: normalizedWidget })
    onToast({ text: 'Saved custom addresses', ok: true })
  }

  const activeWidgetOrigin = state.settings.widgetServer || DEFAULT_SERVER
  const widgetSummary = state.widget.state === 'linked'
    ? 'Linked'
    : state.widget.state === 'linking'
      ? 'Linking…'
      : state.widget.state === 'failed'
        ? `Not linked · ${state.widget.reason}`
        : activeWidgetOrigin
          ? 'Ready to link'
          : 'Optional self-hosted adapter'

  return (
    <>
      {state.machines.length > 0 && (
        <Section label="Machines" note="Swipe a machine left to remove it.">
          {state.machines.map(m => (
            <div key={m.id}>
              <ListItem
                title={m.label}
                subtitle={[m.host, m.link === 'live' ? 'Connected' : m.link === 'retrying' ? 'Reconnecting' : 'Connecting', m.canOperate ? '' : 'Read-only'].filter(Boolean).join(' · ')}
                leading={<StatusDot connected={m.link === 'live'} />}
                trailing={<Button size="sm" variant="secondary" onClick={() => test(m.id)}>Test</Button>}
                onDelete={() => { if (confirm(`Disconnect ${m.label}?`)) return fleet.remove(m.id) }}
              />
              {diag[m.id] && <Diagnostics steps={diag[m.id]} />}
            </div>
          ))}
          {state.widget.state !== 'off' && (
            <p className="m-0 px-1 py-2 text-[13px] text-text-dim">
              Dashboard widget: {state.widget.state === 'failed' ? `not linked, ${state.widget.reason}` : state.widget.state === 'linking' ? 'linking…' : 'linked'}
            </p>
          )}
        </Section>
      )}

      <Section label="Add a machine" note="Run this on the machine with T3 and enter the code it prints; the last two scopes add spend and reset credits.">
        <div className="bg-surface px-4 py-3 flex items-center gap-3">
          <code className="min-w-0 flex-1 font-mono text-[13px] break-words select-all">{PAIR_COMMAND}</code>
          <Button size="icon" variant="secondary" onClick={() => void copy()} aria-label="Copy the command"><IcEditCopy width={20} height={20} /></Button>
        </div>
        {found.map(f => <PairForm key={f.origin} fleet={fleet} origin={f.origin} label={`${f.label} found nearby`} />)}
        {(addOpen || (!state.machines.length && !found.length))
          ? <PairForm fleet={fleet} />
          : <ListItem title="Add a machine by address" onPress={() => setAddOpen(true)} />}
        {!fleet.demoActive && <ListItem title="Try the demo" subtitle="Sample threads, no server needed" onPress={() => void fleet.startDemo()} />}
      </Section>

      <Section
        label="Custom servers & integrations"
        note="Store builds reach Tailscale (*.ts.net) servers out of the box. For a custom domain, Dashboard widget, or ContextOS notification gating, self-pack with .env.personal.local (see README)."
      >
        <ListItem
          title="Custom addresses & widget adapter"
          subtitle={widgetSummary}
          onPress={() => setCustomOpen(open => !open)}
        />
        {customOpen && (
          <form onSubmit={e => void saveCustom(e)} className="bg-surface px-4 py-3 space-y-3" autoComplete="off">
            <div className="space-y-1">
              <label className="block text-[13px] text-text-dim" htmlFor="custom-origins">Saved server addresses (comma-separated HTTPS)</label>
              <Input
                id="custom-origins"
                value={originsText}
                onChange={e => setOriginsText(e.target.value)}
                placeholder={EXAMPLE_SERVER}
                inputMode="url"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[13px] text-text-dim" htmlFor="widget-server">Widget & notifications adapter URL (optional)</label>
              <Input
                id="widget-server"
                value={widgetInput}
                onChange={e => setWidgetInput(e.target.value)}
                placeholder={DEFAULT_SERVER || EXAMPLE_SERVER}
                inputMode="url"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Button type="submit" size="sm">Save</Button>
              {activeWidgetOrigin && (
                <Button type="button" size="sm" variant="secondary" onClick={() => void fleet.relinkWidget().then(() => onToast({ text: 'Widget link refreshed', ok: true }))}>
                  Relink widget
                </Button>
              )}
            </div>
          </form>
        )}
      </Section>

      <p className="mt-8 px-1 text-[13px] text-text-dim">
        T3 Code G2 v{APP_VERSION} · Open source (MIT): <a href={REPO_URL} target="_blank" rel="noreferrer" className="text-text underline break-words">{REPO_URL.replace(/^\w+:\/\//, '')}</a>
      </p>
    </>
  )
}
