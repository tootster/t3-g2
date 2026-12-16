import type { Net } from '../net'
import { currentStep, type FileDiff, type PendingRequest, type ThreadLive, type TodoStep } from './activity'
import { sortTasks, type Insights, type ResetOutcome } from './insights'
import type { LimitAccount } from './limits'
import type { LaunchInput } from './launch'
import { Machine, type Glance, type OpenThread } from './machine'
import type { ServerConfig } from './serverConfig'
import { fromSnapshot } from './shellStore'
import type { ThreadMessage, ThreadShell, ThreadStatus } from './types'

export const DEMO_ID = 'demo'
/** A demo thread that keeps a glasses page, shown as a page in the demo. */
export const DEMO_PAGE_THREAD = 'p1'

const DEMO_TRACE_DATA_URL = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1a1a1a"/><stop offset="100%" stop-color="#040404"/>
      </linearGradient>
      <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.72"/>
        <stop offset="100%" stop-color="#404040" stop-opacity="0.08"/>
      </linearGradient>
    </defs>
    <rect width="320" height="200" fill="url(#bg)"/>
    <g stroke="#444" stroke-width="1">
      <line x1="20" y1="44" x2="300" y2="44"/><line x1="20" y1="92" x2="300" y2="92"/>
      <line x1="20" y1="140" x2="300" y2="140"/>
    </g>
    <path d="M20,152 L66,138 L112,144 L158,62 L204,74 L250,154 L300,158 L300,174 L20,174 Z" fill="url(#area)"/>
    <polyline fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round" points="20,152 66,138 112,144 158,62 204,74 250,154 300,158"/>
    <circle cx="158" cy="62" r="7" fill="#fff"/>
    <circle cx="250" cy="154" r="6" fill="#ddd"/>
    <rect x="22" y="14" width="128" height="22" rx="6" fill="#fff"/>
    <text x="32" y="29" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" fill="#000">STRIPE IFRAME</text>
    <text x="300" y="29" text-anchor="end" font-family="Menlo,monospace" font-size="14" font-weight="700" fill="#ccc">20/20 PASS</text>
    <text x="158" y="48" text-anchor="middle" font-family="Menlo,monospace" font-size="13" font-weight="700" fill="#fff">2.1s race</text>
    <text x="250" y="136" text-anchor="middle" font-family="Menlo,monospace" font-size="13" font-weight="700" fill="#eee">180ms fix</text>
    <text x="22" y="190" font-family="Menlo,monospace" font-size="12" fill="#aaa">BEFORE: 7/8 CI</text>
    <text x="300" y="190" text-anchor="end" font-family="Menlo,monospace" font-size="12" font-weight="700" fill="#fff">AFTER: 20/20</text>
  </svg>`
)

const model = (instanceId: string, slug: string, effort?: string) => ({
  instanceId,
  model: slug,
  ...(effort ? { options: [{ id: 'effort', value: effort }] } : {}),
})

interface DemoThread {
  shell: ThreadShell
  messages: ThreadMessage[]
  /** Activity labels cycled while the thread is "running". */
  steps: string[]
  requests?: PendingRequest[]
  diffs?: FileDiff[]
  todos?: TodoStep[]
}

let nextId = 0
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString()
const MIN = 60_000

const message = (role: 'user' | 'assistant', text: string, msAgo = 0, streaming = false, attachments?: ThreadMessage['attachments']): ThreadMessage =>
  ({ id: `demo-msg-${nextId++}`, role, text, streaming, createdAt: iso(msAgo), ...(attachments ? { attachments } : {}) })

function thread(id: string, title: string, status: ThreadStatus, project: string, updatedMsAgo: number, extra: Partial<ThreadShell> = {}): ThreadShell {
  return {
    id, title, status, projectId: project, pinnedAt: iso(86_400_000), pinOrderKey: id,
    createdAt: iso(86_400_000), updatedAt: iso(updatedMsAgo), archivedAt: null, deletedAt: null,
    pendingRuntimeRequest: null, lineage: { relationshipToParent: null }, ...extra,
  }
}

/**
 * A pretend T3 machine so the app can be tried (and reviewed) without a server: a few pinned threads,
 * one of them working live, replies that stream in, and voice messages that get a canned transcript and
 * answer. Nothing leaves the device.
 */
export class DemoMachine extends Machine {
  private threads = new Map<string, DemoThread>()
  private listeners = new Map<string, Set<(live: ThreadLive) => void>>()
  private timer: ReturnType<typeof setInterval> | undefined
  private step = 0
  private sequence = 1

  /**
   * `showcase` swaps the "Demo" labels for realistic ones, for store screenshots only. The live demo
   * keeps saying Demo so nobody mistakes it for a real machine.
   */
  constructor(net: Net, onChange: () => void, private readonly showcase = false) {
    super(net, {
      id: DEMO_ID,
      label: showcase ? 'MacBook Pro' : 'Demo',
      session: { origin: 'demo://local', accessToken: 'demo', expiresAt: Number.MAX_SAFE_INTEGER, scope: 'orchestration:read orchestration:operate' },
    }, onChange, () => {})
    this.seed()
  }

  private seed() {
    const add = (t: DemoThread) => this.threads.set(t.shell.id, t)
    add({
      shell: thread('d1', 'Fix flaky checkout e2e test', 'running', 'web', 0, {
        activityRunStatus: 'running', activityRunStartedAt: iso(3 * MIN),
        modelSelection: model('claudeAgent', 'claude-opus-5-5', 'ultracode'),
        pullRequests: [{ number: 482, snapshot: { state: 'open', checksState: 'success' } }],
      }),
      messages: [
        message('user', 'The checkout e2e test fails about one run in five on CI. Find out why and fix it.', 9 * MIN),
        message('assistant', 'Ran it 50 times locally and got 9 failures, all in the payment step. The test clicks Pay before the Stripe iframe finishes loading, so the click sometimes lands on a placeholder.', 6 * MIN),
        message('user', 'Fix it without adding sleeps.', 5 * MIN),
        { ...message('user', 'CI on main is blocked on this test. Ping me when it is green so I can cut the release.', 4 * MIN), createdBy: 'agent', senderThreadId: 'd3' },
        message('assistant', [
          '## Fixed the flaky checkout test',
          '',
          'The test clicked **Pay** before the Stripe iframe was ready, so about one run in eight failed on slow CI runners.',
          '',
          '> [!TIP] Waiting on `[data-ready]` cuts checkout latency from 2.1 s down to 180 ms.',
          '',
          'What I changed:',
          '- Replaced the fixed `sleep(2000)` with a wait for the iframe `ready` event',
          '- Added a retry around `waitForNetworkIdle()` in `tests/helpers/checkout.ts`',
          '- Removed `--retries=3` from CI since it masked the race',
          '',
          '```ts',
          '// tests/checkout.spec.ts',
          "const frame = page.frameLocator('#stripe-frame')",
          "await frame.locator('[data-ready]').waitFor({ timeout: 5_000 })",
          "await page.getByRole('button', { name: 'Pay' }).click()",
          "await expect(page.getByText('Order confirmed')).toBeVisible()",
          '```',
          '',
          '| Run | Before | After |',
          '|---|---|---|',
          '| CI | 7/8 | 20/20 |',
          '| Local | 10/10 | 10/10 |',
          '',
          'Running 50 more iterations now to confirm.',
        ].join('\n'), 3 * MIN, false, [{
          type: 'image', id: 'demo-checkout-trace', name: 'checkout-trace.png', mimeType: 'image/png', dataUrl: DEMO_TRACE_DATA_URL,
        }]),
      ],
      steps: ['$ pnpm test:e2e checkout --repeat 50', 'Read tests/checkout.spec.ts', 'thinking', 'edit tests/checkout.spec.ts', 'edit src/payments/StripeFrame.tsx', '$ pnpm test:e2e checkout --repeat 50'],
      diffs: [{
        id: 'diff-checkout-1',
        fileName: 'tests/checkout.spec.ts',
        additions: 3,
        deletions: 1,
        diff: [
          '@@ -41,4 +41,6 @@ test("completes stripe checkout", async ({ page }) => {',
          '-  await page.waitForTimeout(2000)',
          "+  const frame = page.frameLocator('#stripe-frame')",
          "+  await frame.locator('[data-ready]').waitFor({ timeout: 5_000 })",
          "   await page.getByRole('button', { name: 'Pay' }).click()",
          "+  await expect(page.getByText('Order confirmed')).toBeVisible()",
        ].join('\n'),
      }],
      todos: [
        { text: 'Reproduce Stripe iframe race', status: 'completed' },
        { text: 'Wait for [data-ready] event', status: 'completed' },
        { text: 'Run 50x CI stress repeat', status: 'running' },
      ],
    })
    add({
      shell: thread('d2', 'Migrate billing to v2 API', 'waiting', 'api', 4 * MIN, {
        pendingRuntimeRequest: { id: 'r-d2', kind: 'command', createdAt: iso(4 * MIN) },
        modelSelection: model('claudeAgent', 'claude-opus-5-5', 'high'),
      }),
      messages: [
        message('user', 'Move the billing client to the v2 endpoints.', 30 * MIN),
        message('assistant', 'All 14 call sites are on v2 and the tests pass. Next step runs the invoices table migration, which needs your approval.', 4 * MIN),
      ],
      steps: [],
      requests: [{
        kind: 'approval', requestId: 'r-d2', itemId: 'i-d2', what: 'Run a command?',
        detail: 'pnpm db:migrate --env staging  (adds a currency column to invoices, about 40k rows)',
        options: [{ decision: 'accept', label: 'Allow' }, { decision: 'acceptForSession', label: 'Allow for this session' }, { decision: 'decline', label: 'Deny' }],
      }],
    })
    add({
      shell: thread('d7', 'Pick a charting library', 'waiting', 'web', 2 * MIN, {
        pendingRuntimeRequest: { id: 'r-d7', kind: 'user_input', createdAt: iso(2 * MIN) },
        modelSelection: model('antigravity', 'gemini-4-neon'),
      }),
      messages: [
        message('user', 'We need charts on the analytics page. Compare the options and pick one.', 12 * MIN),
        message('assistant', 'Compared four options on bundle size, React 19 support and accessibility. Two are close, so I want your call.', 2 * MIN),
      ],
      steps: [],
      requests: [{
        kind: 'question', requestId: 'r-d7', itemId: 'i-d7',
        questions: [
          {
            id: 'lib', header: 'Library', question: 'Which charting library should we use?',
            options: [
              { label: 'Recharts', description: 'Most familiar, 98 kB' },
              { label: 'Visx', description: 'Smallest, more code to write' },
              { label: 'ECharts', description: 'Most features, 320 kB' },
            ],
          },
          {
            id: 'charts', header: 'Charts', question: 'Which charts are needed in the first version?', multiSelect: true,
            options: [{ label: 'Line' }, { label: 'Bar' }, { label: 'Funnel' }, { label: 'Heatmap' }],
          },
        ],
      }],
    })
    add({
      shell: thread('d3', 'Release notes for 2.4', 'completed', 'web', 25 * MIN, { modelSelection: model('claudeAgent', 'claude-sonnet-4-6') }),
      messages: [
        message('user', 'Draft release notes for 2.4 from the merged PRs.', 40 * MIN),
        message('assistant', 'Done. Highlights: search is 3x faster, drafts work offline, and the new share sheet. Full notes are in RELEASE.md.', 25 * MIN),
      ],
      steps: [],
    })
    add({
      shell: thread('d4', 'Why did CI get slow?', 'completed', 'web', 5 * 60 * MIN),
      messages: [
        message('user', 'CI builds went from 4 to 11 minutes this week. Why?', 6 * 60 * MIN),
        message('assistant', 'The Docker cache key changed on Monday, so every job rebuilds the base image. Restoring the old key brings builds back to about 4 minutes.', 5 * 60 * MIN),
      ],
      steps: [],
    })
    add({
      shell: thread('d5', 'Rate limit the public API', 'failed', 'api', 2 * 60 * MIN, { modelSelection: model('codex', 'gpt-5.3-codex', 'high') }),
      messages: [
        message('user', 'Add per-key rate limiting to the public API.', 3 * 60 * MIN),
        message('assistant', 'Stopped: the Redis instance in staging refused connections, so I could not run the integration tests. Everything else is in place on the rate-limit branch.', 2 * 60 * MIN),
      ],
      steps: [],
    })
    add({
      shell: thread('d6', 'Onboarding email copy', 'completed', 'web', 26 * 60 * MIN),
      messages: [
        message('user', 'Tighten the welcome email. It is too long.', 27 * 60 * MIN),
        message('assistant', 'Cut it from 220 to 90 words and moved the setup link to the top.', 26 * 60 * MIN),
      ],
      steps: [],
    })
    const unpinned = { pinnedAt: null, pinOrderKey: null }
    add({
      shell: thread(DEMO_PAGE_THREAD, 'Glasses page: PRs and deploys', 'completed', 'web', 6 * MIN, unpinned),
      messages: [
        message('user', 'Show my open PRs waiting on review, CI status, and the last deploy. Refresh every 15 minutes.', 2 * 60 * MIN),
        message('assistant', [
          'PRs waiting on review (3)',
          '  #482 Stripe iframe ready event · 2 approvals',
          '  #479 Billing v2 client · changes requested',
          '  #471 Edge cache for product pages · new',
          'CI on main: green · 4m 12s',
          'Last deploy: web 2.4.0-rc2 · 38 min ago · healthy',
          'Next refresh in 9 min',
          '<svg viewBox="0 0 288 110"><g fill="none" stroke="#fff" stroke-width="3"><polyline points="8,92 52,70 96,78 140,40 184,56 228,22 272,34"/></g><g stroke="#888" stroke-width="1"><line x1="8" y1="100" x2="280" y2="100"/></g></svg>',
        ].join('\n'), 6 * MIN),
      ],
      steps: [],
    })
    add({
      shell: thread('o1', 'Spike: cache product pages at the edge', 'completed', 'web', 3 * 60 * MIN, unpinned),
      messages: [message('user', 'How much would edge caching help the product pages?', 4 * 60 * MIN), message('assistant', 'About 60% of requests are cacheable. A 5 minute TTL would cut origin load by half.', 3 * 60 * MIN)],
      steps: [],
    })
    add({
      shell: thread('o2', 'Bump Node to 24', 'completed', 'api', 2 * 24 * 60 * MIN, unpinned),
      messages: [message('user', 'Upgrade the API to Node 24.', 2 * 24 * 60 * MIN), message('assistant', 'Done. Tests pass and the Docker image is rebuilt.', 2 * 24 * 60 * MIN)],
      steps: [],
    })
    add({
      shell: thread('o3', 'Rename the checkout module', 'completed', 'web', 3 * 24 * 60 * MIN, unpinned),
      messages: [message('user', 'Rename checkout to purchase everywhere.', 3 * 24 * 60 * MIN), message('assistant', 'Renamed in 41 files.', 3 * 24 * 60 * MIN)],
      steps: [],
    })
    this.publish()
  }

  private publish() {
    this.shell = fromSnapshot({
      threads: [...this.threads.values()].map(t => t.shell),
      projects: [{ id: 'web', title: 'storefront' }, { id: 'api', title: 'billing-api' }],
    })
  }

  override start() {
    this.link = 'live'
    clearInterval(this.timer)
    // The running thread changes what it is doing every few seconds, like a real agent.
    this.timer = setInterval(() => { this.step++; this.emitAll(); this.changed() }, 2_500)
    this.changed()
  }

  override stop() { clearInterval(this.timer) }
  override async poll() { this.changed() }
  override warm() {}

  private demoCredits = 1
  private demoTaskPaused = false
  /** Sample limits, spend, host and task numbers, so the dashboard, usage and tasks pages have something to show. */
  override refreshInsights() {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString()
    const H = 3_600_000, M = 60_000, D = 24 * H
    const window = (id: string, kind: string, label: string, used: number, resets?: string, mins = kind === 'session' ? 300 : 10080) =>
      ({ id, kind, label, usedPercent: used, ...(resets ? { resetsAt: resets } : {}), windowDurationMins: mins })
    const claude = (name: string, session: [number, number?], weekly: [number, number], fable = 0): LimitAccount => ({
      key: `demo-proxy/${name}`, driver: 'claudeAgent', provider: 'Claude', name: `${name}@example.com`, email: `${name}@example.com`,
      plan: 'Claude Subscription', source: 'Team proxy', machineId: DEMO_ID, workspaceId: null, credits: 0, reset: null, unavailable: null,
      windows: [
        window('five_hour', 'session', 'Session', session[0], session[1] === undefined ? undefined : at(session[1])),
        window('seven_day', 'weekly', 'Weekly', weekly[0], at(weekly[1])),
        window('seven_day_fable', 'weekly', 'Weekly · Fable', fable, at(weekly[1])),
      ],
    })
    const codex = (name: string, used: number, credits: number): LimitAccount => ({
      key: `demo-proxy/codex-${name}`, driver: 'codex', provider: 'Codex', name: `${name}@example.com`, email: `${name}@example.com`,
      plan: 'ChatGPT Pro', source: 'Team proxy', machineId: DEMO_ID, workspaceId: null, credits, unavailable: null,
      reset: credits ? { sourceId: 'demo-proxy', accountId: `codex-${name}`, creditId: 'credit-1' } : null,
      windows: [window('primary', 'weekly', 'Weekly', used, at(4 * D + 3 * H))],
    })
    const antigravity: LimitAccount = {
      key: `${DEMO_ID}/provider/antigravity`, driver: 'antigravity', provider: 'Antigravity', name: 'Antigravity', email: null,
      plan: 'Pro', source: null, machineId: DEMO_ID, workspaceId: null, credits: 0, reset: null, unavailable: null,
      windows: [
        window('gemini-5h', 'session', 'Gemini Models · 5-hour', 14, at(1 * H + 9 * M), 300),
        window('gemini-weekly', 'weekly', 'Gemini Models · Weekly', 51, at(3 * D + 17 * H), 10080),
      ],
    }
    const dayIso = (daysAgo: number) => new Date(Date.now() - daysAgo * D).toISOString().slice(0, 10)
    const next: Insights = {
      limits: [
        claude('alex', [0], [100, 3 * H + 12 * M]),
        claude('blake', [65, 2 * H + 4 * M], [100, 4 * D + H]),
        claude('casey', [100, 59 * M], [29, 5 * D]),
        claude('drew', [0], [100, 22 * H]),
        claude('emery', [54, 2 * H + 40 * M], [51, 6 * D]),
        claude('finley', [0], [12, 6 * D + 4 * H]),
        codex('alex', 36, this.demoCredits),
        codex('blake', 35, 0),
        antigravity,
        { key: 'demo/provider/cursor', driver: 'cursor', provider: 'Cursor', name: 'Cursor', email: null, plan: null, source: null, machineId: DEMO_ID, workspaceId: null, windows: [], credits: 0, reset: null, unavailable: 'unsupported' },
      ],
      usage: {
        today: { costUsd: 42.18, tokens: 18_400_000, cachedShare: 0.94 },
        week: { costUsd: 512.4, tokens: 241_000_000, cachedShare: 0.96 },
        models: [
          { model: 'claude-opus-5-5', costUsd: 468.2, tokens: 214_000_000 },
          { model: 'gpt-5.5', costUsd: 31.9, tokens: 19_000_000 },
          { model: 'claude-sonnet-5-5', costUsd: 12.3, tokens: 8_000_000 },
        ],
        daily: [
          { day: dayIso(6), costUsd: 58.2, tokens: 28_000_000 },
          { day: dayIso(5), costUsd: 91.4, tokens: 44_000_000 },
          { day: dayIso(4), costUsd: 74.0, tokens: 35_000_000 },
          { day: dayIso(3), costUsd: 112.8, tokens: 52_000_000 },
          { day: dayIso(2), costUsd: 64.5, tokens: 31_000_000 },
          { day: dayIso(1), costUsd: 69.3, tokens: 32_600_000 },
          { day: dayIso(0), costUsd: 42.18, tokens: 18_400_000 },
        ],
      },
      host: { cpu: 0.19, usedMemoryBytes: 26.8e9, totalMemoryBytes: 38.6e9 },
      scheduled: sortTasks([
        { id: 'k1', title: 'Nightly dependency bump', enabled: true, nextRunAt: at(2 * H + 20 * M), lastRunAt: at(-22 * H), lastRunStatus: 'succeeded' },
        { id: 'k2', title: 'PRs & deploys page', enabled: !this.demoTaskPaused, nextRunAt: this.demoTaskPaused ? null : at(9 * M), lastRunAt: at(-6 * M), lastRunStatus: 'succeeded' },
        { id: 'k3', title: 'Weekly cost report', enabled: true, nextRunAt: at(3 * D), lastRunAt: at(-4 * D), lastRunStatus: 'failed' },
      ]),
    }
    if (JSON.stringify(next.limits) !== JSON.stringify(this.insights.limits) || JSON.stringify(next.scheduled) !== JSON.stringify(this.insights.scheduled) || !this.insights.host) {
      this.insights = next
      queueMicrotask(() => this.changed())
    }
  }
  override get canReset() { return true }
  override get canOperateTasks() { return true }
  override async resetLimit(): Promise<{ outcome: ResetOutcome }> {
    if (!this.demoCredits) return { outcome: 'noCredit' }
    this.demoCredits = 0
    this.refreshInsights()
    return { outcome: 'reset' }
  }
  override async runTask() { this.refreshInsights() }
  override async setTaskPaused(id: string, paused: boolean) {
    if (id === 'k2') this.demoTaskPaused = paused
    this.refreshInsights()
  }
  override watch() {}
  override glance(id: string): Glance | undefined {
    const t = this.threads.get(id)
    if (!t) return undefined
    const live = this.live(t)
    const reply = t.messages.findLast(m => m.role === 'assistant' && m.text.trim())
    return { step: currentStep(live)?.label ?? null, reply: reply?.text ?? null, request: live.requests[0] ?? null }
  }
  override config(): Promise<ServerConfig> {
    const model = this.showcase ? 'claude-sonnet-5-5' : 'demo-model'
    return Promise.resolve({ models: [{ instanceId: 'demo', provider: this.showcase ? 'Claude' : 'Demo', slug: model, name: this.showcase ? 'Claude Sonnet 5.5' : 'Demo model' }], defaultModel: { instanceId: 'demo', model }, defaultRuntimeMode: 'full-access' })
  }

  private changed() { this.onChange() }

  private live(t: DemoThread): ThreadLive {
    const running = t.shell.status === 'running' && t.steps.length > 0
    const label = running ? t.steps[this.step % t.steps.length] : null
    return {
      sequence: this.sequence++,
      messages: t.messages,
      steps: label ? [{ id: `${t.shell.id}-step`, label, status: 'running', ordinal: 1 }] : [],
      requests: t.requests ?? [],
      diffs: t.diffs ?? [],
      todos: t.todos ?? [],
      plan: null,
      reasoning: null,
      errorNotice: null,
      htmlRenders: [],
    }
  }

  private emit(id: string) {
    const t = this.threads.get(id)
    if (!t) return
    for (const listener of this.listeners.get(id) ?? []) listener(this.live(t))
  }

  private emitAll() { for (const id of this.listeners.keys()) this.emit(id) }

  override openThread(threadId: string, onLive: (live: ThreadLive) => void): OpenThread {
    const set = this.listeners.get(threadId) ?? new Set()
    set.add(onLive)
    this.listeners.set(threadId, set)
    queueMicrotask(() => this.emit(threadId))
    return { close: () => set.delete(onLive) }
  }

  /** Voice in demo mode: the audio is discarded and a canned transcript comes back. */
  override async transcribe() {
    return 'This is a demo, so T3 did not hear this. Pair a machine to talk to a real agent.'
  }

  override async stopTurn(threadId: string) {
    const t = this.threads.get(threadId)
    if (t) { this.touch(t, 'interrupted'); this.emit(t.shell.id) }
  }
  override async setInteractionMode(threadId: string, mode: 'default' | 'plan') {
    const t = this.threads.get(threadId)
    if (t) { t.shell = { ...t.shell, interactionMode: mode }; this.publish(); this.changed() }
  }
  override async implementPlan(threadId: string) {
    const t = this.threads.get(threadId)
    if (t) await this.sendText(t.shell, 'Implement the plan.')
  }
  override async settle(threadId: string) {
    const t = this.threads.get(threadId)
    if (t) { t.shell = { ...t.shell, settledOverride: 'settled' }; this.publish(); this.changed() }
  }
  override markVisited() {}

  override async sendText(target: { id: string }, text: string) {
    const t = this.threads.get(target.id)
    if (!t) throw new Error('This thread is no longer available.')
    t.messages = [...t.messages, message('user', text)]
    this.touch(t, 'running')
    this.emit(t.shell.id)
    this.reply(t, t.shell.id === DEMO_PAGE_THREAD
      ? 'Demo page\nOn a real machine the agent would fill this in\nand keep it up to date.'
      : 'This is demo mode, so your message stayed on this device. Pair a T3 machine on your phone to talk to a real agent.')
  }

  /** Answering in demo mode clears the request and gets a short reply. */
  override async respond(threadId: string, requestId: string, response: Parameters<Machine['respond']>[2]) {
    const t = this.threads.get(threadId)
    if (!t) throw new Error('This thread is no longer available.')
    t.requests = (t.requests ?? []).filter(r => r.requestId !== requestId)
    t.shell = { ...t.shell, pendingRuntimeRequest: null }
    const said = 'decision' in response
      ? response.decision === 'decline' ? 'Denied.' : 'Approved.'
      : Object.values(response.answers).map(a => (Array.isArray(a) ? a.join(', ') : a)).join(' · ')
    t.messages = [...t.messages, message('user', said)]
    this.touch(t, 'running')
    this.emit(t.shell.id)
    this.reply(t, 'decision' in response && response.decision === 'decline'
      ? 'Understood, skipping that step. Nothing was changed.'
      : 'Thanks, carrying on with that.')
  }

  override async launch(input: Omit<LaunchInput, 'config'>) {
    const id = `demo-new-${Date.now()}`
    const t: DemoThread = {
      shell: thread(id, input.title, 'running', input.settings.projectId === 'scratch' ? '' : input.settings.projectId, 0, { activityRunStatus: 'running', activityRunStartedAt: iso(0) }),
      messages: [message('user', input.text)],
      steps: ['thinking', 'writing reply'],
    }
    this.threads.set(id, t)
    this.publish()
    this.changed()
    this.reply(t, 'New thread started in demo mode. On a real machine this would be your agent getting to work.')
    return id
  }

  private touch(t: DemoThread, status: ThreadStatus) {
    t.shell = { ...t.shell, status, updatedAt: iso(0), activityRunStatus: status === 'running' ? 'running' : null, activityRunStartedAt: status === 'running' ? iso(0) : null }
    this.publish()
    this.changed()
  }

  /** Streams a reply word by word, then finishes the run. */
  private reply(t: DemoThread, text: string) {
    const words = text.split(' ')
    const reply = message('assistant', '', 0, true)
    let shown = 0
    const tick = setInterval(() => {
      shown = Math.min(words.length, shown + 3)
      const done = shown >= words.length
      const current = { ...reply, text: words.slice(0, shown).join(' '), streaming: !done }
      t.messages = [...t.messages.filter(m => m.id !== reply.id), current]
      if (done) {
        clearInterval(tick)
        this.touch(t, 'completed')
      }
      this.emit(t.shell.id)
    }, 350)
  }
}
