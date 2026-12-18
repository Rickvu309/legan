import { useEffect, useState, useSyncExternalStore } from 'react'
import { useStore } from '../../lib/store.js'
import { hrefTo } from '../../lib/router.js'
import { api } from '../../lib/remote/index.js'
import { available } from '../../lib/available.js'
import { triageTeam } from '../../lib/triage.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, IconButton, PrefixInput, Callout, Dialog, EmptyState, Spinner, Stack, openDialog, copyWithToast, toast } from '../../design-system'
import { Page, Val, MetaGap, RowMenu, confirmDialog } from './kit.jsx'
import { CHANNELS, EMAIL, useDates } from './channels.js'
import {
  TELEGRAM_RULE, channelCards, emailView, failureOf, feedingKinds, heldRows, linkedLabel, senderRows, telegramSteps, telegramView, withBot, withSender, withoutSender,
} from './remoteChannels.js'
import './channels.css'

const CRUMB = { to: '/settings/connections', icon: 'connection', label: 'Integrations' }
const WAIT_FOR_START = 4000

let cache = { state: null, failure: null, loading: false, learned: {} }
const listeners = new Set()
const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
const snapshot = () => cache

function set(changes) {
  cache = { ...cache, ...changes }
  for (const fn of listeners) fn()
}

const change = fn => set({ state: fn(cache.state) })

async function load() {
  if (!cache.state) set({ loading: true, failure: null })
  try {
    set({ state: await api().channels.state(), failure: null, loading: false })
  } catch (error) {
    set({ loading: false, failure: cache.state ? null : failureOf(error) })
  }
}

function useChannels({ waitForStart = false, off = false } = {}) {
  const current = useSyncExternalStore(subscribe, snapshot)
  useEffect(() => { if (!off) void load() }, [off])
  useEffect(() => {
    const again = () => { if (!off && document.visibilityState === 'visible') void load() }
    window.addEventListener('focus', again)
    const timer = waitForStart ? setInterval(again, WAIT_FOR_START) : null
    return () => { window.removeEventListener('focus', again); clearInterval(timer) }
  }, [waitForStart, off])
  return current
}

const brand = kind => ({ icon: <Icon name={CHANNELS[kind].icon} size={24} />, title: CHANNELS[kind].label })

function Loading() {
  return <Stack align="center" padding={4}><Spinner size="sm" label="Loading channels" /></Stack>
}

function LoadFailed({ failure }) {
  if (failure.kind === 'signed_out') return null
  return (
    <SettingsSection className="s-section">
      <Callout tone="error" title={failure.kind === 'unreachable' ? 'Legan can’t be reached' : 'Couldn’t load channels'}>
        <Stack gap={2} align="start">{failure.kind === 'unreachable' ? 'Check your connection and try again.' : failure.message}<Button size="sm" onClick={() => void load()}>Try again</Button></Stack>
      </Callout>
    </SettingsSection>
  )
}

function Unavailable({ label }) {
  return (
    <SettingsSection className="s-section">
      <SettingsCard flush>
        <SettingsRow label={`${label} is not available`} description={`This Legan server doesn’t have ${label} set up yet. Nothing is wrong with your account.`} />
      </SettingsCard>
    </SettingsSection>
  )
}

export function ChannelsStatus() {
  const current = useChannels()
  return current.state ? null : <Body current={current} />
}

function Body({ current, children }) {
  if (current.state) return children
  if (current.failure) return <LoadFailed failure={current.failure} />
  return <Loading />
}

const status = (on, text) => <><span className={on ? 's-live' : 's-live off'} />{text}</>

function OpenTriage() {
  const team = useStore(s => s.teams.find(t => !t.archived && t.joined !== false))
  return (
    <SettingsRow label="Open Triage" description={team ? `New requests land in ${team.name}’s Triage.` : 'Join a team to receive requests.'}
      href={team ? hrefTo(`/team/${team.id}/triage`) : undefined} disabled={!team}>
      <Icon name="sChev" />
    </SettingsRow>
  )
}

async function addSender(address) {
  return learnSender(await api().channels.addSender(address))
}

function learnSender(sender) {
  const learned = sender.verifyAddress ? { ...cache.learned, [sender.address]: { verifyAddress: sender.verifyAddress, verifyExpiresAt: sender.verifyExpiresAt } } : cache.learned
  set({ learned })
  change(state => withSender(state, sender))
  return sender
}

function senderAdded(sender) {
  toast(sender.status === 'allowed' ? `${sender.address} is allowed` : `Send one email from ${sender.address} to confirm it`)
}

function AddSenderDialog({ close }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (busy || !EMAIL.test(v.trim())) return
    setBusy(true)
    try {
      senderAdded(await addSender(v.trim()))
      close()
    } catch (error) {
      const failure = failureOf(error)
      setBusy(false)
      if (failure.kind !== 'signed_out') setErr(failure.message)
    }
  }
  return (
    <Dialog onClose={close} width={460} title="Add a sender" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={add} loading={busy} disabled={!EMAIL.test(v.trim())}>Add sender</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Email address</div>
        <PrefixInput autoFocus value={v} placeholder="name@company.vn" aria-label="Sender email" error={err || undefined} spellCheck={false}
          onChange={x => { setV(x); if (err) setErr('') }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void add() } }} />
      </div>
    </Dialog>
  )
}

