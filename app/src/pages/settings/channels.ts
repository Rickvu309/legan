import { useMemo } from 'react'
import type { ChannelMessage, Channels, EmailChannel, Person } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { getState, update } from '../../lib/store.ts'
import { useTime } from '../../lib/presentation.ts'
import { navigate } from '../../lib/router.ts'
import { sourceOf } from '../../lib/triage.ts'
import { toast } from '../../design-system/index.ts'
import { receiveMessage } from '../issues-list/triageActions.ts'
import { HELD_REASON, heldRows } from './remoteChannels.ts'

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

type Iso = string | null | undefined

type Kind = keyof Channels

export const day = (iso: Iso) => iso ? dateFmt.format(new Date(iso)) : ''
export const clock = (iso: Iso) => iso ? timeFmt.format(new Date(iso)) : ''
export const fullDate = (iso: Iso) => iso ? fullFmt.format(new Date(iso)) : ''
const nowIso = () => new Date().toISOString()

export function useDates() {
  const time = useTime()
  return useMemo(() => ({
    day,
    clock: (iso: Iso) => time(clock(iso)),
    when: (iso: Iso) => iso ? `${day(iso)}, ${time(clock(iso))}` : '',
    full: (iso: Iso) => time(fullDate(iso)),
  }), [time])
}

export const DEMO_CODE = '482915'

const setup = <W extends object>(kind: Kind, words: W) => ({ ...sourceOf(kind), route: '/settings/connections/' + kind, ...words })

export const CHANNELS = {
  email: setup('email', {
    intake: 'Requests sent to the forwarding address', offer: 'Forward requests by email. They land in Triage.', demoMissing: 'mail server',
    off: { address: null, connectedAt: null },
  }),
  telegram: setup('telegram', {
    intake: 'Requests from the linked Telegram account', offer: 'Send requests from Telegram. They land in Triage.', demoMissing: 'Telegram bot',
    off: { username: null, displayName: null, linkedAt: null, code: null },
  }),
}

export const STATUS = {
  connected: { label: 'Connected', tone: 'accent' },
  connecting: { label: 'Waiting for code', tone: 'pending' },
  error: { label: 'Needs attention', tone: 'error' },
  not_connected: { label: 'Not connected', tone: 'neutral' },
}

export const MATCH: Record<string, string> = {
  new_thread: 'New email from an allowed sender',
  command: 'Sent with /new',
  plain: 'Message from your linked account',
  unknown_sender: 'Sender is not allowed',
  auto_reply: 'Automatic reply',
  not_connected: 'Channel not connected',
  no_team: 'No team to send it to',
  confirmed: 'Sent to Triage by you',
  manual_ignore: 'Ignored by you',
}

export const RULES = {
  email: [
    { id: 'auto_reply', icon: 'close', title: 'Out of office and other automatic mail', text: 'Ignored. Legan never answers it.' },
    { id: 'unknown_sender', icon: 'clock', title: HELD_REASON.unknown_sender, text: 'Doesn’t become work. If it answers one of your threads, it waits in Held mail, where you can allow the sender.' },
    { id: 'new_thread', icon: 'plus', title: 'Anything else from an allowed sender', text: 'Becomes an issue in Triage. The subject is the title.' },
  ],
  telegram: [
    { id: 'plain', icon: 'plus', title: 'A message from your linked account', text: 'Becomes an issue in Triage. The first line is the title.' },
    { id: 'unknown_sender', icon: 'clock', title: 'Another Telegram account', text: 'Not accepted. They need to link their own account.' },
  ],
}

export const myself = (s: AppState = getState()) => s.people.find(p => p.id === s.session.me) || s.people[0]!

export function setChannel<K extends Kind>(kind: K, changes: Partial<Channels[K]>) {
  update(s => ({ channels: { ...s.channels, [kind]: { ...s.channels[kind], ...changes } } }))
}

export function connectEmail() {
  const me = myself()
  setChannel('email', {
    status: 'connected', address: 'task@in.legan.app', error: null, connectedAt: nowIso(),
    allowedSenders: getState().channels.email.allowedSenders.length || !me.email ? getState().channels.email.allowedSenders : [me.email.toLowerCase()],
  })
}

