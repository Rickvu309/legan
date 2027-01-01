import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acceptChanges, ago, declineChanges, defaultStatus, inTriage, intake, issueFromMessage, nextPick, routeMessage, senderName,
  sourceOf, triageCounts, triageList, triageTeam,
} from './triage.ts'
import type { Issue } from '../../../shared/index.ts'

const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true },
  { id: 'mkt', name: 'Advisory', key: 'ADV', joined: true, defaultStatus: 'todo' },
]
const channels = {
  email: { status: 'connected', address: 'tuan@in.legan.app', allowedSenders: ['tuan@kestrel.example'], team: null },
  telegram: { status: 'connected', username: 'tuando', team: 'mkt' },
}
const state = {
  session: { me: 'mv' },
  people: [{ id: 'mv', name: 'Tuấn Đỗ', email: 'tuan@kestrel.example' }],
  teams, channels, issues: [{ id: 'CL-4', team: 'cl', status: 'todo' }], retiredIssues: ['CL-7'],
}
const email = {
  id: 'msg-1', channel: 'email', from: 'Tuan@kestrel.example', fromName: 'Tuấn Đỗ', subject: '  Soạn thư chào mừng  ',
  text: 'Legan ơi,\n\nSoạn giúp mình một thư ngắn.', receivedAt: '2026-12-16T02:40:00.000Z',
}
const telegram = { id: 'msg-2', channel: 'telegram', from: '@tuando', text: '/new Viết 3 gạch đầu dòng\nLưu thành loi-ich.md', receivedAt: '2026-12-16T02:41:00.000Z' }

type Message = Parameters<typeof routeMessage>[0]

const made = (m: Partial<Message>) => issueFromMessage(m as Message, { id: 'CL-1', team: 'cl', creator: 'mv' })

test('the subject is the title and the body is the description', () => {
  assert.equal(made(email).title, 'Soạn thư chào mừng')
  assert.equal(made(email).description, 'Legan ơi,\n\nSoạn giúp mình một thư ngắn.')
})

test('a Telegram message uses its first line as the title, without /new', () => {
  assert.equal(made(telegram).title, 'Viết 3 gạch đầu dòng')
  assert.equal(made(telegram).description, 'Viết 3 gạch đầu dòng\nLưu thành loi-ich.md')
  assert.equal(made({ channel: 'telegram', text: '/new' }).title, 'Request from Telegram')
  assert.equal(made({ channel: 'telegram', text: 'x'.repeat(120) }).title.length, 80)
})

test('a channel this build does not know still reads right', () => {
  assert.deepEqual(sourceOf('memo'), { id: 'memo', label: 'Memo', icon: 'chat', noun: 'a Memo message', via: 'on Memo' })
  assert.equal(sourceOf('toString').label, 'ToString')
  assert.equal(sourceOf(undefined).label, 'Channel')
  assert.equal(made({ channel: 'memo', text: '' }).title, 'Request from Memo')
})

test('a request from an unknown channel lands with its own words', () => {
  const memo = { id: 'msg-9', channel: 'memo', from: 'kim@example.com', fromName: 'Kim Bell', text: 'Draft the agenda', receivedAt: '2026-12-16T03:00:00.000Z' }
  const r = intake({ ...state, channels: { ...channels, memo: { status: 'connected', team: 'cl' } } }, memo, { time: '10:00 AM', force: true })
  assert.equal(r.issue!.source!.kind, 'memo')
  assert.equal(r.activity!.text, 'created the issue from a Memo message')
  assert.equal(r.notification!.line, 'New request in Client work Triage from Memo')
  assert.equal(r.notification!.body!.card!.icon, 'chat')
})

test('an allowed sender goes to Triage; a stranger to the shared address is ignored, as on live; automatic mail is ignored', () => {
  assert.deepEqual(routeMessage(email, channels), { routing: 'triage', match: 'new_thread' })
  assert.deepEqual(routeMessage({ ...email, from: 'stranger@example.com' }, channels), { routing: 'ignored', match: 'unknown_sender' })
  assert.deepEqual(routeMessage({ ...email, from: 'waiting@example.com' }, { ...channels, email: { ...channels.email, pendingSenders: ['waiting@example.com'] } }), { routing: 'ignored', match: 'unknown_sender' })
  assert.deepEqual(routeMessage({ ...email, autoReply: true }, channels), { routing: 'ignored', match: 'auto_reply' })
  assert.deepEqual(routeMessage(email, { ...channels, email: { ...channels.email, status: 'not_connected' } }), { routing: 'ignored', match: 'not_connected' })
})

test('Telegram accepts only the linked account', () => {
  assert.deepEqual(routeMessage(telegram, channels), { routing: 'triage', match: 'command' })
  assert.deepEqual(routeMessage({ ...telegram, text: 'hello' }, channels), { routing: 'triage', match: 'plain' })
  assert.deepEqual(routeMessage({ ...telegram, from: '@someone' }, channels), { routing: 'ignored', match: 'unknown_sender' })
})

