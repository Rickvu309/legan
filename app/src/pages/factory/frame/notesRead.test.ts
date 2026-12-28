import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, InboxItem } from '../../../../../shared/index.ts'
import { data } from '../demo.ts'
import { markRead, notesOf } from './notes.ts'

const records = data()
const order = records.workOrders.find(one => one.key === 'WO-1')!
const attempt = records.workAttempts.find(one => one.order === order.id)!
const workOrders = [order, { ...order, id: 'wor-tax', key: 'WO-90', project: 'q1-launch' }]
const workAttempts = [attempt, { ...attempt, id: 'wor-tax:1', order: 'wor-tax', project: 'q1-launch', session: 'build-tax' }]
const chat = (id: string, project: string): AgentSession => ({ id, project, issue: null, document: null, title: id, agent: 'claude', createdAt: '2027-01-11T02:00:00.000Z', activities: [], runs: [], plan: null, sessionId: null })
const agentSessions = [chat(attempt.session, 'invoices'), chat('build-tax', 'q1-launch'), chat('chat-invoices', 'invoices'), chat('chat-tax', 'q1-launch')]
const notice = (session: string): InboxItem => ({ id: `note-${session}`, session, issue: null, who: 'legan', kind: 'agent', line: 'Legan finished', at: '2027-01-11T02:24:00.000Z', read: false, archived: false, snoozed: null })
const known = { inbox: agentSessions.map(one => notice(one.id)), workAttempts, workOrders, agentSessions }

test('marking all as read leaves the news of another project unread', () => {
  const inbox = markRead(known.inbox, new Set(notesOf(known, 'invoices').map(one => one.note.id)))
  assert.deepEqual(inbox.filter(one => !one.read).map(one => one.session), ['build-tax', 'chat-tax'])
})