function refused(error) {
  const failure = failureOf(error)
  if (failure.kind !== 'signed_out') toast(failure.message)
}

async function removeSender(address) {
  try {
    await api().channels.removeSender(address)
  } catch (error) {
    if (error.status !== 404) return refused(error)
  }
  change(state => withoutSender(state, address))
  toast(`${address} removed`)
}

async function renewSender(address) {
  try {
    senderAdded(await addSender(address))
  } catch (error) {
    refused(error)
  }
}

function Sender({ row }) {
  const d = useDates()
  const menu = <RowMenu label={`Actions for ${row.address}`} items={[
    { id: 'remove', label: 'Remove sender', icon: 'trash', danger: true, onSelect: () => void removeSender(row.address) },
  ]} />
  if (row.status === 'allowed') return <SettingsRow label={row.address}><span className="ch-actions"><Val>Allowed</Val>{menu}</span></SettingsRow>
  if (row.verifyAddress) return (
    <SettingsRow label={row.address}
      description={<>Waiting for the email from this address. Send one email from it to <strong>{row.verifyAddress}</strong>{row.expiresAt && <> before {d.when(row.expiresAt)}</>}.</>}>
      <span className="ch-actions">
        <IconButton icon="copy" size="sm" label={`Copy ${row.verifyAddress}`} onClick={() => copyWithToast(row.verifyAddress, 'Address copied')} />
        {menu}
      </span>
    </SettingsRow>
  )
  return (
    <SettingsRow label={row.address}
      description={row.status === 'expired' ? 'The day to confirm this address ran out. Get a new address to send the email to.' : 'Waiting for the email from this address. Get a new address to send it to.'}>
      <span className="ch-actions"><Button size="sm" onClick={() => void renewSender(row.address)}>Get new address</Button>{menu}</span>
    </SettingsRow>
  )
}

export function RemoteEmail() {
  const current = useChannels()
  const view = emailView(current.state)
  const sub = !current.state ? null : view.available ? status(true, <>Ready<MetaGap />{view.address}</>) : status(false, 'Not available')
  return (
    <Page crumbs={{ ...CRUMB, current: 'Email' }} {...brand('email')} sub={sub}>
      <Body current={current}>
        {!view.available ? <Unavailable label="Email" /> : <>
          <SettingsSection className="s-section" title="Requests">
            <SettingsCard flush>
              <SettingsRow label="Address" description="Send or forward requests here from an allowed sender. Each one becomes an issue in Triage.">
                <span className="ch-actions"><Val strong>{view.address}</Val>
                  <IconButton icon="copy" size="sm" label="Copy address" onClick={() => copyWithToast(view.address, 'Address copied')} /></span>
              </SettingsRow>
              <OpenTriage />
            </SettingsCard>
          </SettingsSection>
          <SettingsSection className="s-section" title="Allowed senders" description="Only mail from these addresses becomes work. A new address works after you send one email from it."
            actions={<Button size="sm" icon="plus" onClick={() => openDialog(close => <AddSenderDialog close={close} />)}>Add</Button>}>
            {view.senders.length > 0 && (
              <SettingsCard flush>
                {senderRows(view.senders, current.learned).map(row => <Sender key={row.address} row={row} />)}
              </SettingsCard>
            )}
          </SettingsSection>
          <HeldMail senders={view.senders} />
        </>}
      </Body>
    </Page>
  )
}

function HeldMail({ senders }) {
  const d = useDates()
  const [held, setHeld] = useState(null)
  const [busy, setBusy] = useState(null)
  useEffect(() => {
    let live = true
    api().channels.held().then(list => { if (live) setHeld(list) }, () => { if (live) setHeld(false) })
    return () => { live = false }
  }, [])
  if (held === null) return null
  const allow = async row => {
    setBusy(row.id)
    try {
      senderAdded(learnSender(await api().channels.allowHeld(row.id)))
    } catch (error) {
      toast(failureOf(error).message)
    }
    setBusy(null)
  }
  const rows = held ? heldRows(held, senders) : []
  return (
    <SettingsSection className="s-section" title="Held mail" description="Mail Legan held back in the last 30 days instead of making an issue.">
      {held === false ? <div className="ch-held-empty"><EmptyState variant="inline" title="Held mail could not be loaded. Open this page again to retry." /></div>
        : rows.length === 0 ? <div className="ch-held-empty"><EmptyState variant="inline" title="No mail was held in the last 30 days." /></div>
        : (
          <SettingsCard flush>
            {rows.map(row => (
              <SettingsRow key={row.id} label={row.subjectMissing ? <span className="ch-muted">{row.subject}</span> : row.subject} description={<>{row.sender}<MetaGap />{d.when(row.at)}<MetaGap />{row.reason}</>}>
                {row.canAllow && <Button size="sm" loading={busy === row.id} disabled={busy !== null} onClick={() => void allow(row)}>Allow this sender</Button>}
                {row.senderStatus && <Val>{row.senderStatus}</Val>}
              </SettingsRow>
            ))}
          </SettingsCard>
        )}
    </SettingsSection>
  )
}

