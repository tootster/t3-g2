import type { NewThreadSettings } from '../settings'
import type { Net } from '../net'
import { rpc } from './rpc'
import type { Session } from './session'
import type { ServerConfig } from './serverConfig'
import { uuid } from './uuid'

export const SCRATCH = 'scratch'

export class ReadOnlyError extends Error {
  constructor() {
    super('This pairing is read-only. Pair again with operate access.')
    this.name = 'ReadOnlyError'
  }
}

export const canOperate = (session: Session) => session.scope.split(/\s+/).includes('orchestration:operate')

/** Resolves "scratch" to the server's no-project workspace, creating it on first use. */
async function resolveProject(net: Net, session: Session, projectId: string): Promise<string> {
  if (projectId !== SCRATCH) return projectId
  return (await rpc<{ projectId: string }>(net, session, 'projects.ensureScratch', {})).projectId
}

export function pickModel(settings: NewThreadSettings, config: ServerConfig | null) {
  if (settings.instanceId && settings.model) return { instanceId: settings.instanceId, model: settings.model }
  if (config?.defaultModel) return config.defaultModel
  throw new Error('No model configured. Pick one in settings.')
}

export interface LaunchInput {
  settings: NewThreadSettings
  config: ServerConfig | null
  title: string
  text: string
}

/** Starts a new thread using the saved defaults. Returns the new thread's id. */
export async function launchThread(net: Net, session: Session, input: LaunchInput): Promise<string> {
  if (!canOperate(session)) throw new ReadOnlyError()
  const modelSelection = pickModel(input.settings, input.config)
  const projectId = await resolveProject(net, session, input.settings.projectId)
  const result = await rpc<{ threadId: string }>(net, session, 'orchestration.launchThread', {
    commandId: uuid(),
    creationSource: 'mobile',
    threadId: uuid(),
    projectId,
    title: input.title,
    generateTitle: false,
    modelSelection,
    runtimeMode: input.settings.runtimeMode,
    interactionMode: 'default',
    workspaceStrategy: { type: 'root' },
    initialMessage: { messageId: uuid(), text: input.text, attachments: [] },
  })
  return result.threadId
}
