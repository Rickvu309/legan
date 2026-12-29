import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Channels } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { useStore } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import { available } from '../../lib/available.ts'
import { triageTeam } from '../../lib/triage.ts'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, IconButton, PrefixInput, Callout, Dialog, EmptyState, Spinner, Stack, openDialog, copyWithToast, toast, breakable } from '../../design-system/index.ts'
import { Page, Val, MetaGap, RowMenu, confirmDialog } from './kit.tsx'
import { CHANNELS, EMAIL } from './channels.ts'
import { useDates } from './dates.ts'
import {
  channelCards, confirmParts, emailView, failureOf, feedingKinds, heldRows, linkedLabel, senderRows, TELEGRAM_STEPS, telegramRule, telegramSteps, telegramView, withBot, withSender, withoutSender,
} from './remoteChannels.ts'
import type { ChannelsState, HeldMail as HeldItem, RemoteBot, RemoteSender } from './remoteChannels.ts'
import './channels.css'

const WAIT_FOR_START = 4000

type Kind = keyof Channels
type Failure = NonNullable<ReturnType<typeof failureOf>>
type Learned = NonNullable<Parameters<typeof senderRows>[1]>
type Cache = { state: ChannelsState | null; failure: Failure | null; loading: boolean; learned: Learned }
type SenderRow = ReturnType<typeof senderRows>[number]
type HeldRow = ReturnType<typeof heldRows>[number]
type StepsView = Extract<ReturnType<typeof telegramView>, { step: 'token' | 'start' }>

const asState = (fields: unknown): ChannelsState => fields as ChannelsState
const asSender = (fields: unknown): RemoteSender => fields as RemoteSender
const asBot = (fields: unknown): RemoteBot => fields as RemoteBot
const asHeld = (list: unknown): HeldItem[] => list as HeldItem[]
const statusOf = (error: unknown): number | undefined => (error as { status?: number }).status
const channelKinds = (): Kind[] => Object.keys(CHANNELS) as Kind[]

let cache: Cache = { state: null, failure: null, loading: false, learned: {} }
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) }
const snapshot = () => cache

function set(changes: Partial<Cache>) {
  cache = { ...cache, ...changes }
  for (const fn of listeners) fn()
}

const change = (fn: (state: ChannelsState | null) => ChannelsState | null) => set({ state: fn(cache.state) })

async function load() {
  if (!cache.state) set({ loading: true, failure: null })
  try {
    set({ state: asState(await api().channels.state()), failure: null, loading: false })
  } catch (error) {
    set({ loading: false, failure: cache.state ? null : failureOf(error) })
  }
}

function useChannels({ waitForStart = false, off = false }: { waitForStart?: boolean; off?: boolean } = {}) {
  const current = useSyncExternalStore(subscribe, snapshot)
  useEffect(() => { if (!off) void load() }, [off])
  useEffect(() => {
    const again = () => { if (!off && document.visibilityState === 'visible') void load() }
    window.addEventListener('focus', again)
    const timer = waitForStart ? setInterval(again, WAIT_FOR_START) : undefined
    return () => { window.removeEventListener('focus', again); clearInterval(timer) }
  }, [waitForStart, off])
  return current
}

const brand = (kind: Kind) => ({ icon: <Icon name={CHANNELS[kind].icon} size={24} />, title: CHANNELS[kind].label })

function Loading() {
  return <Stack align="center" padding={4}><Spinner size="sm" label="Loading channels" /></Stack>
}

function LoadFailed({ failure }: { failure: Failure }) {
  if (failure.kind === 'signed_out') return null
  return (
    <SettingsSection className="s-section">
      <Callout tone="error" title={failure.kind === 'unreachable' ? 'Legan can’t be reached' : 'Couldn’t load channels'}>
        <Stack gap={2} align="start">{failure.kind === 'unreachable' ? 'Check your connection and try again.' : failure.message}<Button size="sm" onClick={() => void load()}>Try again</Button></Stack>
      </Callout>
    </SettingsSection>
  )
}

function Unavailable({ label }: { label: string }) {
  return (
    <SettingsSection className="s-section">
      <SettingsCard flush>
        <SettingsRow label={`${label} isn’t available yet`} description={`Legan can’t connect ${label} yet. Nothing is wrong with your account.`} />
      </SettingsCard>
    </SettingsSection>
  )
}

