import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { Channels } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { useStore } from '../../lib/store.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, IconButton, PrefixInput, Callout, Dialog, EmptyState, openDialog, copyWithToast, toast, breakable } from '../../design-system/index.ts'
import { Page, Val, MenuRow, RowMenu, confirmDialog, logAudit, me } from './kit.tsx'
import {
  CHANNELS, DEMO_CODE, EMAIL, RULES, addSender, cancelTelegramLink, connectEmail, disconnect, heldMail, removeSender,
  sendTestMessage, setChannel, startTelegramLink, verifyTelegramCode,
} from './channels.ts'
import { useDates } from './dates.ts'
import { triageTeam } from '../../lib/triage.ts'
import { available } from '../../lib/available.ts'
import { ChannelsStatus as RemoteChannelsStatus, ConfirmSentence, HeldNote, RemoteEmail, RemoteTelegram, askRemoveSender, useRemoteChannelCards } from './remoteChannelPages.tsx'
import { confirmParts } from './remoteChannels.ts'
import './channels.css'

type Kind = keyof Channels

const kindsOf = (channels: Channels): Kind[] => Object.keys(channels) as Kind[]

const brand = (kind: Kind) => ({ icon: <Icon name={CHANNELS[kind].icon} size={24} />, title: CHANNELS[kind].label })