function TokenField() {
  const [token, setToken] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const connect = async () => {
    if (busy || !token.trim()) return
    setBusy(true)
    try {
      const bot = await api().channels.connectTelegram(token.trim())
      setToken('')
      change(state => withBot(state, bot))
      toast(`@${bot.username} connected`)
    } catch (error) {
      const failure = failureOf(error)
      if (failure.kind !== 'signed_out') setErr(failure.message)
    }
    setBusy(false)
  }
  return (
    <div className="s-fieldbox ch-add">
      <PrefixInput value={token} placeholder="123456789:AAH…" aria-label="Bot token" error={err || undefined} spellCheck={false} autoComplete="off"
        onChange={x => { setToken(x); if (err) setErr('') }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void connect() } }} />
      <Button kind="primary" onClick={connect} loading={busy} disabled={!token.trim()}>Connect</Button>
    </div>
  )
}

function disconnectBot(bot) {
  confirmDialog({
    title: `Disconnect @${bot.username}?`, danger: true, confirm: 'Disconnect',
    body: 'Messages to this bot no longer reach Legan. Issues already in Triage stay where they are. You can connect it again with its token.',
    onConfirm: async () => {
      try {
        await api().channels.disconnectTelegram()
      } catch (error) {
        if (error.status !== 404) return refused(error)
      }
      change(state => withBot(state, null))
      toast('Telegram disconnected')
    },
  })
}

function Steps({ view }) {
  const [make, connect, start] = telegramSteps(view.bot)
  return (
    <SettingsSection className="s-section" title="Connect your bot">
      <SettingsCard flush>
        <SettingsRow label={make.label} description={make.description}>
          {make.done ? <Val>Done</Val> : <Button href={make.href} target="_blank" rel="noreferrer">Open BotFather</Button>}
        </SettingsRow>
        <SettingsRow label={connect.label} description={connect.description}>
          {connect.done ? <Val>Done</Val> : <TokenField />}
        </SettingsRow>
        <SettingsRow label={start.label} description={start.description}>
          <Button kind={view.bot ? 'primary' : 'secondary'} href={view.startUrl ?? undefined} disabled={!view.startUrl} target="_blank" rel="noreferrer">Start in Telegram</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

export function RemoteTelegram() {
  const peek = useSyncExternalStore(subscribe, snapshot)
  const current = useChannels({ waitForStart: telegramView(peek.state).step === 'start' })
  const view = telegramView(current.state)
  const d = useDates()
  const sub = !current.state ? null
    : !view.available ? status(false, 'Not available')
    : view.step === 'linked' ? status(true, linkedLabel(view.linked))
    : view.step === 'start' ? status(false, `Waiting for Start in @${view.bot.username}`)
    : status(false, 'Not connected')
  return (
    <Page crumbs={{ ...CRUMB, current: 'Telegram' }} {...brand('telegram')} sub={sub}>
      <Body current={current}>
        {!view.available ? <Unavailable label="Telegram" /> : view.step === 'linked' ? <>
          <SettingsSection className="s-section" title="Requests">
            <SettingsCard flush>
              <SettingsRow label="Bot" description="Send work to this bot in Telegram. Only you can use it."><Val strong>@{view.bot.username}</Val></SettingsRow>
              <SettingsRow label="Messages" description={TELEGRAM_RULE} />
              <OpenTriage />
            </SettingsCard>
          </SettingsSection>
          <SettingsSection className="s-section" title="Connection">
            <SettingsCard flush>
              <SettingsRow label={linkedLabel(view.linked)} description={view.linked.linkedAt ? `Since ${d.when(view.linked.linkedAt)}` : undefined}>
                <Button onClick={() => disconnectBot(view.bot)}>Disconnect</Button>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
        </> : <>
          <Steps view={view} />
          {view.bot && (
            <SettingsSection className="s-section" title="Connection">
              <SettingsCard flush>
                <SettingsRow label={`Disconnect @${view.bot.username}`} description="Use another bot, or stop taking work from Telegram.">
                  <Button onClick={() => disconnectBot(view.bot)}>Disconnect</Button>
                </SettingsRow>
              </SettingsCard>
            </SettingsSection>
          )}
        </>}
      </Body>
    </Page>
  )
}

export function useRemoteChannelCards() {
  const current = useChannels()
  if (!current.state) return []
  const cards = channelCards(current.state)
  return Object.keys(CHANNELS).map(kind => ({ kind, ...CHANNELS[kind], ...cards[kind] }))
}

export const FeedingChannels = ({ teamId, children }) => children(useFeedingChannels(teamId))

export function useFeedingChannels(teamId) {
  const demo = available('localChannels')
  const current = useChannels({ off: demo })
  const teams = useStore(s => s.teams)
  const channels = useStore(s => s.channels)
  if (demo) return Object.keys(channels).filter(kind => channels[kind]?.status === 'connected' && triageTeam(channels[kind], teams)?.id === teamId)
  return current.state ? feedingKinds(current.state, teams, teamId) : null
}