export function ChannelsStatus() {
  const current = useChannels()
  return current.state ? null : <Body current={current} />
}

function Body({ current, children }: { current: Cache; children?: ReactNode }) {
  if (current.state) return children
  if (current.failure) return <LoadFailed failure={current.failure} />
  return <Loading />
}

const landsIn = (team: AppState['teams'][number] | null) => team ? `${team.name}’s Triage` : 'Triage once you join a team'
const useTriageTeam = () => useStore(s => triageTeam(null, s.teams))

const status = (on: boolean, text: string) => <><span className={on ? 's-live' : 's-live off'} />{text}</>


async function addSender(address: string) {
  return learnSender(asSender(await api().channels.addSender(address)))
}

function learnSender(sender: RemoteSender) {
  const learned = sender.verifyAddress ? { ...cache.learned, [sender.address]: { verifyAddress: sender.verifyAddress, verifyExpiresAt: sender.verifyExpiresAt } } : cache.learned
  set({ learned })
  change(state => withSender(state, sender))
  return sender
}

function senderAdded(sender: RemoteSender) {
  toast(sender.status === 'allowed' ? `${sender.address} is allowed` : `Send one email from ${sender.address} to confirm it`)
}

function AddSenderDialog({ close }: { close: () => void }) {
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
      const failure = failureOf(error)!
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

function refused(error: unknown) {
  const failure = failureOf(error)!
  if (failure.kind !== 'signed_out') toast(failure.message)
}

async function removeSender(address: string) {
  try {
    await api().channels.removeSender(address)
  } catch (error) {
    if (statusOf(error) !== 404) return refused(error)
  }
  change(state => withoutSender(state, address))
  toast('Sender removed')
}

export async function askRemoveSender(address: string, remove: () => void | Promise<void>, focusAfter: () => HTMLElement | null) {
  const removed = await confirmDialog({
    title: `Remove ${address}?`, tone: 'danger', confirm: 'Remove sender',
    body: 'Mail from this address no longer becomes work. Issues already in Triage stay where they are. You can add it again.',
    onConfirm: remove,
  })
  if (removed) requestAnimationFrame(() => { if (document.activeElement === document.body) focusAfter()?.focus({ preventScroll: true }) })
}

async function renewSender(address: string) {
  try {
    senderAdded(await addSender(address))
  } catch (error) {
    refused(error)
  }
}

export const ConfirmSentence = ({ head, address, tail }: ReturnType<typeof confirmParts>) => <>{head}<strong>{address}</strong>{tail}</>

function Sender({ row, focusAfter }: { row: SenderRow; focusAfter: () => HTMLElement | null }) {
  const d = useDates()
  const menu = <RowMenu label={`Actions for ${row.address}`} items={[
    { id: 'remove', label: 'Remove sender', icon: 'trash', danger: true, onSelect: () => void askRemoveSender(row.address, () => removeSender(row.address), focusAfter) },
  ]} />
  if (row.status === 'allowed') return <SettingsRow label={breakable(row.address)}><span className="ch-actions"><Val>Allowed</Val>{menu}</span></SettingsRow>
  if (row.verifyAddress) return (
    <SettingsRow label={breakable(row.address)}
      description={<ConfirmSentence {...confirmParts(row.verifyAddress, row.expiresAt ? d.when(row.expiresAt) : null)} />}>
      <span className="ch-actions">
        <IconButton icon="copy" size="sm" label={`Copy ${row.verifyAddress}`} onClick={() => copyWithToast(row.verifyAddress!, 'Address copied')} />
        {menu}
      </span>
    </SettingsRow>
  )
  return (
    <SettingsRow label={breakable(row.address)}
      description={row.status === 'expired' ? 'The day to confirm this address ran out. Get a new address to send the email to.' : 'Waiting for the email from this address. Get a new address to send it to.'}>
      <span className="ch-actions"><Button size="sm" onClick={() => void renewSender(row.address)}>Get new address</Button>{menu}</span>
    </SettingsRow>
  )
}

export function RemoteEmail() {
  const current = useChannels()
  const team = useTriageTeam()
  const add = useRef<HTMLButtonElement>(null)
  const view = emailView(current.state)
  const sub = !current.state ? null : view.available ? status(true, 'Ready') : status(false, 'Not available')
  return (
    <Page {...brand('email')} docs="email" sub={sub}>
      <Body current={current}>
        {!view.available ? <Unavailable label="Email" /> : <>
          <SettingsSection className="s-section" title="Requests">
            <SettingsCard flush>
              <SettingsRow label="Address" description={`Send or forward requests here from an allowed sender. Each one becomes an issue in ${landsIn(team)}.`}>
                <span className="ch-actions"><Val strong>{view.address}</Val>
                  <IconButton icon="copy" size="sm" label="Copy address" onClick={() => copyWithToast(view.address, 'Address copied')} /></span>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
          <SettingsSection className="s-section" title="Allowed senders" description="Add only your own addresses. Work from these runs on your AI plan. A new address works after you send one email from it."
            actions={<Button ref={add} size="sm" icon="plus" onClick={() => openDialog(close => <AddSenderDialog close={close} />)}>Add</Button>}>
            {view.senders.length > 0 && (
              <SettingsCard flush>
                {senderRows(view.senders, current.learned).map(row => <Sender key={row.address} row={row} focusAfter={() => add.current} />)}
              </SettingsCard>
            )}
          </SettingsSection>
          <HeldMail senders={view.senders} />
        </>}
      </Body>
    </Page>
  )
}

export function HeldNote({ row, when }: { row: HeldRow; when: ReturnType<typeof useDates>['when'] }) {
  return <><span className="ch-held-part">{breakable(row.sender)}</span><MetaGap /><span className="ch-held-part">{when(row.at)}</span><MetaGap /><span className="ch-held-part">{row.reason}</span></>
}

const HELD_NEXT = 'send the request again. Mail that was held doesn’t start by itself.'

function HeldNext({ status }: { status: string }) {
  return <span className="ch-held-next">{status === 'Allowed' ? `If you still need this, ${HELD_NEXT}` : `Confirm the address, then ${HELD_NEXT}`}</span>
}

function HeldMail({ senders }: { senders: RemoteSender[] }) {
  const d = useDates()
  const [held, setHeld] = useState<HeldItem[] | false | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api().channels.held().then(list => { if (live) setHeld(asHeld(list)) }, () => { if (live) setHeld(false) })
    return () => { live = false }
  }, [])
  if (held === null) return null
  const allow = async (row: HeldRow) => {
    setBusy(row.id)
    try {
      senderAdded(learnSender(asSender(await api().channels.allowHeld(row.id))))
    } catch (error) {
      toast(failureOf(error)!.message)
    }
    setBusy(null)
  }
  const rows = held ? heldRows(held, senders) : []
  return (
    <SettingsSection className="s-section" title="Held mail" description="Mail Legan held back in the last 7 days instead of making an issue.">
      {held === false ? <div className="ch-held-empty"><EmptyState variant="inline" title="Held mail could not be loaded. Open this page again to retry." /></div>
        : rows.length === 0 ? <div className="ch-held-empty"><EmptyState variant="inline" title="No mail was held in the last 7 days." /></div>
        : (
          <SettingsCard flush>
            {rows.map(row => (
              <SettingsRow key={row.id} label={row.subjectMissing ? <span className="ch-muted">{row.subject}</span> : row.subject} description={<><HeldNote row={row} when={d.when} />{row.senderStatus && <HeldNext status={row.senderStatus} />}</>}>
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
      const bot = asBot(await api().channels.connectTelegram(token.trim()))
      setToken('')
      change(state => withBot(state, bot))
      toast(`@${bot.username} connected`)
    } catch (error) {
      const failure = failureOf(error)!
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

function disconnectBot(bot: RemoteBot) {
  confirmDialog({
    title: `Disconnect @${bot.username}?`, tone: 'danger', confirm: 'Disconnect',
    body: 'Messages to this bot no longer reach Legan. Issues already in Triage stay where they are. You can connect it again with its token.',
    onConfirm: async () => {
      try {
        await api().channels.disconnectTelegram()
      } catch (error) {
        if (statusOf(error) !== 404) return refused(error)
      }
      change(state => withBot(state, null))
      toast('Telegram disconnected')
    },
  })
}

function usePointsElsewhere(bot: RemoteBot | null): boolean {
  const connection = bot && `${bot.username} ${bot.connectedAt}`
  const [elsewhere, setElsewhere] = useState<string | null>(null)
  useEffect(() => {
    if (!connection) return
    const leaving = new AbortController()
    api().channels.telegramPoints({ signal: leaving.signal }).then(points => { if (!leaving.signal.aborted) setElsewhere(points === 'elsewhere' ? connection : null) }, () => {})
    return () => leaving.abort()
  }, [connection])
  return connection !== null && elsewhere === connection
}

function ConnectAgain() {
  return (
    <SettingsSection className="s-section">
      <Callout tone="pending" icon="alert" role="alert" title="Messages to this bot don’t reach Legan">Connect it again to fix this. If another service uses this bot, that service stops getting its messages.</Callout>
      <SettingsCard flush>
        <SettingsRow label="Connect it again" description={TELEGRAM_STEPS[1]}><TokenField /></SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

const CopyLink = ({ href }: { href: string | null | undefined }) => (href ? <Button onClick={() => void copyWithToast(href, 'Link copied')}>Copy link</Button> : null)

function Steps({ view }: { view: StepsView }) {
  const [make, connect, start] = telegramSteps(view.bot)
  return (
    <SettingsSection className="s-section" title="Connect your bot">
      <SettingsCard flush>
        <SettingsRow label={make.label} description={make.description}>
          {make.done ? <Val>Done</Val> : <><Button href={make.href} target="_blank" rel="noreferrer">Open BotFather</Button><CopyLink href={make.href} /></>}
        </SettingsRow>
        <SettingsRow label={connect.label} description={connect.description}>
          {connect.done ? <Val>Done</Val> : <TokenField />}
        </SettingsRow>
        <SettingsRow label={start.label} description={start.description}>
          <Button kind={view.bot ? 'primary' : 'secondary'} href={view.startUrl ?? undefined} disabled={!view.startUrl} target="_blank" rel="noreferrer">Start in Telegram</Button>
          <CopyLink href={view.startUrl} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

export function RemoteTelegram() {
  const team = useTriageTeam()
  const conversation = useStore(s => s.conversation)
  const peek = useSyncExternalStore(subscribe, snapshot)
  const current = useChannels({ waitForStart: telegramView(peek.state).step === 'start' })
  const view = telegramView(current.state)
  const elsewhere = usePointsElsewhere(view.available ? view.bot : null)
  const d = useDates()
  const sub = !current.state ? null
    : !view.available ? status(false, 'Not available')
    : elsewhere ? status(false, 'Not receiving messages')
    : view.step === 'linked' ? status(true, 'Connected')
    : view.step === 'start' ? status(false, `Waiting for Start in @${view.bot.username}`)
    : status(false, 'Not connected')
  return (
    <Page {...brand('telegram')} docs="telegram" sub={sub}>
      <Body current={current}>
        {elsewhere && <ConnectAgain />}
        {!view.available ? <Unavailable label="Telegram" /> : view.step === 'linked' ? <>
          <SettingsSection className="s-section" title="Requests">
            <SettingsCard flush>
              <SettingsRow label="Bot" description={`Send work to this bot in Telegram. Only you can use it. Requests land in ${landsIn(team)}.`}><Val strong>@{view.bot.username}</Val></SettingsRow>
              <SettingsRow label="Messages" description={telegramRule(conversation)} />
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
  return channelKinds().map(kind => ({ kind, ...CHANNELS[kind], ...cards[kind] }))
}

export const FeedingChannels = ({ teamId, children }: { teamId: string; children: (kinds: string[] | null) => ReactNode }) => children(useFeedingChannels(teamId))

export function useFeedingChannels(teamId: string) {
  const demo = available('localChannels')
  const current = useChannels({ off: demo })
  const teams = useStore(s => s.teams)
  const channels = useStore(s => s.channels)
  if (demo) return Object.entries(channels).filter(([, channel]) => channel?.status === 'connected' && triageTeam(channel, teams)?.id === teamId).map(([kind]) => kind)
  return current.state ? feedingKinds(current.state, teams, teamId) : null
}
