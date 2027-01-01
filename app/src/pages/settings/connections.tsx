import { useState, type ComponentProps } from 'react'
import type { Connection } from '../../../../shared/index.ts'
import { useStore, update } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { reconnectGmail as connectMailbox } from '../reviews/model.ts'
import { navigate } from '../../lib/router.ts'
import { Input, SettingsSection, SettingsCard, SettingsRow, Button, EmptyState, Icon, LeganLogo, toast } from '../../design-system/index.ts'
import { Page, Go, Val, MetaGap, RowMenu, confirmDialog, logAudit, me } from './kit.tsx'
import { ChannelsStatus, goChannel, useChannelCards } from './channelPages.tsx'

type MenuItems = ComponentProps<typeof RowMenu>['items']

const ICONS: Record<string, string> = { gmail: 'mail', drive: 'docRow', calendar: 'calendar', outlook: 'mail', teams: 'chat', dropbox: 'folder', zoom: 'people' }

function setStatus(id: string, changes: Partial<Connection>) {
  update(s => ({ connections: s.connections.map(c => c.id === id ? { ...c, ...changes } : c) }))
}

export function reconnectGmail() {
  connectMailbox()
  navigate('/settings/connections/gmail')
}

function connect(c: Connection) {
  if (c.id === 'gmail') return reconnectGmail()
  setStatus(c.id, { status: 'connected' })
  logAudit(me().id, `Connected ${c.name}`)
  toast(`${c.name} connected`)
}

function disconnect(c: Pick<Connection, 'id' | 'name'>) {
  setStatus(c.id, { status: 'available' })
  logAudit(me().id, `Disconnected ${c.name}`)
  toast(`${c.name} disconnected`)
}

function EnabledRow({ icon, label, description, items }: { icon: string; label: string; description: string; items: MenuItems }) {
  return <SettingsRow icon={icon} label={label} description={description} control={<RowMenu label={`Actions for ${label}`} items={items} />} />
}

const NO_CONNECTIONS: Connection[] = []

const openItem = (label: string, route: string) => ({ id: 'open', label: `Open ${label} settings`, icon: 'gear', onSelect: () => navigate(route) })

const connectionItems = (c: Connection) => c.id === 'gmail'
  ? [openItem(c.name, '/settings/connections/gmail')]
  : [{ id: 'dis', label: `Disconnect ${c.name}`, icon: 'close', danger: true, onSelect: () => disconnect(c) }]