export function disconnect(kind: Kind) {
  setChannel(kind, { status: 'not_connected', error: null, ...CHANNELS[kind].off })
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function addSender(address: string) {
  const clean = address.trim().toLowerCase()
  const list = getState().channels.email.allowedSenders
  if (!EMAIL.test(clean)) return 'Enter an email address, like name@company.vn.'
  if (list.includes(clean)) return 'This address is already allowed.'
  const pending = getState().channels.email.pendingSenders ?? []
  if (!pending.includes(clean)) setChannel('email', { pendingSenders: [...pending, clean] })
  return null
}

export function removeSender(address: string) {
  const email = getState().channels.email
  setChannel('email', { allowedSenders: email.allowedSenders.filter(a => a !== address), pendingSenders: (email.pendingSenders ?? []).filter(a => a !== address) })
}

export function heldMail(messages: ChannelMessage[], kind: Kind, channel: EmailChannel) {
  const held = messages
    .filter(m => m.channel === kind && m.routing === 'held' && Object.hasOwn(HELD_REASON, m.match))
    .map(m => ({ id: m.id, from: { address: m.from, name: m.fromName ?? null }, subject: m.subject ?? null, at: m.receivedAt, reason: m.match }))
  const senders = [
    ...channel.allowedSenders.map(address => ({ address, status: 'allowed' })),
    ...(channel.pendingSenders ?? []).map(address => ({ address, status: 'pending' })),
  ]
  return heldRows(held, senders)
}

type TestRequest = {
  sender: (s: AppState, me: Person) => { from: string; fromName: string }
  subject?: string
  text: (name: string) => string
}

const TEST_REQUEST: Record<Kind, TestRequest> = {
  email: {
    sender: (s, me) => ({ from: s.channels.email.allowedSenders[0] || me.email || 'you@example.com', fromName: me.name }),
    subject: 'Soạn thư chào mừng khách hàng mới',
    text: name => `Legan ơi,\n\nSoạn giúp mình một thư ngắn chào mừng khách hàng mới của công ty, khoảng 5 câu, giọng trang trọng. Lưu thành thu-chao-mung.md.\n\nCảm ơn,\n${name}`,
  },
  telegram: {
    sender: (s, me) => ({ from: '@' + (s.channels.telegram.username || 'you'), fromName: s.channels.telegram.displayName || me.name }),
    text: () => '/new Viết 3 gạch đầu dòng về lợi ích của việc giao việc cho Legan\nLưu thành loi-ich.md',
  },
}

export function testMessage(kind: Kind, s: AppState = getState()) {
  const me = myself(s)
  const signature = me.first || me.name || ''
  const request = TEST_REQUEST[kind]
  return {
    id: 'msg-' + Date.now().toString(36), channel: kind, ...request.sender(s, me),
    ...(request.subject && { subject: request.subject }),
    text: request.text(signature), attachments: [], receivedAt: nowIso(), demo: true,
  }
}

export function sendTestMessage(kind: Kind) {
  const { issue, message } = receiveMessage(testMessage(kind))
  if (issue) toast(`${issue.id} is in Triage`, { action: 'Open', onAction: () => navigate('/issue/' + issue.id) })
  else toast(MATCH[message.match] || 'Message not sent to Triage')
  return issue
}

export function startTelegramLink() {
  setChannel('telegram', { status: 'connecting', code: DEMO_CODE, error: null })
}

export function cancelTelegramLink() {
  setChannel('telegram', { status: 'not_connected', code: null })
}

export function verifyTelegramCode(input: string) {
  const digits = input.replace(/\D/g, '')
  if (digits.length !== 6) return 'Enter the 6-digit code.'
  if (digits !== getState().channels.telegram.code) return 'That code does not match. Check the code and try again.'
  const me = myself()
  setChannel('telegram', {
    status: 'connected', code: null, error: null, linkedAt: nowIso(),
    username: (me.email || 'you@example.com').split('@')[0]!.toLowerCase().replace(/[^a-z0-9_]/g, ''),
    displayName: me.name,
  })
  return null
}

export function clearError(kind: Kind) {
  setChannel(kind, { status: 'connected', error: null })
}
