import { useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, IconButton, Popover, Tabs, usePopover } from '../../../design-system/index.ts'
import { AgentMark, NoteLine } from '../../../lib/byline/byline.tsx'
import { whenText } from '../../../lib/when.ts'
import { isSnoozed, threads, unreadCount } from '../../../lib/inbox.ts'
import { hrefTo } from '../../../lib/router.ts'
import { update, useStore } from '../../../lib/store.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { firstStop, stepThrough } from './listKeys.ts'
import { markRead, notesOf, type Note } from './notes.ts'

const SHOWN = 20

function useNotes(project: string): { note: Note; to: string }[] {
  const inbox = useStore(s => s.inbox)
  const workAttempts = useStore(s => s.workAttempts)
  const workOrders = useStore(s => s.workOrders)
  const agentSessions = useStore(s => s.agentSessions)
  return useMemo(() => notesOf({ inbox, workAttempts, workOrders, agentSessions }, project), [inbox, workAttempts, workOrders, agentSessions, project])
}

export function Notifications({ project }: { project: string }) {
  const panel = usePopover<HTMLButtonElement>()
  const notes = useNotes(project).filter(({ note }) => !isSnoozed(note))
  const unread = unreadCount(notes.map(one => one.note))
  const [shown, setShown] = useState('all')
  const listed = threads(notes.map(one => one.note)).filter(({ latest }) => shown === 'all' || !latest.read)
  const { shown: start, more } = useShortList(listed, { first: SHOWN })
  const read = (ids: ReadonlySet<string>) => update(s => {
    const inbox = markRead(s.inbox, ids)
    return { inbox, inboxUnread: unreadCount(inbox) }
  })
  return (
    <>
      <IconButton ref={panel.ref} icon="bell" className="fac-bell" label={unread ? `Notifications, ${unread} unread` : 'Notifications'} data-unread={unread > 0 || undefined} aria-haspopup="dialog" aria-expanded={panel.open} onClick={panel.toggle} />
      {panel.open && (
        <Popover anchor={panel.anchor} onClose={panel.close} side="bottom" align="end" width={340} label="Notifications" className="fac-notes">
          <header className="fac-notes-head">
            <h2>Notifications</h2>
            {unread > 0 && <Button kind="ghost" size="sm" onClick={() => read(new Set(notes.map(one => one.note.id)))}>Mark all as read</Button>}
          </header>
          {notes.length > 0 && <Tabs variant="line" label="Show" tabs={[{ id: 'all', label: 'All' }, { id: 'unread', label: 'Unread' }]} value={shown} onChange={setShown} />}
          {listed.length ? (
            <div className="fac-notes-list">
              <ul ref={firstStop} onKeyDown={stepThrough}>
                {start.map(({ latest }) => (
                  <li key={latest.id}>
                    <a className="press-row" href={hrefTo(notes.find(one => one.note === latest)!.to)} data-unread={!latest.read || undefined} onClick={() => { read(new Set([latest.id])); panel.close() }}>
                      {latest.agent ? <AgentMark size={18} /> : <Avatar id={latest.who} size={18} />}
                      <span className="fac-note-line"><NoteLine note={latest} /></span>
                      <span className="fac-note-at">{whenText(latest.at ?? latest.time, { short: true })}</span>
                    </a>
                  </li>
                ))}
              </ul>
              {more}
            </div>
          ) : <div ref={firstStop} role="status" tabIndex={0} aria-label={notes.length ? 'Nothing unread' : 'No notifications'}><EmptyState variant="compact" title={notes.length ? 'Nothing unread' : 'No notifications'} /></div>}
        </Popover>
      )}
    </>
  )
}