export function Connections() {
  const stored = useStore(s => s.connections)
  const conns = available('integrations') ? stored : NO_CONNECTIONS
  const [q, setQ] = useState('')
  const t = q.trim().toLowerCase()
  const match = (c: Pick<Connection, 'name' | 'description'>) => !t || (c.name + ' ' + c.description).toLowerCase().includes(t)
  const gmail = conns.find(c => c.id === 'gmail')
  const attention = gmail?.status === 'needs-signin' && match(gmail)
  const cards = useChannelCards().filter(c => match({ name: c.label, description: c.description }))
  const enabled = conns.filter(c => c.status === 'connected' && match(c))
  const toConnect = conns.filter(c => c.status === 'available' && match(c))
  const channelsOn = cards.filter(c => c.connected)
  const channelsOff = cards.filter(c => !c.connected)

  return (
    <Page title="Integrations" sub={available('reviews') ? 'Services Legan can read from or send through. A person approves every send.' : 'Services Legan can read from or send through.'}>
      <label className="s-bigsearch">
        <Icon name="search16" />
        <Input bare value={q} onChange={e => setQ(e.target.value)} placeholder="Search integrations…" aria-label="Search integrations" spellCheck={false} />
      </label>

      {attention && (
        <SettingsSection className="s-section" title="Needs attention">
          <SettingsCard flush>
            <SettingsRow icon="mail" label="Gmail needs sign-in" description={<>{gmail.account}<MetaGap />CL-16 meeting summary saved. Nothing was sent.</>}>
              <Button kind="primary" onClick={reconnectGmail}>Reconnect</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}

      {enabled.length + channelsOn.length > 0 && (
        <SettingsSection className="s-section" title="Enabled">
          <SettingsCard flush>
            {enabled.map(c => <EnabledRow key={c.id} icon={ICONS[c.id] || 'sConn'} label={c.name} description={c.id === 'gmail' ? 'Approval required to send' : c.description} items={connectionItems(c)} />)}
            {channelsOn.map(c => <EnabledRow key={c.kind} icon={c.icon} label={c.label} description={c.description} items={[openItem(c.label, c.route)]} />)}
          </SettingsCard>
        </SettingsSection>
      )}

      {toConnect.length + channelsOff.length > 0 && (
        <SettingsSection className="s-section" title="Available">
          <SettingsCard flush>
            {channelsOff.map(c => (
              <SettingsRow key={c.kind} icon={c.icon} label={c.label} description={c.description} onClick={() => goChannel(c.kind)}>
                <Val>Set up</Val><Go />
              </SettingsRow>
            ))}
            {toConnect.map(c => (
              <SettingsRow key={c.id} icon={ICONS[c.id] || 'sConn'} label={c.name} description={c.description} onClick={() => connect(c)}>
                <Val>Connect</Val><Go />
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}

      <ChannelsStatus />

      {t && !attention && enabled.length + toConnect.length + cards.length === 0 && (
        <EmptyState title={`No integrations match “${q.trim()}”`} action={<Button onClick={() => setQ('')}>Clear search</Button>} />
      )}
    </Page>
  )
}

function DisconnectGmailBody({ account }: { account: string | undefined }) {
  const draft = useStore(s => s.reviews.find(r => r.owner === s.session.me && r.status === 'recovered'))
  return <>
    Legan will lose access to {account}. Drafting and sending through this mailbox will pause.
    {draft && <div className="item">
      <Icon name="file" />
      <div><div className="a">{draft.id} {draft.title}</div><div className="b">Your draft will stay saved.</div></div>
    </div>}
  </>
}

const disconnectGmail = (account: string | undefined) => confirmDialog({
  title: 'Disconnect Gmail?', confirm: 'Disconnect', tone: 'danger',
  body: <DisconnectGmailBody account={account} />,
  onConfirm: () => disconnect({ id: 'gmail', name: 'Gmail' }),
})

export function Gmail() {
  const g = useStore(s => s.connections.find(c => c.id === 'gmail'))!
  const draft = useStore(s => s.reviews.find(r => r.status === 'recovered' && r.owner === s.session.me))
  const team = useStore(s => s.teams.find(t => t.id === s.issues.find(i => i.id === draft?.issue)?.team))
  const draftsOnly = useStore(s => s.settings.agent.sendThrough === 'Drafts only')
  const connected = g.status === 'connected'
  const needs = g.status === 'needs-signin'
  const status = connected
    ? <><span className="s-live" />Connected as {g.account}{g.reconnectedAt && <><MetaGap />Reconnected {g.reconnectedAt}</>}</>
    : needs ? <><span className="s-live off" />Needs sign-in<MetaGap />{g.account}</>
    : <><span className="s-live off" />Not connected</>

  return (
    <Page crumbs={{ to: '/settings/connections', label: 'Integrations' }}
      icon={<Icon name="mail" size={24} />} title="Gmail" sub={status}>

      {connected && g.draftRestored && draft && (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            <div className="s-restored">
              <div className="top">
                <Icon name="statusDone" />
                <div><div className="t">Draft restored</div><div className="s">Nothing was sent.</div></div>
              </div>
              <div className="item">
                <span style={{ width: 24, display: 'inline-flex' }}><LeganLogo size={24} /></span>
                <div className="m"><div className="a">{draft.title}</div><div className="b">{team && <>{team.name}<MetaGap /></>}{draft.id}<MetaGap />Ready for review</div></div>
                <span className="ago">4m ago</span>
                <Button kind="ghost" className="later" onClick={() => { setStatusLater(); toast('Draft stays in Reviews') }}>Later</Button>
                <Button kind="primary" className="review" onClick={() => navigate('/review/' + draft.id)}>Review draft</Button>
              </div>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="Mailbox permissions">
        <SettingsCard flush>
          <SettingsRow label="Read linked threads" description="Only threads linked to an issue"><Val>Allowed</Val></SettingsRow>
          <SettingsRow label={`Send from ${g.account}`} description="You approve each message before it leaves"><Val>{draftsOnly ? 'Drafts only' : 'Approval required'}</Val></SettingsRow>
          <SettingsRow label="Delete or archive mail" description="Legan never changes your mailbox"><Val>Blocked</Val></SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="Connection">
        <SettingsCard flush>
          {connected ? (
            <SettingsRow label="Disconnect Gmail" description="Drafts stay saved. Sending pauses until you reconnect.">
              <Button onClick={() => disconnectGmail(g.account)}>Disconnect</Button>
            </SettingsRow>
          ) : (
            <SettingsRow label={needs ? 'Sign in to Gmail' : 'Connect Gmail'} description="Drafts stay saved while sending is paused.">
              <Button kind="primary" onClick={reconnectGmail}>{needs ? 'Reconnect' : 'Connect'}</Button>
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

function setStatusLater() { setStatus('gmail', { draftRestored: false }) }
