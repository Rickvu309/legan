import { AGENTS } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

export const MODELS = AGENTS.claude.models.map(m => m.label)

export { unreadCount } from '../../lib/inbox.ts'

export const data = () => ({
  ...fresh(),
  inboxView: { unreadOnly: false, filters: [], order: 'new', grouping: 'none', priorityInbox: false, showSnoozed: false, unreadFirst: false },
  searchView: { order: 'relevance', done: true, filters: [] },
  agentStarred: false,
}) satisfies Partial<AppState>

export function fresh() {
  return { inbox: [], inboxUnread: 0, runs: [], agentSessions: [], workView: { collapseRunning: false, tip: true, ordering: 'activity', autoArchive: '1w', doneOpen: false }, recents: [], agentPanel: null, workDraft: null } satisfies Partial<AppState>
}
