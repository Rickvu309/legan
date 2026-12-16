// Triage contracts: how an incoming message becomes an issue, and what Accept and Decline change.
// Run from app/: node --test src/pages/issues-list/triage.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acceptChanges, declineChanges, defaultStatus, inTriage, intake, issueFromMessage, messageBody, messageTitle, routeMessage, showsTriage, triageTeam,
} from './triage.js'

const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true },
  { id: 'mkt', name: 'Marketing', key: 'MKT', joined: true, defaultStatus: 'todo' },
]
const channels = {
  email: { status: 'connected', address: 'quan@in.legan.app', allowedSenders: ['quan@minhcorp.vn'], team: null },
  telegram: { status: 'connected', username: 'quanvu', team: 'mkt' },
}
const state = {
  session: { me: 'mv' },
  people: [{ id: 'mv', name: 'Minh Quân Vũ', email: 'quan@minhcorp.vn' }],
  teams, channels, issues: [{ id: 'CL-4', team: 'cl', status: 'todo' }], retiredIssues: ['CL-7'],
}
const email = {
  id: 'msg-1', channel: 'email', from: 'Quan@minhcorp.vn', fromName: 'Minh Quân Vũ', subject: '  Soạn thư chào mừng  ',
  text: 'Legan ơi,\n\nSoạn giúp mình một thư ngắn.', receivedAt: '2026-12-16T02:40:00.000Z',
}
const telegram = { id: 'msg-2', channel: 'telegram', from: '@quanvu', text: '/new Viết 3 gạch đầu dòng\nLưu thành loi-ich.md', receivedAt: '2026-12-16T02:41:00.000Z' }

test('the subject is the title and the body is the description', () => {
  assert.equal(messageTitle(email), 'Soạn thư chào mừng')
  assert.equal(messageBody(email), 'Legan ơi,\n\nSoạn giúp mình một thư ngắn.')
})

test('a Telegram message uses its first line as the title, without /new', () => {
  assert.equal(messageTitle(telegram), 'Viết 3 gạch đầu dòng')
  assert.equal(messageBody(telegram), 'Viết 3 gạch đầu dòng\nLưu thành loi-ich.md')
  assert.equal(messageTitle({ channel: 'telegram', text: '/new' }), 'Request from Telegram')
  assert.equal(messageTitle({ channel: 'telegram', text: 'x'.repeat(120) }).length, 80)
})

test('an allowed sender goes to Triage; anyone else is held; automatic mail is ignored', () => {
  assert.deepEqual(routeMessage(email, channels), { routing: 'triage', match: 'new_thread' })
  assert.deepEqual(routeMessage({ ...email, from: 'stranger@example.com' }, channels), { routing: 'held', match: 'unknown_sender' })
  assert.deepEqual(routeMessage({ ...email, autoReply: true }, channels), { routing: 'ignored', match: 'auto_reply' })
  assert.deepEqual(routeMessage(email, { ...channels, email: { ...channels.email, status: 'not_connected' } }), { routing: 'ignored', match: 'not_connected' })
})

test('Telegram accepts only the linked account', () => {
  assert.deepEqual(routeMessage(telegram, channels), { routing: 'triage', match: 'command' })
  assert.deepEqual(routeMessage({ ...telegram, text: 'hello' }, channels), { routing: 'triage', match: 'plain' })
  assert.deepEqual(routeMessage({ ...telegram, from: '@someone' }, channels), { routing: 'ignored', match: 'unknown_sender' })
})

test('a channel sends to the team it names, else the first team you belong to', () => {
  assert.equal(triageTeam(channels.telegram, teams).id, 'mkt')
  assert.equal(triageTeam(channels.email, teams).id, 'cl')
  assert.equal(triageTeam({ team: 'gone' }, [{ id: 'old', archived: true }, ...teams]).id, 'cl')
})

test('the issue keeps the source and waits in Triage, unassigned', () => {
  const issue = issueFromMessage(email, { id: 'CL-8', team: 'cl', creator: 'mv' })
  assert.equal(issue.status, 'triage')
  assert.equal(issue.assignee, null)
  assert.deepEqual(issue.source, { kind: 'email', from: 'Quan@minhcorp.vn', name: 'Minh Quân Vũ', message: 'msg-1', at: email.receivedAt })
})

test('intake adds the issue with the next free id, its activity and an Inbox notification', () => {
  const r = intake(state, email, { time: '9:40 AM' })
  assert.equal(r.issue.id, 'CL-8')
  assert.equal(r.issue.team, 'cl')
  assert.equal(r.issue.creator, 'mv')
  assert.equal(r.issue.title, 'Soạn thư chào mừng')
  assert.equal(r.message.issue, 'CL-8')
  assert.equal(r.message.routing, 'triage')
  assert.equal(r.activity.text, 'created the issue from an email')
  assert.equal(r.notification.issue, 'CL-8')
  assert.equal(r.notification.kind, 'triage')
  assert.equal(r.notification.read, false)
  assert.match(r.notification.line, /Client work Triage from Email/)
})

test('a held message makes no issue until you send it to Triage', () => {
  const stranger = { ...email, id: 'msg-3', from: 'stranger@example.com' }
  const held = intake(state, stranger)
  assert.equal(held.issue, null)
  assert.equal(held.notification, null)
  assert.equal(held.message.routing, 'held')
  const forced = intake(state, stranger, { force: true })
  assert.equal(forced.issue.status, 'triage')
  assert.equal(forced.issue.creator, 'mv', 'an unknown sender is recorded as the person who confirmed it')
  assert.equal(forced.message.match, 'confirmed')
})

test('Accept moves the issue to the team default status', () => {
  const issue = { id: 'CL-8', team: 'cl', status: 'triage' }
  assert.deepEqual(acceptChanges(issue, teams[0]), { status: 'backlog' })
  assert.deepEqual(acceptChanges({ ...issue, team: 'mkt' }, teams[1]), { status: 'todo' })
  assert.equal(acceptChanges({ ...issue, status: 'backlog' }, teams[0]), null, 'only an issue in Triage can be accepted')
  assert.equal(defaultStatus(undefined), 'backlog')
})

test('Decline moves the issue to Canceled with an optional reason', () => {
  const issue = { id: 'CL-8', team: 'cl', status: 'triage' }
  assert.deepEqual(declineChanges(issue, '  Duplicate of CL-4 '), { status: 'canceled', declined: { reason: 'Duplicate of CL-4' } })
  assert.deepEqual(declineChanges(issue), { status: 'canceled', declined: {} })
  assert.equal(declineChanges({ ...issue, status: 'canceled' }), null)
})

test('Triage shows under a team with requests waiting or a channel feeding it', () => {
  const ctx = { issues: [{ id: 'FIN-1', team: 'fin', status: 'triage' }], channels, teams }
  assert.equal(showsTriage({ id: 'fin' }, ctx), true)
  assert.equal(showsTriage({ id: 'mkt' }, ctx), true)
  assert.equal(showsTriage({ id: 'cl' }, ctx), true)
  assert.equal(showsTriage({ id: 'ops' }, ctx), false)
  assert.equal(showsTriage({ id: 'cl' }, { ...ctx, channels: { email: { status: 'not_connected' } } }), false)
  assert.deepEqual(inTriage(ctx.issues, 'fin').map(i => i.id), ['FIN-1'])
})
