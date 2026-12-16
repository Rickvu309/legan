import { copyWithToast, openDialog } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState } from '../../../lib/store.js'
import { canAssign } from '../access.js'
import { isLive, latestRun } from '../agentSession.js'
import { RenameChat } from '../AgentPanel.jsx'
import { runAgain, stopWork } from '../sessions.js'
import {
  archive, itemOf, kindOf, markDone, markUnread, pin, removeFromParent, rename, setProject, snooze, snoozeUntil, unarchive, unsnooze,
} from './triage.js'

// The actions on a piece of Work, as Linear's Workbench row menu lists them. The sidebar row's context menu and
// the session header's "…" use the same list. item: the row from workList (done, unread, live, snooze, parent).
//   header: the session header leaves out what the header already does (Pin, Snooze, Done) and keeps the rest.
//   archived: the row is in the archive, where the menu offers Unarchive.

export const openRename = id => {
  const x = itemOf(getState(), id)
  if (!x) return
  const heading = kindOf(getState(), id) === 'chat' ? 'Rename chat' : 'Rename session'
  openDialog(close => <RenameChat heading={heading} title={x.title} onSave={v => rename(id, v)} close={close} />)
}

const SNOOZES = [['hour', 'For an hour', 'Snoozed for an hour'], ['tomorrow', 'Until tomorrow', 'Snoozed until tomorrow'], ['week', 'Until next week', 'Snoozed until next week']]

function snoozeItem(item) {
  if (item.snooze) return { id: 'unsnooze', label: 'Remove snooze', icon: 'clock', onSelect: () => unsnooze(item.id) }
  return {
    id: 'snooze', label: 'Snooze', icon: 'clock', submenuWidth: 200, submenu: [
      item.live && { id: 'attention', label: 'Until it needs you', onSelect: () => snooze(item.id, 'attention', 'Snoozed until it needs you') },
      ...SNOOZES.map(([id, label, done]) => ({ id, label, onSelect: () => snooze(item.id, snoozeUntil(id), done) })),
    ].filter(Boolean),
  }
}

export function workItemMenu(item, { header = false, archived = false } = {}) {
  const s = getState()
  const record = itemOf(s, item.id)
  if (!record) return []
  const kind = kindOf(s, item.id)
  const live = kind === 'session' ? isLive(latestRun(record)) : !!record.busy
  const answer = kind === 'session' ? record.activities.findLast(a => a.type === 'response' && !a.signal)?.body : record.messages?.findLast(m => m.role === 'assistant')?.text
  const projects = s.projects.filter(p => canAssign(s, p.team))
  const link = location.origin + location.pathname + location.search + '#/workbench/' + item.id
  if (archived) {
    return [
      { id: 'open', label: 'Open', icon: 'arrowRight', onSelect: () => navigate('/workbench/' + item.id) },
      { id: 'unarchive', label: 'Unarchive', icon: 'asArchive', onSelect: () => unarchive(item.id) },
    ]
  }
  return [
    !header && !item.done && { id: 'pin', label: item.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => pin(item.id, !item.pinned) },
    !header && snoozeItem({ ...item, live }),
    !header && (item.done
      ? { id: 'notdone', label: 'Mark as not done', icon: 'asReply', onSelect: () => markDone(item.id, false) }
      : { id: 'done', label: 'Mark as done', icon: 'check', onSelect: () => markDone(item.id) }),
    item.unread
      ? { id: 'read', label: 'Mark as read', icon: 'checkCircle', onSelect: () => markUnread(item.id, false) }
      : { id: 'unread', label: 'Mark as unread', icon: 'asUnreadOnly', onSelect: () => markUnread(item.id) },
    { separator: true },
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => openRename(item.id) },
    !item.issue && projects.length > 0 && {
      id: 'project', label: 'Project', icon: 'project', submenuWidth: 220, submenu: [
        { id: 'none', label: 'No project', checked: !record.project, onSelect: () => setProject(item.id, null) },
        { separator: true },
        ...projects.map(p => ({ id: p.id, label: p.name, icon: 'project', checked: record.project === p.id, onSelect: () => setProject(item.id, p.id) })),
      ],
    },
    record.parent && { id: 'unparent', label: 'Remove from parent', icon: 'leave', onSelect: () => removeFromParent(item.id) },
    { separator: true },
    {
      id: 'copy', label: 'Copy', icon: 'copy', submenuWidth: 200, submenu: [
        { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(link, 'Link copied') },
        { id: 'title', label: 'Copy title', icon: 'copy', onSelect: () => copyWithToast(record.title, 'Title copied') },
        answer && { id: 'answer', label: 'Copy response', icon: 'copy', onSelect: () => copyWithToast(answer, 'Response copied') },
      ].filter(Boolean),
    },
    (record.issue || record.document) && { separator: true },
    record.issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + record.issue) },
    record.document && { id: 'document', label: 'Open document', icon: 'documents', onSelect: () => navigate('/document/' + record.document) },
    kind === 'session' && { separator: true },
    kind === 'session' && (live
      ? { id: 'stop', label: 'Stop', icon: 'asStop', onSelect: () => stopWork(item.id) }
      : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => runAgain(item.id) }),
    { separator: true },
    { id: 'archive', label: 'Archive', icon: 'asArchive', onSelect: () => archive(item.id) },
  ].filter(Boolean)
}
