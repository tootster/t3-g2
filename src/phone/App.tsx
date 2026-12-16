import { useEffect, useState, useSyncExternalStore } from 'react'
import { NavBar } from 'even-toolkit/web/nav-bar'
import { ScreenHeader } from 'even-toolkit/web/screen-header'
import { StatusDot } from 'even-toolkit/web/status-dot'
import { Toast as ToastBar } from 'even-toolkit/web/toast'
import type { Fleet, FleetState } from '../fleet'
import { GlassesTab } from './tabs/GlassesTab'
import { MachinesTab } from './tabs/MachinesTab'
import { ThreadsTab } from './tabs/ThreadsTab'
import { VoiceTab } from './tabs/VoiceTab'
import { useScrollFocusedIntoView, type Toast } from './ui'

const TABS = [
  { id: 'threads', label: 'Threads' },
  { id: 'glasses', label: 'Glasses' },
  { id: 'voice', label: 'Voice' },
  { id: 'machines', label: 'Machines' },
] as const
type TabId = typeof TABS[number]['id']
const isTab = (id: unknown): id is TabId => TABS.some(t => t.id === id)

const TAB_KEY = 't3g2.tab'
const readTab = (): TabId => {
  try {
    const saved = sessionStorage.getItem(TAB_KEY)
    return isTab(saved) ? saved : 'threads'
  } catch { return 'threads' }
}

function useFleet(fleet: Fleet): FleetState {
  return useSyncExternalStore(listener => fleet.subscribe(listener), () => fleet.state)
}

export function App({ fleet }: { fleet: Fleet }) {
  const state = useFleet(fleet)
  useScrollFocusedIntoView()

  const paired = state.machines.length > 0
  const [saved, setSaved] = useState<TabId>(readTab)
  // With nothing paired the only useful page is the one for pairing.
  const tab: TabId = paired ? saved : 'machines'
  const choose = (id: string) => {
    if (!isTab(id)) return
    setSaved(id)
    try { sessionStorage.setItem(TAB_KEY, id) } catch { /* private mode */ }
    window.scrollTo({ top: 0 })
  }

  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  const live = state.machines.filter(m => m.link === 'live').length
  const status = !paired ? 'Not connected' : live === state.machines.length ? 'Connected' : live ? `${live} of ${state.machines.length} connected` : 'Offline'

  return (
    <div className="flow-root min-h-screen bg-bg max-w-xl mx-auto">
      {paired && (
        <div className="sticky top-0 z-40 bg-bg">
          <NavBar items={[...TABS]} activeId={tab} onNavigate={choose} />
        </div>
      )}

      {/* The keyboard covers the bottom half of the screen: room to scroll the last fields above it, only while typing. */}
      <main className="px-3 pb-12 has-[input:focus,textarea:focus]:pb-[60vh]">
        <ScreenHeader
          title="T3 Code"
          actions={(
            <span className="flex items-center gap-2 text-[13px] text-text-dim">
              <StatusDot connected={paired && live === state.machines.length} />
              {state.phase === 'loading' ? 'Starting…' : status}
            </span>
          )}
        />
        {toast && (
          <div role="status" className="fixed inset-x-3 bottom-4 z-50 mx-auto max-w-xl">
            <ToastBar message={toast.text} variant={toast.ok ? 'info' : 'error'} />
          </div>
        )}
        {state.notice && <p className="mt-4 rounded-[6px] bg-negative-alpha px-4 py-3 text-[13px] text-negative">{state.notice}</p>}

        {tab === 'threads' && <ThreadsTab fleet={fleet} state={state} onToast={setToast} />}
        {tab === 'glasses' && <GlassesTab fleet={fleet} state={state} onToast={setToast} />}
        {tab === 'voice' && <VoiceTab fleet={fleet} state={state} />}
        {tab === 'machines' && <MachinesTab fleet={fleet} state={state} onToast={setToast} />}
      </main>
    </div>
  )
}