function Requests({ kind, ch, children }: { kind: Kind; ch: Channels[Kind]; children?: ReactNode }) {
  const teams = useStore(s => s.teams)
  const team = triageTeam(ch, teams)
  const open = teams.filter(t => !t.archived && t.joined !== false)
  const [sent, setSent] = useState<string | null>(null)
  return (
    <SettingsSection className="s-section" title="Requests">
      <SettingsCard flush>
        {children}
        <MenuRow label="Team" help="New requests land in this team’s Triage." value={team?.name || 'No team'} width={220}
          items={open.map(t => ({ id: t.id, label: t.name, checked: team?.id === t.id, onSelect: () => { setChannel(kind, { team: t.id }); toast(`${CHANNELS[kind].label} requests go to ${t.name}`) } }))} />
        <SettingsRow label="Send a test message"
          description={sent ? <>Arrived as {sent}. <a href={hrefTo('/issue/' + sent)}>Open it</a></> : `This demo has no ${CHANNELS[kind].demoMissing}, so a sample request arrives as if you sent it.`}>
          <Button onClick={() => setSent(sendTestMessage(kind)?.id ?? null)}>Send test message</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function Rules({ kind }: { kind: Kind }) {
  return (
    <SettingsSection className="s-section" title="Rules" description="Legan checks these in order. The first one that matches wins.">
      <SettingsCard flush>
        {RULES[kind].map(r => <SettingsRow key={r.id} label={r.title} description={r.text} />)}
      </SettingsCard>
    </SettingsSection>
  )
}

function AddSenderDialog({ close }: { close: () => void }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const add = () => {
    const msg = addSender(v)
    if (msg) { setErr(msg); return }
    logAudit(me().id, `Added ${v.trim().toLowerCase()} as an email sender`)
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

function Held({ kind }: { kind: 'email' }) {
  const messages = useStore(s => s.channelMessages)
  const channel = useStore(s => s.channels[kind])
  const rows = useMemo(() => heldMail(messages, kind, channel), [messages, kind, channel])
  const d = useDates()
  return (
    <SettingsSection className="s-section" title="Held mail" description="Mail Legan held back in the last 7 days instead of making an issue.">
      {rows.length === 0 ? <div className="ch-held-empty"><EmptyState variant="inline" title="No mail was held in the last 7 days." /></div> : (
        <SettingsCard flush>
          {rows.map(row => (
            <SettingsRow key={row.id} label={row.subjectMissing ? <span className="ch-muted">{row.subject}</span> : row.subject} description={<HeldNote row={row} when={d.when} />}>
              {row.senderStatus && <Val>{row.senderStatus}</Val>}
            </SettingsRow>
          ))}
        </SettingsCard>
      )}
    </SettingsSection>
  )
}

function DemoEmail() {
  const ch = useStore(s => s.channels.email)
  const add = useRef<HTMLButtonElement>(null)
  const connected = ch.status === 'connected'
  const status = connected
    ? <><span className="s-live" />Connected</>
    : <><span className="s-live off" />Not connected</>
  return (
    <Page {...brand('email')} docs="email" sub={status}>
      {!connected && (
        <SettingsSection className="s-section">
          <SettingsCard flush>
            <SettingsRow label="Connect Email" description="Forward requests to Legan’s address. Each one becomes an issue in Triage, with the subject as the title.">
              <Button kind="primary" onClick={() => { connectEmail(); logAudit(me().id, 'Connected Email'); toast('Email connected') }}>Connect</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
      {connected && <>
        <Requests kind="email" ch={ch}>
          <SettingsRow label="Forwarding address" description="Send or forward requests to this address.">
            <span className="ch-actions"><Val strong>{ch.address}</Val>
              <IconButton icon="copy" size="sm" label="Copy address" onClick={() => copyWithToast(ch.address!, 'Address copied')} /></span>
          </SettingsRow>
        </Requests>
        <SettingsSection className="s-section" title="Allowed senders" description="Add only your own addresses. Work from these runs on your AI plan. A new address works after you send one email from it."
          actions={<Button ref={add} size="sm" icon="plus" onClick={openAddSender}>Add</Button>}>
          {ch.allowedSenders.length + (ch.pendingSenders?.length ?? 0) > 0 && (
            <SettingsCard flush>
              {[...ch.allowedSenders, ...(ch.pendingSenders ?? [])].map(a => (
                <SettingsRow key={a} label={breakable(a)} description={ch.allowedSenders.includes(a) ? undefined : <ConfirmSentence {...confirmParts(ch.address)} />}>
                  <RowMenu label={`Actions for ${a}`} items={[
                    { id: 'remove', label: 'Remove sender', icon: 'trash', danger: true, onSelect: () => void askRemoveSender(a, () => { removeSender(a); toast('Sender removed') }, () => add.current) },
                  ]} />
                </SettingsRow>
              ))}
            </SettingsCard>
          )}
        </SettingsSection>
        <Held kind="email" />
        <Rules kind="email" />
        <SettingsSection className="s-section" title="Connection">
          <SettingsCard flush>
            <SettingsRow label="Disconnect Email" description="Mail from your senders stops reaching this workspace. Issues already in Triage stay.">
              <Button onClick={() => confirmDialog({
                title: 'Disconnect Email?', tone: 'danger', confirm: 'Disconnect',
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
    ? <><span className="s-live" />Connected</>
    : ch.status === 'connecting' ? <><span className="s-live off" />Waiting for code</>
    : <><span className="s-live off" />Not connected</>
  return (
    <Page {...brand('telegram')} docs="telegram" sub={status}>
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
                title: 'Unlink Telegram?', tone: 'danger', confirm: 'Unlink',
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

const channelCard = (kind: Kind, ch: Channels[Kind], teams: AppState['teams']) => ({
  kind, ...CHANNELS[kind], connected: ch.status === 'connected',
  description: ch.status === 'connected'
    ? `Requests go to ${triageTeam(ch, teams)?.name || 'no team'} Triage`
    : CHANNELS[kind].offer,
})

function useDemoChannelCards() {
  const channels = useStore(s => s.channels)
  const teams = useStore(s => s.teams)
  return kindsOf(channels).map(kind => channelCard(kind, channels[kind], teams))
}

const demo = available('localChannels')
export const Email = demo ? DemoEmail : RemoteEmail
export const Telegram = demo ? DemoTelegram : RemoteTelegram
export const useChannelCards = demo ? useDemoChannelCards : useRemoteChannelCards
export const ChannelsStatus = demo ? () => null : RemoteChannelsStatus

export const goChannel = (kind: Kind) => navigate(CHANNELS[kind].route)
