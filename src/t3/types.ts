export type ThreadStatus =
  | 'idle' | 'preparing' | 'queued' | 'starting' | 'running' | 'waiting'
  | 'completed' | 'interrupted' | 'failed' | 'cancelled' | 'rolled_back'

export interface ModelSelectionOption {
  id: string
  value: unknown
}

export interface ModelSelection {
  instanceId?: string
  model?: string
  options?: ModelSelectionOption[]
}

export interface PullRequestBadge {
  number: number
  snapshot?: {
    state?: string
    isDraft?: boolean
    checksState?: string
    reviewDecision?: string
  } | null
}

export interface ThreadShell {
  id: string
  projectId: string
  title: string
  status: ThreadStatus
  pinnedAt?: string | null
  pinOrderKey?: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  deletedAt: string | null
  lastVisitedAt?: string | null
  pendingRuntimeRequest: PendingRuntimeRequest | null
  activityRunStartedAt?: string | null
  /** The newest run, finished or not. Absent from older servers. */
  latestRunId?: string | null
  /** That run only answered a background-work progress wake (like a Monitor line), not a real turn. */
  latestRunBackgroundWake?: boolean
  /** Status of the run that is live right now. Wins over `status`, which can lag (a steer cancels the old run). */
  activityRunStatus?: string | null
  settledOverride?: 'settled' | 'active' | null
  snoozedUntil?: string | null
  modelSelection?: ModelSelection | null
  runtimeMode?: string | null
  interactionMode?: 'default' | 'plan' | string | null
  branch?: string | null
  pullRequests?: PullRequestBadge[] | null
  lineage: { relationshipToParent?: string | null }
}

/** What a thread is waiting on: a question (`user_input`), an approval (`command`, `file-change`, …), or `auth_refresh`. */
export interface PendingRuntimeRequest {
  id: string
  kind: string
  createdAt: string
}

export interface ProjectShell {
  id: string
  title: string
}

export interface ShellSnapshot {
  threads: ThreadShell[]
  projects: ProjectShell[]
}

export interface MessageAttachment {
  type: 'image' | 'file' | string
  id: string
  name?: string
  mimeType?: string
  sizeBytes?: number
  /** Optional inline data URL used by demo threads or pre-resolved previews. */
  dataUrl?: string
}

export interface ThreadMessage {
  id: number | string
  role: 'user' | 'assistant' | string
  text: string
  streaming: boolean
  createdAt: string
  /** Image or file attachments carried on the message. */
  attachments?: MessageAttachment[]
  /** 'agent' when another thread's agent wrote this user-role message. */
  createdBy?: 'user' | 'agent' | 'system' | string
  /** The thread that sent it, for agent-to-agent messages. */
  senderThreadId?: string
}

export interface ThreadBounded {
  projection: { messages: ThreadMessage[] }
}

export interface PinnedThread {
  machineId: string
  machineLabel: string
  id: string
  title: string
  project: string
  status: ThreadStatus
  needsInput: boolean
  updatedAt: string
  /** Set while a run is active; drives the live elapsed timer. */
  runStartedAt: string | null
  /** Compact human model name, e.g. `Opus 5.5` or `Gemini 4 Neon`. */
  modelLabel?: string
  /** Optional reasoning / effort mode, e.g. `ultracode` or `high`. */
  modelEffort?: string
  /** Active interaction mode (`plan` vs `default`). */
  interactionMode?: string
  /** Active git branch when non-empty. */
  branch?: string
  /** Compact linked PR badge, e.g. `#142 √`. */
  prBadge?: string
}
