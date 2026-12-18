import { useMemo, useState } from 'react'
import { useStore } from '../../lib/store.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, IconButton, PrefixInput, Callout, Dialog, openDialog, copyWithToast, toast } from '../../design-system'
import { Page, Val, MenuRow, MetaGap, RowMenu, confirmDialog, logAudit, me } from './kit.jsx'
import {
  CHANNELS, DEMO_CODE, EMAIL, MATCH, RULES, addSender, cancelTelegramLink, connectEmail, disconnect, ignoreMessage, removeSender,
  sendTestMessage, sendToTriage, setChannel, startTelegramLink, useDates, verifyTelegramCode,
} from './channels.js'
import { triageTeam } from '../../lib/triage.js'
import { available } from '../../lib/available.js'
import { ChannelsStatus as RemoteChannelsStatus, RemoteEmail, RemoteTelegram, useRemoteChannelCards } from './remoteChannelPages.jsx'
import './channels.css'

const CRUMB = { to: '/settings/connections', icon: 'connection', label: 'Integrations' }

const brand = kind => ({ icon: <Icon name={CHANNELS[kind].icon} size={24} />, title: CHANNELS[kind].label })

function Requests({ kind, ch, children }) {
  const teams = useStore(s => s.teams)
  const team = triageTeam(ch, teams)
  const open = teams.filter(t => !t.archived && t.joined !== false)
  const [sent, setSent] = useState(null)
  return (
    <SettingsSection className="s-section" title="Requests">
      <SettingsCard flush>
        {children}
        <MenuRow label="Team" help="New requests land in this team’s Triage." value={team?.name || 'No team'} width={220}
          items={open.map(t => ({ id: t.id, label: t.name, checked: team?.id === t.id, onSelect: () => { setChannel(kind, { team: t.id }); toast(`${CHANNELS[kind].label} requests go to ${t.name}`) } }))} />
        <SettingsRow label="Open Triage" description={team ? `Accept or decline requests in ${team.name}.` : 'Join a team to receive requests.'}
          href={team ? hrefTo(`/team/${team.id}/triage`) : undefined} disabled={!team}>
          <Icon name="sChev" />
        </SettingsRow>
        <SettingsRow label="Send a test message"
          description={sent ? <>Arrived as {sent}. <a href={hrefTo('/issue/' + sent)}>Open it</a></> : `This demo has no ${kind === 'email' ? 'mail server' : 'Telegram bot'}, so a sample request arrives as if you sent it.`}>
          <Button onClick={() => setSent(sendTestMessage(kind)?.id ?? null)}>Send test message</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function Rules({ kind }) {
  return (
    <SettingsSection className="s-section" title="Rules" description="Legan checks these in order. The first one that matches wins.">
      <SettingsCard flush>
        {RULES[kind].map(r => <SettingsRow key={r.id} label={r.title} description={r.text} />)}
      </SettingsCard>
    </SettingsSection>
  )
}

function AddSenderDialog({ close }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const add = () => {
    const msg = addSender(v)
    if (msg) { setErr(msg); return }
    logAudit(me().id, `Allowed ${v.trim().toLowerCase()} to send requests by email`)
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Add a sender" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={add} disabled={!EMAIL.test(v.trim())}>Add sender</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Email address</div>
        <PrefixInput autoFocus value={v} placeholder="name@company.vn" aria-label="Sender email" error={err || undefined} spellCheck={false}
          onChange={x => { setV(x); if (err) setErr('') }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
      </div>
    </Dialog>
  )
}

const openAddSender = () => openDialog(close => <AddSenderDialog close={close} />)

function Held() {
  const messages = useStore(s => s.channelMessages)
  const held = useMemo(() => messages.filter(m => m.channel === 'email' && m.routing === 'held'), [messages])
  const d = useDates()
  if (!held.length) return null
  return (
    <SettingsSection className="s-section" title="Held messages" description="From senders who aren’t allowed. Nothing was created.">
      <SettingsCard flush>
        {held.map(m => (
          <SettingsRow key={m.id} label={m.subject || m.text.slice(0, 60)} description={<>{m.from}<MetaGap />{d.when(m.receivedAt)}<MetaGap />{MATCH[m.match]}</>}>
            <span className="ch-actions">
              <Button kind="ghost" onClick={() => { ignoreMessage(m.id); toast('Message ignored') }}>Ignore</Button>
              <Button onClick={() => sendToTriage(m.id)}>Send to Triage</Button>
            </span>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}

function DemoEmail() {
  const ch = useStore(s => s.channels.email)
  const connected = ch.status === 'connected'
  const status = connected
    ? <><span className="s-live" />Connected<MetaGap />{ch.address}</>
    : <><span className="s-live off" />Not connected</>
  return (
    <Page crumbs={{ ...CRUMB, current: 'Email' }} {...brand('email')} sub={status}>
      {!connected && (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            <SettingsRow label="Connect Email" description="Get an address to forward requests to. Each one becomes an issue in Triage, with the subject as the title.">
              <Button kind="primary" onClick={() => { connectEmail(); logAudit(me().id, 'Connected Email'); toast('Email connected') }}>Connect</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
      {connected && <>
        <Requests kind="email" ch={ch}>
          <SettingsRow label="Forwarding address" description="Send or forward requests to this address.">
            <span className="ch-actions"><Val strong>{ch.address}</Val>
              <IconButton icon="copy" size="sm" label="Copy address" onClick={() => copyWithToast(ch.address, 'Address copied')} /></span>
          </SettingsRow>
        </Requests>
        <SettingsSection className="s-section" title="Allowed senders" description="Mail from anyone else waits below until you send it to Triage."
          actions={<Button size="sm" icon="plus" onClick={openAddSender}>Add</Button>}>
          {ch.allowedSenders.length > 0 && (
            <SettingsCard flush>
              {ch.allowedSenders.map(a => (
                <SettingsRow key={a} label={a}>
                  <RowMenu label={`Actions for ${a}`} items={[
                    { id: 'remove', label: 'Remove sender', icon: 'trash', danger: true, onSelect: () => { removeSender(a); toast(`${a} removed`) } },
                  ]} />
                </SettingsRow>
              ))}
            </SettingsCard>
          )}
        </SettingsSection>
        <Held />
        <Rules kind="email" />
        <SettingsSection className="s-section" title="Connection">
          <SettingsCard flush>
            <SettingsRow label="Disconnect Email" description="Mail to this address is no longer accepted. Issues already in Triage stay.">
              <Button onClick={() => confirmDialog({
                title: 'Disconnect Email?', danger: true, confirm: 'Disconnect',
                body: `Mail sent to ${ch.address} will no longer reach the workspace. Issues already in Triage stay where they are.`,
                onConfirm: () => { disconnect('email'); logAudit(me().id, 'Disconnected Email'); toast('Email disconnected') },
              })}>Disconnect</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      </>}
    </Page>
  )
}

function LinkCode() {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const link = () => {
    const msg = verifyTelegramCode(v)
    if (msg) { setErr(msg); return }
    logAudit(me().id, 'Linked Telegram')
    toast('Telegram linked')
  }
  return (
    <SettingsSection className="s-section" title="Link your account">
      <SettingsCard flush>
        <div className="ch-code">
          <Callout tone="neutral" icon="details" title="This demo has no Telegram bot">
            In the product, the Legan bot sends you a 6-digit code in Telegram. Here, use {DEMO_CODE}.
          </Callout>
        </div>
        <SettingsRow label="Code" description="Enter the 6-digit code to link this Telegram account.">
          <div className="s-fieldbox ch-add">
            <PrefixInput value={v} placeholder="000000" aria-label="Code" error={err || undefined} inputMode="numeric" autoComplete="one-time-code"
              onChange={x => { setV(x); if (err) setErr('') }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); link() } }} />
            <Button kind="primary" onClick={link}>Link</Button>
          </div>
        </SettingsRow>
        <SettingsRow label="Cancel linking" description="You can start again at any time.">
          <Button kind="ghost" onClick={cancelTelegramLink}>Cancel</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function DemoTelegram() {
  const ch = useStore(s => s.channels.telegram)
  const connected = ch.status === 'connected'
  const status = connected
    ? <><span className="s-live" />Linked to @{ch.username}</>
    : ch.status === 'connecting' ? <><span className="s-live off" />Waiting for code</>
    : <><span className="s-live off" />Not connected</>
  return (
    <Page crumbs={{ ...CRUMB, current: 'Telegram' }} {...brand('telegram')} sub={status}>
      {ch.status === 'not_connected' && (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            <SettingsRow label="Link Telegram" description="Link your account with a one-time code. Your messages become issues in Triage.">
              <Button kind="primary" onClick={startTelegramLink}>Link account</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
      {ch.status === 'connecting' && <LinkCode />}
      {connected && <>
        <Requests kind="telegram" ch={ch}>
          <SettingsRow label="Accepted from" description="Only your linked account can send requests."><Val strong>@{ch.username} ({ch.displayName})</Val></SettingsRow>
        </Requests>
        <Rules kind="telegram" />
        <SettingsSection className="s-section" title="Connection">
          <SettingsCard flush>
            <SettingsRow label="Unlink Telegram" description="Messages from Telegram are no longer accepted. Issues already in Triage stay.">
              <Button onClick={() => confirmDialog({
                title: 'Unlink Telegram?', danger: true, confirm: 'Unlink',
                body: `Messages from @${ch.username} will no longer reach the workspace. Issues already in Triage stay where they are.`,
                onConfirm: () => { disconnect('telegram'); logAudit(me().id, 'Unlinked Telegram'); toast('Telegram unlinked') },
              })}>Unlink</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      </>}
    </Page>
  )
}

const channelCard = (kind, ch, teams) => ({
  kind, ...CHANNELS[kind], connected: ch.status === 'connected',
  description: ch.status === 'connected'
    ? `Requests go to ${triageTeam(ch, teams)?.name || 'no team'} Triage`
    : kind === 'email' ? 'Forward requests by email. They land in Triage.' : 'Send requests from Telegram. They land in Triage.',
})

function useDemoChannelCards() {
  const channels = useStore(s => s.channels)
  const teams = useStore(s => s.teams)
  return Object.keys(channels).map(kind => channelCard(kind, channels[kind], teams))
}

const demo = available('localChannels')
export const Email = demo ? DemoEmail : RemoteEmail
export const Telegram = demo ? DemoTelegram : RemoteTelegram
export const useChannelCards = demo ? useDemoChannelCards : useRemoteChannelCards
export const ChannelsStatus = demo ? () => null : RemoteChannelsStatus

export const goChannel = kind => navigate(CHANNELS[kind].route)
