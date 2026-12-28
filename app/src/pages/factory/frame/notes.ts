import type { AppState } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { agentPath } from './paths.ts'

export type Note = AppState['inbox'][number]

type Known = Pick<AppState, 'inbox' | 'workAttempts' | 'workOrders' | 'agentSessions'>

export function notesOf({ inbox, workAttempts, workOrders, agentSessions }: Known, project: string): { note: Note; to: string }[] {
  return inbox.filter(one => !one.archived && !one.issue).flatMap(note => {
    const attempt = workAttempts?.find(one => one.session === note.session)
    const order = attempt && workOrders?.find(one => one.id === attempt.order)
    if (order) return order.project === project ? [{ note, to: recordPath('workOrder', order.key) }] : []
    const session = agentSessions.find(one => one.id === note.session)
    return session?.project === project ? [{ note, to: agentPath(project, session.id) }] : []
  })
}

export const markRead = (inbox: readonly Note[], ids: ReadonlySet<string>): Note[] => inbox.map(one => ids.has(one.id) ? { ...one, read: true } : one)
