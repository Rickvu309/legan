import { useState } from 'react'
import { useStore, update } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { reconnectGmail as connectMailbox } from '../reviews/model.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { Input, SettingsSection, SettingsCard, SettingsRow, Button, EmptyState, Icon, LeganLogo, Dialog, Menu, usePopover, openDialog, toast } from '../../design-system'
import { Page, Go, Val, MetaGap, logAudit, me } from './kit.jsx'
import { ChannelsStatus, goChannel, useChannelCards } from './channelPages.jsx'

const ICONS = { gmail: 'mail', drive: 'docRow', calendar: 'calendar' }

function setStatus(id, changes) {
  update(s => ({ connections: s.connections.map(c => c.id === id ? { ...c, ...changes } : c) }))
}

export function reconnectGmail() {
  connectMailbox()
  navigate('/settings/connections/gmail')
}

function connect(c) {
  if (c.id === 'gmail') return reconnectGmail()
  setStatus(c.id, { status: 'connected' })
  logAudit(me().id, `Connected ${c.name}`)
  toast(`${c.name} connected`)
}

function disconnect(c) {
  setStatus(c.id, { status: 'available' })
  logAudit(me().id, `Disconnected ${c.name}`)
  toast(`${c.name} disconnected`)
}

function EnabledCard({ c }) {
  const p = usePopover()
  const body = (
    <>
      <span className="ico-box"><Icon name={ICONS[c.id] || 'sConn'} /></span>
      <div><div className="a">{c.name}</div><div className="b">{c.id === 'gmail' ? 'Approval required to send' : c.description}</div></div>
    </>
  )
  if (c.id === 'gmail') return <a className="s-conn" href={hrefTo('/settings/connections/gmail')}>{body}</a>
  return (
    <>
      <button ref={p.ref} type="button" className="s-conn" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>{body}</button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={200} items={[
        { id: 'dis', label: `Disconnect ${c.name}`, icon: 'close', danger: true, onSelect: () => disconnect(c) },
      ]} />}
    </>
  )
}

const NO_CONNECTIONS = []

export function Connections() {
  const stored = useStore(s => s.connections)
  const conns = available('integrations') ? stored : NO_CONNECTIONS
  const [q, setQ] = useState('')
  const t = q.trim().toLowerCase()
  const match = c => !t || (c.name + ' ' + c.description).toLowerCase().includes(t)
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
        <Input bare value={q} onChange={e => setQ(e.target.value)} placeholder="Search connections" aria-label="Search connections" spellCheck={false} />
      </label>

      {attention && (
        <SettingsSection className="s-section" title="Needs attention">
          <SettingsCard flush>
            <div className="s-alert">
              <Icon name="mail" />
              <div className="main">
                <div className="t">Gmail needs sign-in<span className="mail">{gmail.account}</span></div>
                <div className="s">CL-16 meeting summary saved. Nothing was sent.</div>
              </div>
              <Button kind="primary" onClick={reconnectGmail}>Reconnect</Button>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      {enabled.length + channelsOn.length > 0 && (
        <section className="s-enabled" aria-label="Enabled">
          <div className="s-caption">Enabled</div>
          <div className="s-conn-grid">
            {enabled.map(c => <EnabledCard key={c.id} c={c} />)}
            {channelsOn.map(c => (
              <a key={c.kind} className="s-conn" href={hrefTo(c.route)}>
                <span className="ico-box"><Icon name={c.icon} /></span>
                <div><div className="a">{c.label}</div><div className="b">{c.description}</div></div>
              </a>
            ))}
          </div>
        </section>
      )}

      {toConnect.length + channelsOff.length > 0 && (
        <SettingsSection className="s-section" title="Available">
          <SettingsCard flush>
            {channelsOff.map(c => (
              <SettingsRow key={c.kind} label={c.label} description={c.description} onClick={() => goChannel(c.kind)}>
                <Val>Set up</Val><Go />
              </SettingsRow>
            ))}
            {toConnect.map(c => (
              <SettingsRow key={c.id} label={c.name} description={c.description} onClick={() => connect(c)}>
                <Val>Connect</Val><Go />
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}

      <ChannelsStatus />

      {t && !attention && enabled.length + toConnect.length + cards.length === 0 && (
        <EmptyState title={`No connections match “${q.trim()}”`}><Button onClick={() => setQ('')}>Clear search</Button></EmptyState>
      )}
    </Page>
  )
}

function DisconnectGmail({ close, account }) {
  const draft = useStore(s => s.reviews.find(r => r.owner === s.session.me && r.status === 'recovered'))
  return (
    <Dialog onClose={close} width={520} title="Disconnect Gmail?" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="danger" onClick={() => { close(); disconnect({ id: 'gmail', name: 'Gmail' }) }}>Disconnect</Button></>}>
      <div className="dialog-body">
        Legan will lose access to {account}. Drafting and sending through this mailbox will pause.
        {draft && <div className="item">
          <Icon name="file" />
          <div><div className="a">{draft.id} {draft.title}</div><div className="b">Your draft will stay saved.</div></div>
        </div>}
      </div>
    </Dialog>
  )
}

export function Gmail() {
  const g = useStore(s => s.connections.find(c => c.id === 'gmail'))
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
    <Page crumbs={{ to: '/settings/connections', icon: 'connection', label: 'Integrations', current: 'Gmail' }}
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
              <Button onClick={() => openDialog(close => <DisconnectGmail close={close} account={g.account} />)}>Disconnect</Button>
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
