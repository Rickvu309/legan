import { unreadCount } from '../assist/data.ts'
import { pendingCount } from '../reviews/data.ts'
import type { Issue } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { dueISO } from '../../lib/issueFields.ts'

type Restored = Partial<AppState>

function queues(inbox: AppState['inbox'], reviews: AppState['reviews']) {
  return { inbox, inboxUnread: unreadCount(inbox), reviews, reviewsPending: pendingCount(reviews) }
}

const withServer = (inbox: AppState['inbox']) => ({ inbox, inboxUnread: unreadCount(inbox) })

export function detachIssue(state: AppState, issue: Issue): { changes: Partial<AppState>; restore: (s: AppState) => Restored | null } {
  const { id } = issue
  const workspace = state.session.workspace
  const favorite = (f: AppState['favorites'][number]): boolean => f.kind === 'issue' && f.id === id
  const belongs = (item: { issue?: string | null }): boolean => item.issue === id
  const others = (item: { issue?: string | null }): boolean => !belongs(item)
  const children = new Set(state.issues.filter(i => i.parent === id).map(i => i.id))
  const feed = state.activity[id]
  const activity = { ...state.activity }
  delete activity[id]
  const alone = !state.workspace?.isShared
  const removed = {
    favorites: state.favorites.filter(favorite),
    runs: state.runs.filter(belongs),
    agentSessions: state.agentSessions.filter(belongs),
    inbox: state.inbox.filter(belongs),
    reviews: state.reviews.filter(belongs),
  }
  const changes = {
    retiredIssues: [...(state.retiredIssues || []), id],
    issues: state.issues.filter(i => i.id !== id).map(i => children.has(i.id) ? { ...i, parent: null } : i),
    favorites: state.favorites.filter(f => !favorite(f)),
    activity,
    ...(alone ? {
      runs: state.runs.filter(others),
      agentSessions: state.agentSessions.filter(others),
      ...queues(state.inbox.filter(others), state.reviews.filter(others)),
    } : withServer(state.inbox.filter(others))),
  }
  function restore(s: AppState): Restored | null {
    if (s.session.workspace !== workspace || !s.retiredIssues?.includes(id) || s.issues.some(i => i.id === id)) return null
    return {
      retiredIssues: s.retiredIssues.filter(x => x !== id),
      issues: [issue, ...s.issues.map(i => children.has(i.id) && !i.parent ? { ...i, parent: id } : i)],
      favorites: [...s.favorites, ...removed.favorites],
      activity: feed ? { ...s.activity, [id]: feed } : s.activity,
      ...(alone ? {
        runs: [...removed.runs, ...s.runs],
        agentSessions: [...removed.agentSessions, ...s.agentSessions],
        ...queues([...removed.inbox, ...s.inbox], [...removed.reviews, ...s.reviews]),
      } : withServer([...removed.inbox, ...s.inbox])),
    }
  }
  return { changes, restore }
}

export const isOutside = (item: { outside?: boolean; source?: object }): boolean => item.outside === true || (item.outside !== false && !!item.source)

export function copyOf(issue: Issue): Pick<Issue, 'team' | 'title' | 'description' | 'priority' | 'assignee' | 'labels' | 'project' | 'parent' | 'outside' | 'importedPrivate'> & { due: string | null } {
  return {
    team: issue.team, title: issue.title, description: issue.description || '', priority: issue.priority || 'none', assignee: issue.assignee ?? null, labels: issue.labels || [],
    project: issue.project ?? null, parent: issue.parent ?? null, due: dueISO(issue),
    ...(isOutside(issue) && { outside: true }), ...(issue.importedPrivate && { importedPrivate: true }),
  }
}

export const isSaidByOther = (comment: { who: string | null; outside?: boolean; source?: object }, onOutsideIssue: boolean, me: string | null): boolean =>
  isOutside(comment) || (onOutsideIssue && comment.outside !== false && comment.who !== me)
