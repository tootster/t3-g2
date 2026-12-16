import type { Net } from '../net'
import { canOperate, ReadOnlyError } from './launch'
import { rpc } from './rpc'
import type { Session } from './session'
import type { ThreadStatus } from './types'
import { uuid } from './uuid'

interface Target { id: string; status: ThreadStatus }

/**
 * Messages from the glasses always steer: the server folds them into the running turn if there is one,
 * and starts a turn otherwise. They are never queued behind the current run.
 */
function dispatchMessage(net: Net, session: Session, thread: Target, text: string) {
  void thread.status
  return rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'message.dispatch',
    commandId: uuid(),
    createdBy: 'user',
    creationSource: 'mobile',
    threadId: thread.id,
    messageId: uuid(),
    text,
    attachments: [],
    deliveryIntent: 'steer',
    dispatchMode: { type: 'start_immediately' },
  })
}

export async function sendTextMessage(net: Net, session: Session, thread: Target, text: string) {
  if (!canOperate(session)) throw new ReadOnlyError()
  await dispatchMessage(net, session, thread, text)
}

export type RequestResponse =
  | { decision: string }
  | { answers: Record<string, string | string[]> }

/** Answers a question or approval the agent is waiting on. A spoken answer arrives here as its transcript. */
export async function respondToRequest(net: Net, session: Session, threadId: string, requestId: string | number, response: RequestResponse) {
  if (!canOperate(session)) throw new ReadOnlyError()
  // The server's commands take the request id as a string, though its snapshots may carry a number.
  requestId = String(requestId)
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'runtime-request.respond', commandId: uuid(), threadId, requestId,
    ...('decision' in response ? { decision: response.decision } : { answers: response.answers }),
  })
}

/** Gracefully stops a running thread turn; falls back to `orchestration.forceStopThread` when forced. */
export async function stopThreadTurn(net: Net, session: Session, threadId: string, force = false) {
  if (!canOperate(session)) throw new ReadOnlyError()
  if (force) {
    await rpc(net, session, 'orchestration.forceStopThread', { threadId })
    return
  }
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'thread.stop',
    commandId: uuid(),
    threadId,
    reason: 'Stopped from Even G2 glasses',
    stopDelegatedTasks: true,
  })
}

/** Switches a thread between `default` and `plan` interaction modes. */
export async function setThreadInteractionMode(net: Net, session: Session, threadId: string, interactionMode: 'default' | 'plan') {
  if (!canOperate(session)) throw new ReadOnlyError()
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'thread.interaction-mode.set',
    commandId: uuid(),
    threadId,
    interactionMode,
  })
}

/** Approves a `proposed_plan`: exits Plan mode and dispatches implementation referencing `planId`. */
export async function implementProposedPlan(net: Net, session: Session, threadId: string, planId: string) {
  if (!canOperate(session)) throw new ReadOnlyError()
  await setThreadInteractionMode(net, session, threadId, 'default').catch(() => {})
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'message.dispatch',
    commandId: uuid(),
    createdBy: 'user',
    creationSource: 'mobile',
    threadId,
    messageId: uuid(),
    text: 'Implement the plan.',
    attachments: [],
    sourcePlanRef: { threadId, planId },
    deliveryIntent: 'steer',
    dispatchMode: { type: 'start_immediately' },
  })
}

/** Marks a thread settled (done), clearing it from active lists across desktop and glasses. */
export async function settleThread(net: Net, session: Session, threadId: string) {
  if (!canOperate(session)) throw new ReadOnlyError()
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'thread.settle',
    commandId: uuid(),
    threadId,
  })
}

/** Syncs read state back to T3 Desktop/Web when a thread is opened on the glasses. */
export async function markThreadVisited(net: Net, session: Session, threadId: string) {
  if (!canOperate(session)) return
  await rpc(net, session, 'orchestration.dispatchCommand', {
    type: 'thread.visit',
    commandId: uuid(),
    threadId,
    visitedAt: new Date().toISOString(),
    opened: true,
  }).catch(() => {})
}
