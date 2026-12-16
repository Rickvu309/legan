// Email and Telegram channels: how requests reach the workspace from outside the app, their rules and the messages that arrived.
// A request that passes the rules becomes an issue in the team's Triage (see issues-list/triage.js).
// state.channels holds each channel's settings, state.channelMessages the messages, newest first.
// Pages read these so the UI explains routing with the same words it applies.
import { useMemo } from 'react'
import { getState, update } from '../../lib/store.js'
import { useTime } from '../../lib/presentation.js'
import { navigate } from '../../lib/router.js'
import { toast } from '../../design-system'
import { receiveMessage } from '../issues-list/triageActions.js'

// Times show in the browser's time zone, like tasks do, so a message and the task it started agree.
// The full date names the zone. Clock times follow the 12 or 24-hour preference through useDates.
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

export const day = iso => iso ? dateFmt.format(new Date(iso)) : ''
export const clock = iso => iso ? timeFmt.format(new Date(iso)) : ''
export const fullDate = iso => iso ? fullFmt.format(new Date(iso)) : ''
const nowIso = () => new Date().toISOString()

export function useDates() {
  const time = useTime()
  return useMemo(() => ({
    day,
    clock: iso => time(clock(iso)),
    when: iso => iso ? `${day(iso)}, ${time(clock(iso))}` : '',
    full: iso => time(fullDate(iso)),
  }), [time])
}

export const DEMO_CODE = '482915'

export const CHANNELS = {
  email: { label: 'Email', icon: 'mail', route: '/settings/connections/email' },
  telegram: { label: 'Telegram', icon: 'telegram', route: '/settings/connections/telegram' },
}

export const STATUS = {
  connected: { label: 'Connected', tone: 'accent' },
  connecting: { label: 'Waiting for code', tone: 'pending' },
  error: { label: 'Needs attention', tone: 'error' },
  not_connected: { label: 'Not connected', tone: 'neutral' },
}

// Why a message went where it did. One line each (routing and match come from routeMessage in issues-list/triage.js).
export const MATCH = {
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

// The rules, in the order Legan applies them. The first rule that matches wins.
export const RULES = {
  email: [
    { id: 'auto_reply', icon: 'close', title: 'Out of office and other automatic mail', text: 'Ignored. Legan never answers it.' },
    { id: 'unknown_sender', icon: 'clock', title: 'Sender not on your allowed list', text: 'Held here until you send it to Triage or ignore it.' },
    { id: 'new_thread', icon: 'plus', title: 'Anything else from an allowed sender', text: 'Becomes an issue in Triage. The subject is the title.' },
  ],
  telegram: [
    { id: 'plain', icon: 'plus', title: 'A message from your linked account', text: 'Becomes an issue in Triage. The first line is the title.' },
    { id: 'unknown_sender', icon: 'clock', title: 'Another Telegram account', text: 'Not accepted. They need to link their own account.' },
  ],
}

export const myself = (s = getState()) => s.people.find(p => p.id === s.session.me) || s.people[0]

/* ---------- Changes ---------- */

export function setChannel(kind, changes) {
  update(s => ({ channels: { ...s.channels, [kind]: { ...s.channels[kind], ...changes } } }))
}

function setMessage(id, fn) {
  update(s => ({ channelMessages: s.channelMessages.map(m => m.id === id ? { ...m, ...fn(m, s) } : m) }))
}

export function connectEmail() {
  const me = myself()
  const local = (me.email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/^\.+|\.+$/g, '') || 'you'
  setChannel('email', {
    status: 'connected', address: local + '@in.legan.app', error: null, connectedAt: nowIso(),
    allowedSenders: getState().channels.email.allowedSenders.length || !me.email ? getState().channels.email.allowedSenders : [me.email.toLowerCase()],
  })
}

export function disconnect(kind) {
  if (kind === 'email') setChannel('email', { status: 'not_connected', address: null, error: null, connectedAt: null })
  else setChannel('telegram', { status: 'not_connected', username: null, displayName: null, linkedAt: null, code: null, error: null })
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function addSender(address) {
  const clean = address.trim().toLowerCase()
  const list = getState().channels.email.allowedSenders
  if (!EMAIL.test(clean)) return 'Enter an email address, like name@company.vn.'
  if (list.includes(clean)) return 'This address is already allowed.'
  setChannel('email', { allowedSenders: [...list, clean] })
  return null
}

export function removeSender(address) {
  setChannel('email', { allowedSenders: getState().channels.email.allowedSenders.filter(a => a !== address) })
}

// This demo has no mail server and no Telegram bot, so a test adds a sample request as if the person had sent it.
// It goes through the same rules as a real message: from an allowed sender it lands in the team's Triage.
const TEST_REQUEST = {
  email: {
    subject: 'Soạn thư chào mừng khách hàng mới',
    text: name => `Legan ơi,\n\nSoạn giúp mình một thư ngắn chào mừng khách hàng mới của công ty, khoảng 5 câu, giọng trang trọng. Lưu thành thu-chao-mung.md.\n\nCảm ơn,\n${name}`,
  },
  telegram: {
    text: () => '/new Viết 3 gạch đầu dòng về lợi ích của việc giao việc cho Legan\nLưu thành loi-ich.md',
  },
}

export function testMessage(kind, s = getState()) {
  const me = myself(s)
  const signature = me.first || me.name || ''
  const from = kind === 'email' ? (s.channels.email.allowedSenders[0] || me.email || 'you@example.com') : '@' + (s.channels.telegram.username || 'you')
  return {
    id: 'msg-' + Date.now().toString(36), channel: kind, from, fromName: kind === 'email' ? me.name : (s.channels.telegram.displayName || me.name),
    ...(kind === 'email' && { subject: TEST_REQUEST.email.subject }),
    text: TEST_REQUEST[kind].text(signature), attachments: [], receivedAt: nowIso(), demo: true,
  }
}

// Returns the issue the message became, or null when the rules held or ignored it.
export function sendTestMessage(kind) {
  const { issue, message } = receiveMessage(testMessage(kind))
  if (issue) toast(`${issue.id} is in Triage`, { action: 'Open', onAction: () => navigate('/issue/' + issue.id) })
  else toast(MATCH[message.match] || 'Message not sent to Triage')
  return issue
}

// A held message (unknown sender) goes to Triage when you say so.
export function sendToTriage(id) {
  const message = getState().channelMessages.find(m => m.id === id)
  if (!message) return null
  const { issue } = receiveMessage(message, { force: true })
  if (issue) toast(`${issue.id} is in Triage`, { action: 'Open', onAction: () => navigate('/issue/' + issue.id) })
  return issue
}

export function startTelegramLink() {
  setChannel('telegram', { status: 'connecting', code: DEMO_CODE, error: null })
}

export function cancelTelegramLink() {
  setChannel('telegram', { status: 'not_connected', code: null })
}

export function verifyTelegramCode(input) {
  const digits = input.replace(/\D/g, '')
  if (digits.length !== 6) return 'Enter the 6-digit code.'
  if (digits !== getState().channels.telegram.code) return 'That code does not match. Check the code and try again.'
  const me = myself()
  setChannel('telegram', {
    status: 'connected', code: null, error: null, linkedAt: nowIso(),
    username: (me.email || 'you@example.com').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, ''),
    displayName: me.name,
  })
  return null
}

export function clearError(kind) {
  setChannel(kind, { status: 'connected', error: null })
}

export function ignoreMessage(id) {
  setMessage(id, () => ({ routing: 'ignored', match: 'manual_ignore', issue: null }))
}
