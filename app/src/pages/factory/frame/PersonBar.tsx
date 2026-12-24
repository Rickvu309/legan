import { useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, Icon, IconButton, Popover, Tabs, Text, usePerson, usePopover } from '../../../design-system/index.ts'
import { whenText } from '../../../lib/when.ts'
import { threads, unreadCount } from '../../../lib/inbox.ts'
import { hrefTo } from '../../../lib/router.ts'
import { update, useStore, type AppState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { HelpMenu } from '../../../shell/HelpMenu.tsx'
import { recordPath } from '../kit/kinds.ts'
import { firstStop, stepThrough } from './listKeys.ts'
import { agentPath } from './paths.ts'

type Note = AppState['inbox'][number]

const NONE: never[] = []
const SHOWN = 20

export function PersonBar() {
  const me = useStore(s => s.session.me)
  const name = usePerson(me)?.name ?? 'You'
  const account = usePopover<HTMLButtonElement>()
  const help = usePopover<HTMLButtonElement>()
  return (
    <div className="fac-person">
      <Button ref={account.ref} kind="ghost" className="fac-me" aria-label={`Account: ${name}, workspace menu`} aria-haspopup="menu" aria-expanded={account.open}
        onClick={event => {
          event.stopPropagation()
          account.toggle()
        }}><span className="fac-me-mark" aria-hidden="true"><Avatar id={me} size={23} /></span><Text tone="inherit" truncate title={name}>{name}</Text><Icon name="chevronDown" size={12} /></Button>
      <IconButton ref={help.ref} icon="help" label="Help" aria-haspopup="menu" aria-expanded={help.open} onClick={help.toggle} />
      {account.open && actions.workspaceMenu?.(account)}
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
    </div>
  )
}

function useNotes(project: string): { note: Note; to: string }[] {
  const inbox = useStore(s => s.inbox)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const sessions = useStore(s => s.agentSessions)
  return useMemo(() => inbox.filter(one => !one.archived && !one.issue).flatMap(note => {
    const attempt = attempts.find(one => one.session === note.session)
    const order = attempt && orders.find(one => one.id === attempt.order)
    if (order) return [{ note, to: recordPath('workOrder', order.key) }]
    const session = sessions.find(one => one.id === note.session)
    return session?.project === project ? [{ note, to: agentPath(project, session.id) }] : []
  }), [inbox, attempts, orders, sessions, project])
}

export function Notifications({ project }: { project: string }) {
  const panel = usePopover<HTMLButtonElement>()
  const notes = useNotes(project)
  const unread = unreadCount(notes.map(one => one.note))
  const [shown, setShown] = useState('all')
  const listed = threads(notes.map(one => one.note)).filter(({ latest }) => shown === 'all' || !latest.read)
  const read = (ids: ReadonlySet<string>) => update(s => {
    const inbox = s.inbox.map(one => ids.has(one.id) ? { ...one, read: true } : one)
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
            <ul ref={firstStop} onKeyDown={stepThrough}>
              {listed.slice(0, SHOWN).map(({ latest }) => (
                <li key={latest.id}>
                  <a href={hrefTo(notes.find(one => one.note === latest)!.to)} data-unread={!latest.read || undefined} onClick={() => { read(new Set([latest.id])); panel.close() }}>
                    <Avatar id={latest.who} size={18} />
                    <span className="fac-note-line">{latest.line}</span>
                    <span className="fac-note-at">{whenText(latest.time, { short: true })}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : <div ref={firstStop} role="status" tabIndex={0} aria-label={notes.length ? 'Nothing unread' : 'No notifications'}>{notes.length ? <EmptyState variant="compact" title="Nothing unread" /> : <EmptyState variant="compact" title="No notifications" text="Legan tells you here when a build finishes or needs an answer." />}</div>}
        </Popover>
      )}
    </>
  )
}
