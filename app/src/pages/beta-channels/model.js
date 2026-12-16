// Channel rules and changes. Pages read these so the UI explains routing with the same words it applies.
import { useMemo } from 'react'
import { getState, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'

const TIME_ZONE = 'Asia/Ho_Chi_Minh'
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export const day = iso => iso ? dateFmt.format(new Date(iso)) : ''
export const clock = iso => iso ? timeFmt.format(new Date(iso)) : ''
export const when = iso => iso ? `${day(iso)}, ${clock(iso)}` : 'Never'
export const fullDate = iso => iso ? fullFmt.format(new Date(iso)) : ''
const nowIso = () => new Date().toISOString()

export const BOT = 'LeganAppBot'
export const BOT_LINK = 'https://t.me/' + BOT
export const DEMO_CODE = '482915'

export const CHANNELS = {
  email: { label: 'Email', icon: 'mail' },
  telegram: { label: 'Telegram', icon: 'chPlane' },
}

export const STATUS = {
  connected: { label: 'Connected', tone: 'accent' },
  connecting: { label: 'Waiting for code', tone: 'pending' },
  error: { label: 'Needs attention', tone: 'error' },
  not_connected: { label: 'Not connected', tone: 'neutral' },
}

export const ROUTING = {
  new_task: { label: 'New task', icon: 'plus' },
  continued: { label: 'Continued', icon: 'link' },
  held: { label: 'Held', icon: 'clock' },
  ignored: { label: 'Ignored', icon: 'close' },
}

// Why a message was routed the way it was. One line each, shown in the log and on the message.
export const MATCH = {
  new_thread: 'New email from an allowed sender',
  command: 'Sent with /new',
  plain: 'New message, not a reply',
  thread: 'Reply in the task thread',
  task_id: 'Task ID in the subject',
  reply: 'Reply to a Legan message',
  unknown_sender: 'Sender is not allowed',
  auto_reply: 'Automatic reply',
  test: 'Test message',
  confirmed: 'Confirmed by you',
  moved: 'Moved by you',
  created: 'New task by you',
  manual_ignore: 'Ignored by you',
}

// The rules, in the order Legan applies them. The first rule that matches wins.
export const RULES = {
  email: [
    { id: 'thread', icon: 'link', title: 'Reply in a task thread', text: 'Continues that task.' },
    { id: 'task_id', icon: 'issue', title: 'Task ID in the subject, like [T-12]', text: 'Continues that task, even in a new thread.' },
    { id: 'auto_reply', icon: 'close', title: 'Out of office and other automatic mail', text: 'Ignored. Legan never answers it.' },
    { id: 'unknown_sender', icon: 'clock', title: 'Sender not on your allowed list', text: 'Held until you confirm it here.' },
    { id: 'new_thread', icon: 'plus', title: 'Anything else from an allowed sender', text: 'Starts a new task.' },
  ],
  telegram: [
    { id: 'reply', icon: 'link', title: 'Reply to a Legan message', text: 'Continues the task that message is about.' },
    { id: 'task_id', icon: 'issue', title: 'Task ID in the message, like T-12', text: 'Continues that task.' },
    { id: 'command', icon: 'plus', title: '/new or any other message', text: 'Starts a new task.' },
    { id: 'unknown_sender', icon: 'clock', title: 'Another Telegram account', text: 'Not accepted. The bot asks them to link their own account.' },
  ],
}

export const COMMANDS = [
  { command: '/new', args: 'request', text: 'Start a new task. A plain message does the same.' },
  { command: '/status', args: 'T-12', text: 'Show where a task is, or your open tasks without an ID.' },
  { command: '/stop', args: 'T-12', text: 'Stop the run on a task. The task and its files stay.' },
  { command: '/help', args: '', text: 'List these commands.' },
]

const VIETNAMESE = /[ăâđêôơưàáạảãầấậẩẫằắặẳẵèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i
export const isVietnamese = text => VIETNAMESE.test(text || '')

export const myself = (s = getState()) => s.people.find(p => p.id === s.session.me) || s.people[0]
export const legan = s => s.channels.email.address || 'you@in.legan.app'

/* ---------- Tasks ---------- */

// Every task a message can point at: the Tasks area's records first, then snapshots kept on messages.
export function useTasks() {
  const tasks = useStore(s => s.tasks)
  const messages = useStore(s => s.channelMessages)
  return useMemo(() => {
    const map = new Map()
    for (const t of Array.isArray(tasks) ? tasks : []) if (t?.id) map.set(t.id, { id: t.id, title: t.title, status: t.status, run: t.runs?.at?.(-1)?.state, live: true })
    for (const m of messages) if (m.task && !map.has(m.task.id)) map.set(m.task.id, { ...m.task, live: false })
    return [...map.values()].sort((a, b) => taskNumber(b.id) - taskNumber(a.id))
  }, [tasks, messages])
}

const taskNumber = id => Number(String(id).match(/(\d+)$/)?.[1] || 0)

function nextTaskId(s) {
  const ids = [...(Array.isArray(s.tasks) ? s.tasks.map(t => t.id) : []), ...s.channelMessages.map(m => m.task?.id).filter(Boolean)]
  return 'T-' + (Math.max(11, ...ids.map(taskNumber)) + 1)
}

export const taskHref = id => '#/beta/task/' + id

/* ---------- Changes ---------- */

export function setChannel(kind, changes) {
  update(s => ({ channels: { ...s.channels, [kind]: { ...s.channels[kind], ...changes } } }))
}

function setMessage(id, fn) {
  update(s => ({ channelMessages: s.channelMessages.map(m => m.id === id ? { ...m, ...fn(m, s) } : m) }))
}

function addMessage(message) {
  update(s => ({
    channelMessages: [message, ...s.channelMessages],
    channels: { ...s.channels, [message.channel]: { ...s.channels[message.channel], lastMessageAt: message.receivedAt } },
  }))
}

export function connectEmail() {
  const me = myself()
  const local = (me.email || 'you@example.com').split('@')[0].toLowerCase().replace(/[^a-z0-9.]/g, '')
  setChannel('email', {
    status: 'connected', address: local + '@in.legan.app', error: null, connectedAt: nowIso(),
    allowedSenders: getState().channels.email.allowedSenders.length ? getState().channels.email.allowedSenders : [me.email],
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

// Legan mails a test to the first allowed sender and logs the reply when it comes back.
export function receiveTestReply() {
  const s = getState()
  const me = myself(s)
  const from = s.channels.email.allowedSenders[0] || me.email
  addMessage({
    id: 'msg-' + Date.now().toString(36), channel: 'email', from, fromName: me.name,
    subject: 'Re: Legan test message', text: 'Test reply.', attachments: [],
    receivedAt: nowIso(), routing: 'ignored', match: 'test', task: null, replies: [],
  })
}

export function startTelegramLink() {
  setChannel('telegram', { status: 'connecting', code: DEMO_CODE, error: null })
}

export function cancelTelegramLink() {
  setChannel('telegram', { status: 'not_connected', code: null })
}

export function verifyTelegramCode(input) {
  const digits = input.replace(/\D/g, '')
  if (digits.length !== 6) return 'Enter the 6-digit code from the bot.'
  if (digits !== getState().channels.telegram.code) return 'That code does not match. Use the latest code the bot sent.'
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

function ackText(message, task, verb) {
  return isVietnamese(message.text + (message.subject || ''))
    ? (verb === 'created' ? `Đã tạo ${task.id}: ${task.title}. Mình sẽ báo khi xong.` : `Đã nhận và thêm vào ${task.id}.`)
    : (verb === 'created' ? `Created ${task.id}: ${task.title}. I will reply here when it is done.` : `Got it. Added to ${task.id}.`)
}

function replyIfOn(m, s, task, verb) {
  const ch = s.channels[m.channel]
  if (ch.status === 'not_connected' || !ch.replies?.ack) return m.replies
  return [...m.replies, { at: nowIso(), kind: 'ack', text: ackText(m, task, verb) }]
}

export function createTaskFrom(id, { title, allowSender }) {
  const s = getState()
  const message = s.channelMessages.find(m => m.id === id)
  const made = actions.createTask?.({ title, source: { channel: message.channel, messageId: id } })
  const task = { id: typeof made === 'string' ? made : nextTaskId(s), title }
  if (allowSender && message.channel === 'email' && !s.channels.email.allowedSenders.includes(message.from)) {
    setChannel('email', { allowedSenders: [...s.channels.email.allowedSenders, message.from] })
  }
  setMessage(id, (m, st) => ({ routing: 'new_task', match: m.routing === 'held' ? 'confirmed' : 'created', task, replies: replyIfOn(m, st, task, 'created') }))
  return task
}

export function attachTo(id, task) {
  setMessage(id, (m, s) => ({ routing: 'continued', match: m.routing === 'held' ? 'confirmed' : 'moved', task: { id: task.id, title: task.title }, replies: replyIfOn(m, s, task, 'continued') }))
}

export function ignoreMessage(id) {
  setMessage(id, () => ({ routing: 'ignored', match: 'manual_ignore', task: null }))
}

// The routing story of one message, step by step, for the message page.
export function routeSteps(m, s) {
  const allowed = m.channel === 'email' ? s.channels.email.allowedSenders.includes(m.from) : true
  const steps = [{ icon: CHANNELS[m.channel].icon, text: m.channel === 'email' ? `Received at ${legan(s)}` : `Received from ${m.from} in Telegram` }]
  if (m.match === 'test') return [...steps, { icon: 'checkCircle', text: 'Test message. No task created and no reply sent.' }]
  if (m.match === 'auto_reply') return [...steps, { icon: 'close', text: 'Automatic reply detected. Ignored without a reply.' }]
  steps.push(m.channel === 'email'
    ? (m.match === 'unknown_sender' || !allowed ? { icon: 'alertCircle', text: `${m.from} is not an allowed sender` } : { icon: 'shield', text: `${m.from} is an allowed sender` })
    : { icon: 'shield', text: `@${s.channels.telegram.username || m.from.replace('@', '')} is your linked account` })
  const id = m.task?.id
  const detail = {
    new_thread: { icon: 'plus', text: `Not a reply and no task ID. Created ${id}.` },
    command: { icon: 'plus', text: `Sent with /new. Created ${id}.` },
    plain: { icon: 'plus', text: `New message, not a reply. Created ${id}.` },
    thread: { icon: 'link', text: `Reply in the ${id} thread. Added to ${id}.` },
    task_id: { icon: 'issue', text: `Found ${id} in the subject. Added to ${id}.` },
    reply: { icon: 'link', text: `Reply to a Legan message about ${id}. Added to ${id}.` },
    unknown_sender: { icon: 'clock', text: 'Held for your confirmation. Nothing was sent back.' },
    confirmed: { icon: 'check', text: m.routing === 'new_task' ? `Confirmed by you. Created ${id}.` : `Confirmed by you. Added to ${id}.` },
    moved: { icon: 'link', text: `Moved by you to ${id}.` },
    created: { icon: 'plus', text: `You created ${id} from this message.` },
    manual_ignore: { icon: 'close', text: 'Ignored by you. No task and no reply.' },
  }[m.match]
  if (detail) steps.push(detail)
  return steps
}
