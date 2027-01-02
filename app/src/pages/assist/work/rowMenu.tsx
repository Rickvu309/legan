import type { ComponentProps } from 'react'
import type { AgentChat, AgentSession } from '../../../../../shared/index.ts'
import { copyWithToast, openDialog, type Menu } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { getState } from '../../../lib/store.ts'
import { canAssign } from '../access.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'
import { RenameChat } from '../AgentPanel.tsx'
import { runAgain, stopWork } from '../sessions.ts'
import { alsoStops } from '../builds.ts'
import { countOf, stopsAlso, subagentsOf } from '../subagents.ts'
import { stopSubagents } from '../subagentsRead.ts'
import { itemFor, projectNames } from '../workList.ts'
import { pendingRerun } from '../rerun.ts'
import {
  archive, itemOf, kindOf, markDone, markDoneWithUndo, markUnread, offersProjects, pin, removeFromParent, rename, setProject, snooze, snoozeUntil, unarchive, unsnooze,
} from './triage.ts'
import { documentMark } from '../../../lib/documentMark.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, readonly unknown[]>[number]

type Row = MenuItem | false | null | undefined | ''

type WorkRow = { id: string } & Partial<NonNullable<ReturnType<typeof itemFor>>>

const shown = (rows: Row[]): MenuItem[] => rows.filter((x): x is MenuItem => !!x)

export const openRename = (id: string) => {
  const x = itemOf(getState(), id)
  if (!x || (kindOf(getState(), id) === 'session' && !isOwnChat(x))) return
  openDialog((close: () => void) => <RenameChat heading="Rename chat" title={itemFor(getState(), id)?.title ?? x.title} onSave={(v: string) => rename(id, v)} close={close} />)
}

const SNOOZES: [string, string, string][] = [['hour', 'For an hour', 'Snoozed for an hour'], ['tomorrow', 'Until tomorrow', 'Snoozed until tomorrow'], ['week', 'Until next week', 'Snoozed until next week']]

function snoozeItem(item: Pick<WorkRow, 'id' | 'snooze' | 'live'>): MenuItem {
  if (item.snooze) return { id: 'unsnooze', label: 'Remove snooze', icon: 'clock', onSelect: () => unsnooze(item.id) }
  return {
    id: 'snooze', label: 'Snooze', icon: 'clock', submenuWidth: 200, submenu: shown([
      item.live && { id: 'attention', label: 'Until it needs you', onSelect: () => snooze(item.id, 'attention', 'Snoozed until it needs you') },
      ...SNOOZES.map(([id, label, done]) => ({ id, label, onSelect: () => snooze(item.id, snoozeUntil(id), done) })),
    ]),
  }
}

export function workItemMenu(item: WorkRow, { header = false, archived = false }: { header?: boolean; archived?: boolean } = {}): MenuItem[] {
  const s = getState()
  const record = itemOf(s, item.id)
  if (!record) return []
  const kind = kindOf(s, item.id)
  const own = kind !== 'session' || isOwnChat(record, s)
  const live = kind === 'session' ? isLive(latestRun(record as AgentSession)) : !!(record as AgentChat).busy
  const answer = kind === 'session' ? (record as AgentSession).activities.findLast(a => a.type === 'response' && !a.signal && !a.about)?.body : (record as AgentChat).messages?.findLast(m => m.role !== 'user')?.text
  const documentId = 'document' in record ? record.document : undefined
  const projects = s.projects.filter(p => canAssign(s, p.team))
  const names = projectNames(projects, s.teams)
  const also = own ? stopsAlso(subagentsOf(s.agentSessions, item.id), s) : 0
  const withIt = own ? alsoStops(record as AgentSession, s) : null
  const link = pageLink('/work/' + item.id)
  if (archived) {
    return [
      { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => navigate('/work/' + item.id) },
      ...(own ? [{ id: 'unarchive', label: 'Unarchive', icon: 'asArchive', onSelect: () => unarchive(item.id) }] : []),
    ]
  }
  return shown([
    own && !header && !item.done && { id: 'pin', label: item.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => pin(item.id, !item.pinned) },
    own && !header && snoozeItem({ ...item, live }),
    own && !header && (item.done
      ? { id: 'notdone', label: 'Mark as not done', icon: 'check', onSelect: () => markDone(item.id, false) }
      : { id: 'done', label: 'Mark as done', icon: 'check', onSelect: () => markDoneWithUndo(item.id) }),
    own && (item.unread
      ? { id: 'read', label: 'Mark as read', icon: 'checkCircle', onSelect: () => markUnread(item.id, false) }
      : { id: 'unread', label: 'Mark as unread', icon: 'asUnreadOnly', onSelect: () => markUnread(item.id) }),
    own && { separator: true },
    own && { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => openRename(item.id) },
    own && !item.issue && offersProjects(record, projects) && {
      id: 'project', label: 'Project', icon: 'project', submenuWidth: 220, submenu: [
        { id: 'none', label: 'No project', checked: !record.project, onSelect: () => setProject(item.id, null) },
        ...(projects.length ? [{ separator: true }] : []),
        ...projects.map(p => ({ id: p.id, label: names.get(p.id)?.name ?? p.name, trail: names.get(p.id)?.hint, icon: 'project', checked: record.project === p.id, onSelect: () => setProject(item.id, p.id) })),
      ],
    },
    own && record.parent && { id: 'unparent', label: item.isSubagent ? 'Show separately from main chat' : 'Show separately from original chat', icon: 'leave', onSelect: () => removeFromParent(item.id) },
    own && { separator: true },
    {
      id: 'copy', label: 'Copy', icon: 'copy', submenuWidth: 200, submenu: shown([
        { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(link, 'Link copied') },
        { id: 'title', label: 'Copy title', icon: 'copy', onSelect: () => copyWithToast(item.title ?? record.title, 'Title copied') },
        answer && { id: 'answer', label: 'Copy response', icon: 'copy', onSelect: () => copyWithToast(answer, 'Response copied') },
      ]),
    },
    (record.issue || documentId || kind === 'session') && { separator: true },
    record.issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + record.issue) },
    documentId && { id: 'document', label: 'Open document', icon: documentMark(s.documents.find(d => d.id === documentId)), onSelect: () => navigate('/document/' + documentId) },
    kind === 'session' && !pendingRerun(record as AgentSession, s.rerunning?.[item.id]) && (live
      ? { id: 'stop', label: withIt ? `Stop, also ${withIt}` : 'Stop', icon: 'stop', onSelect: () => stopWork(item.id) }
      : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => runAgain(item.id) }),
    !live && also > 0 && { id: 'stopAll', label: `Stop ${countOf(also)}`, icon: 'stop', onSelect: () => stopSubagents(item.id, 'stopAll') },
    own && { separator: true },
    own && { id: 'archive', label: 'Archive', icon: 'asArchive', onSelect: () => archive(item.id) },
  ])
}