test('a channel sends to the team it names, else the first team you belong to', () => {
  assert.equal(triageTeam(channels.telegram, teams)!.id, 'mkt')
  assert.equal(triageTeam(channels.email, teams)!.id, 'cl')
  assert.equal(triageTeam({ team: 'gone' }, [{ id: 'old', archived: true }, ...teams])!.id, 'cl')
})

const newer = { id: 'amber', key: 'AMB', created: '2026-03-01T00:00:00.000Z' }
const older = { id: 'zinc', key: 'ZIN', created: '2026-02-01T00:00:00.000Z' }

test('Triage uses the oldest joined team unless the channel names an open joined team', () => {
  assert.equal(triageTeam(null, [newer, older]), older)
  assert.equal(triageTeam({ team: newer.id }, [older, newer]), newer)
})

test('Triage skips archived teams and teams the person has not joined', () => {
  const archived = { ...older, archived: true }
  const unjoined = { ...older, id: 'blue', key: 'BLU', joined: false }
  assert.equal(triageTeam(null, [archived, unjoined, newer]), newer)
  assert.equal(triageTeam({ team: archived.id }, [archived, unjoined, newer]), newer)
})

test('Triage treats labels and missing creation times as older than ISO times', () => {
  const undated = { id: older.id, key: older.key }
  for (const team of [undated, { ...older, created: 'Today' }, { ...older, created: 'Oct 2026' }]) {
    assert.equal(triageTeam(null, [newer, team]), team)
  }
})

test('Triage breaks equal creation times by plain id order', () => {
  const first = { ...older, id: 'Zinc', created: newer.created }
  assert.equal(triageTeam(null, [newer, first]), first)
})

test('the issue keeps the source and waits in Triage, unassigned', () => {
  const issue = issueFromMessage(email, { id: 'CL-8', team: 'cl', creator: 'mv' })
  assert.equal(issue.status, 'triage')
  assert.equal(issue.assignee, null)
  assert.deepEqual(issue.source, { kind: 'email', from: 'Tuan@kestrel.example', name: 'Tuấn Đỗ', message: 'msg-1', at: email.receivedAt })
})

test('intake adds the issue with the next free id, its activity and an Inbox notification', () => {
  const r = intake(state, email, { time: '9:40 AM' })
  assert.equal(r.issue!.id, 'CL-8')
  assert.equal(r.issue!.team, 'cl')
  assert.equal(r.issue!.creator, 'mv')
  assert.equal(r.issue!.title, 'Soạn thư chào mừng')
  assert.equal(r.message.issue, 'CL-8')
  assert.equal(r.message.routing, 'triage')
  assert.equal(r.activity!.text, 'created the issue from an email')
  assert.equal(r.notification!.issue, 'CL-8')
  assert.equal(r.notification!.kind, 'triage')
  assert.equal(r.notification!.read, false)
  assert.match(r.notification!.line, /Client work Triage from Email/)
})

test('an issue from a message and its first activity are dated when the message arrived', () => {
  const r = intake(state, email, { time: '9:40 AM' })
  assert.equal(r.issue!.createdAt, email.receivedAt)
  assert.equal(r.activity!.at, email.receivedAt)
})

test('a stranger\'s message makes no issue unless it is forced to Triage', () => {
  const stranger = { ...email, id: 'msg-3', from: 'stranger@example.com' }
  const held = intake(state, stranger)
  assert.equal(held.issue, null)
  assert.equal(held.notification, null)
  assert.equal(held.message.routing, 'ignored')
  const forced = intake(state, stranger, { force: true })
  assert.equal(forced.issue!.status, 'triage')
  assert.equal(forced.issue!.creator, 'mv', 'an unknown sender is recorded as the person who confirmed it')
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
  assert.deepEqual(triageCounts(ctx), new Map([['fin', 1], ['mkt', 0], ['cl', 0]]))
  assert.deepEqual(triageCounts({ ...ctx, channels: { email: { status: 'not_connected' } } }), new Map([['fin', 1]]))
  assert.deepEqual(inTriage(ctx.issues, 'fin').map(i => i.id), ['FIN-1'])
})

test('Triage counts requests once even when several channels use the same fallback team', () => {
  const issues = [
    { team: 'mkt', status: 'triage' }, { team: 'mkt', status: 'todo' },
    { team: 'mkt', status: 'triage' }, { team: null, status: 'triage' },
  ]
  const ctx = { issues, teams: [{ ...teams[0]!, archived: true }, teams[1]!], channels }
  assert.deepEqual(triageCounts(ctx), new Map([['mkt', 2]]))
  assert.deepEqual(triageCounts({ ...ctx, issues: [] }), new Map([['mkt', 0]]))
  assert.deepEqual(triageCounts({ ...ctx, teams: [], issues: [] }), new Map())
  assert.deepEqual(triageCounts({ ...ctx, channels: null }), new Map([['mkt', 2]]))
})

