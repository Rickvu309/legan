import { useEffect, useRef, useState } from 'react'
import type { DeviceSession } from '../../../../shared/index.ts'
import { getState, update, useStore } from '../../lib/store.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { api } from '../../lib/remote/index.ts'
import { useTime } from '../../lib/presentation.ts'
import { recentText, whenText } from '../../lib/when.ts'
import { Badge, Button, Callout, SettingsRow, SettingsSection, Spinner, Stack, toast } from '../../design-system/index.ts'
import { Card, confirmDialog } from './kit.tsx'

const HOUR = 3600000
const RETRY = 'Check your connection, then try again.'

function lastUsed(at: string): string {
  if (Date.now() - Date.parse(at) < HOUR) return 'Used in the last hour'
  return `Last used ${recentText(at) ?? whenText(at, { day: true, mid: true })}`
}

const byUse = (a: DeviceSession, b: DeviceSession) =>
  Number(b.current) - Number(a.current) || Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt)

const nameOf = (session: DeviceSession): string => session.browser || (session.current ? 'This browser' : 'Unknown browser')

type Load = 'loading' | 'failed' | 'ready'

type SessionListProps = {
  load: Load
  sessions: DeviceSession[]
  onRetry: () => void
  onLogOut: (session: DeviceSession) => Promise<void>
  onLogOutOthers: () => Promise<void>
}

function SessionList({ load, sessions, onRetry, onLogOut, onLogOutOthers }: SessionListProps) {
  const time = useTime()
  const office = useStore(officeOpen)
  const section = useRef<HTMLDivElement>(null)
  const others = sessions.filter(s => !s.current).length
  const loggedIn = (s: DeviceSession) => `Logged in ${time(whenText(s.signedInAt, { mid: true }))}`
  const settle = (said: string) => {
    toast(said)
    requestAnimationFrame(() => section.current?.focus({ preventScroll: true }))
  }
  const askOne = async (s: DeviceSession) => {
    const done = await confirmDialog({
      title: s.browser ? `Log out ${s.browser}?` : 'Log out the unknown browser?', confirm: 'Log out', tone: 'danger',
      body: <Stack gap={2}><span>{lastUsed(s.lastUsedAt)}. {loggedIn(s)}.</span><span>To use Legan there again, you’ll need to log in.</span></Stack>,
      onConfirm: () => onLogOut(s).catch(cause => { throw new Error(`Couldn’t log it out. ${RETRY}`, { cause }) }),
    })
    if (done) settle('That browser is logged out')
  }
  const askOthers = async () => {
    const done = await confirmDialog({
      title: 'Log out all other browsers?', confirm: 'Log out all others', tone: 'danger',
      body: `This logs out ${others} other browsers. You stay logged in here.`,
      onConfirm: () => onLogOutOthers().catch(cause => { throw new Error(`Couldn’t log them out. ${RETRY}`, { cause }) }),
    })
    if (done) settle('All other browsers logged out')
  }
  return (
    <SettingsSection className="s-sessions" title="Where you’re logged in"
      description={load === 'loading' && !office ? 'Log out any browser you don’t recognize.' : load !== 'ready' ? undefined : others ? 'Log out any browser you don’t recognize.' : 'You’re not logged in anywhere else.'}
      actions={load === 'ready' && others > 1 && <Button onClick={() => void askOthers()}>Log out all others</Button>}>
      {load === 'failed' ? (
        <Callout tone="error" title="Couldn’t load this list">
          <Stack gap={2} align="start">{RETRY}<Button size="sm" onClick={onRetry}>Try again</Button></Stack>
        </Callout>
      ) : (
        <div ref={section} tabIndex={-1} className="s-sessions-list"><Card>
          {load === 'loading' ? <Stack align="center" padding={6}><Spinner size="sm" label="Loading where you’re logged in" /></Stack>
            : sessions.toSorted(byUse).map(s => (
              <SettingsRow key={s.id} label={nameOf(s)}
                description={s.current ? loggedIn(s) : <><span>{lastUsed(s.lastUsedAt)}.</span> <span>{loggedIn(s)}.</span></>}
                control={s.current ? s.browser && <Badge>This browser</Badge>
                  : <Button aria-label={`Log out ${nameOf(s)}. ${loggedIn(s)}`} onClick={() => void askOne(s)}>Log out</Button>} />
            ))}
        </Card></div>
      )}
    </SettingsSection>
  )
}

type Source = {
  list: () => Promise<DeviceSession[]>
  end: (id: string) => Promise<void>
  endOthers: () => Promise<void>
}

const demo: Source = {
  list: async () => getState().sessions,
  end: async id => update(state => ({ sessions: state.sessions.filter(s => s.id !== id) })),
  endOthers: async () => update(state => ({ sessions: state.sessions.filter(s => s.current) })),
}

export function Sessions({ source = available('localSessions') ? demo : api().sessions }: { source?: Source }) {
  const [{ load, sessions }, set] = useState<{ load: Load; sessions: DeviceSession[] }>({ load: 'loading', sessions: [] })
  const read = () => {
    set({ load: 'loading', sessions: [] })
    source.list().then(found => set({ load: 'ready', sessions: found }), () => set({ load: 'failed', sessions: [] }))
  }
  useEffect(read, [])
  const keep = (stays: (session: DeviceSession) => boolean) => set(state => ({ ...state, sessions: state.sessions.filter(stays) }))
  return (
    <SessionList load={load} sessions={sessions} onRetry={read}
      onLogOut={session => source.end(session.id).then(() => keep(s => s.id !== session.id))}
      onLogOutOthers={() => source.endOthers().then(() => keep(s => s.current))} />
  )
}