test('the list is newest first, filters by source and sender, and turns around for oldest first', () => {
  const issues = [
    { id: 'CL-3', team: 'cl', status: 'triage', source: { kind: 'telegram', from: '@tuando' } },
    { id: 'CL-2', team: 'cl', status: 'triage', source: { kind: 'email', from: 'tuan@kestrel.example', name: 'Tuấn Đỗ' } },
    { id: 'CL-1', team: 'cl', status: 'triage' },
    { id: 'CL-0', team: 'cl', status: 'todo', source: { kind: 'email', from: 'tuan@kestrel.example' } },
  ] as Pick<Issue, 'id' | 'team' | 'status' | 'source'>[]
  const ids = (list: readonly { id: string }[]) => list.map(i => i.id)
  assert.deepEqual(ids(triageList(issues, 'cl')), ['CL-3', 'CL-2', 'CL-1'])
  assert.deepEqual(ids(triageList(issues, 'cl', { order: 'old' })), ['CL-1', 'CL-2', 'CL-3'])
  assert.deepEqual(ids(triageList(issues, 'cl', { filters: [{ field: 'source', values: ['email'] }] })), ['CL-2'])
  assert.deepEqual(ids(triageList(issues, 'cl', { filters: [{ field: 'source', values: ['email'], not: true }] })), ['CL-3', 'CL-1'])
  assert.deepEqual(ids(triageList(issues, 'cl', { filters: [{ field: 'from', values: ['@tuando', 'none'] }] })), ['CL-3', 'CL-1'])
  assert.equal(senderName(issues[1]!), 'Tuấn Đỗ')
  assert.equal(senderName(issues[0]!), '@tuando')
  assert.equal(senderName(issues[2]!), '')
})

test('an item shows its age the way Linear does', () => {
  const now = Date.parse('2026-12-16T12:00:00.000Z')
  const before = (ms: number) => new Date(now - ms).toISOString()
  const m = 60000, h = 60 * m, d = 24 * h
  assert.equal(ago(before(20 * 1000), now), 'Just now')
  assert.equal(ago(before(5 * m), now), '5m ago')
  assert.equal(ago(before(3 * h), now), '3h ago')
  assert.equal(ago(before(5 * d), now), '5d ago')
  assert.equal(ago(before(7 * d), now), '1w ago')
  assert.equal(ago(before(12 * d), now), '12d ago')
  assert.equal(ago(before(65 * d), now), '2mo ago')
  assert.equal(ago(before(800 * d), now), '2y ago')
  assert.equal(ago(new Date(now + m).toISOString(), now), 'Just now')
  assert.equal(ago(undefined, now), '')
})

test('when the previewed issue leaves Triage, the next one takes its place', () => {
  const before = ['CL-4', 'CL-3', 'CL-2', 'CL-1']
  assert.equal(nextPick(before, ['CL-4', 'CL-2', 'CL-1'], 'CL-3'), 'CL-2')
  assert.equal(nextPick(before, ['CL-4', 'CL-3', 'CL-2'], 'CL-1'), 'CL-2')
  assert.equal(nextPick(before, [], 'CL-1'), null)
  assert.equal(nextPick(before, before, 'CL-3'), 'CL-3')
  assert.equal(nextPick(before, before, null), null)
})

test('a long message gives a title that ends with a whole character', () => {
  for (const [sign, room] of [['👋', 1], ['👨‍👩‍👧', 4], ['Ễ'.normalize('NFD'), 2]] as const) {
    const before = 'x'.repeat(79 - room)
    assert.equal(made({ channel: 'telegram', text: `${before}${sign} and more` }).title, `${before}…`)
  }
})

test('a step in a list goes on from the place of a row that has gone', () => {
  const before = ['a', 'b', 'c', 'd', 'e']
  const step = (ids: string[], dir: number, from: string | null = 'c') => nextPick(before, ids, from, dir)
  assert.deepEqual([step(before, 1), step(before, -1)], ['d', 'b'])
  assert.deepEqual([step(['a', 'b', 'd', 'e'], 1), step(['a', 'b', 'd', 'e'], -1)], ['d', 'b'])
  assert.deepEqual([step(['a', 'e'], 1), step(['a', 'e'], -1)], ['e', 'a'])
  assert.deepEqual([step(['a', 'b'], 1), step(['d', 'e'], -1)], ['b', 'd'])
  assert.deepEqual([step(['a', 'b'], 1, 'b'), step(['a', 'b'], -1, 'a')], ['b', 'a'])
  assert.deepEqual([step(['a', 'b'], 1, null), step(['a', 'b'], -1, null), step([], 1)], ['a', 'b', null])
})
