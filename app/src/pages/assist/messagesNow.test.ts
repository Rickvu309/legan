import assert from 'node:assert/strict'
import test from 'node:test'
import type { NotNow, RunState, SessionActivity, SessionRun, WaitingItem } from '../../../../shared/index.ts'
import { isUnread, sessionState } from '../../lib/agent/agentSession.ts'
import { insideAloud, insideTurn, piecesOf } from './messagesNow.ts'
import { goesOnByItself } from './waitingReplies.ts'

const at = (second: number) => new Date(Date.UTC(2027, 0, 1, 9, 0, second)).toISOString()
const run = (state: RunState = 'running', more: Partial<SessionRun> = {}): SessionRun => ({ id: 'run-1', state, startedAt: at(0), agent: 'claude', ...more })
const item = (more: Partial<WaitingItem> = {}): WaitingItem => ({ id: 'wait-1', requestId: 'req-1', at: at(5), state: 'waiting', ...more })
const opening: SessionActivity = { id: 'ask', runId: 'run-1', at: at(0), type: 'prompt', body: 'Plan it' }
const read: SessionActivity = { id: 'later', requestId: 'req-1', runId: 'run-1', at: at(20), type: 'prompt', body: 'By train', inside: true }
const step = (id: string, second: number): SessionActivity => ({ id: `run-1:${id}`, runId: 'run-1', at: at(second), type: 'action', action: { tool: 'Read', label: `Read ${id}`, detail: '', state: 'done' } })

const shown = (one: Partial<WaitingItem>, { takes = true, state = 'running' as RunState } = {}) => {
  const inside = insideTurn(item(one), { runs: [run(state)] }, takes)
  return inside && [inside.text, inside.way ?? '', inside.canEdit, inside.canRemove]
}

test('only a handed message stays with the agent, also while its computer is away', () => {
  for (const state of ['running', 'lost'] as const) {
    const shown = insideTurn(item({ state: 'handed', run: 'run-1' }), { runs: [run(state)] }, true, true)
    assert.deepEqual([shown?.canEdit, shown?.canRemove], [false, false])
  }
  const waiting = insideTurn(item(), { runs: [run()] }, true, true)
  assert.deepEqual([waiting?.canEdit, waiting?.canRemove], [true, true])
})

test('each message says where it is, and offers only what can be done with it', () => {
  assert.deepEqual(shown({ state: 'handed', run: 'run-1' }), ['Waits for Legan’s next step.', '', true, true])
  assert.deepEqual(shown({ state: 'handed', run: 'run-1', leaving: true }), ['Taking it back…', '', false, false])
  assert.deepEqual(shown({ state: 'handed', run: 'run-1' }, { state: 'lost' }), ['Not known yet if Legan read this, because its computer lost contact.', '', false, true])
  assert.deepEqual(shown({ state: 'handed', run: 'run-1', leaving: true }, { state: 'lost' }), ['Not known yet if Legan read this, because its computer lost contact. If not, it is taken back.', '', false, false])
  assert.deepEqual(shown({ state: 'unclear' }, { state: 'done' }), ['Legan may have read this. It is sent again only if you choose to.', 'again', false, true])
  assert.match(String(shown({ state: 'unclear', reason: 'costs_now', says: 'This costs money now.' })?.[0]), /This costs money now/)
  assert.deepEqual(shown({ state: 'unclear', leaving: true }, { state: 'done' }), ['You took this back, but Legan may have read it first.', '', false, true])
  assert.deepEqual(shown({}), ['Waits until Legan is done.', 'now', true, true])
})

test('a message that can’t go in now says why, and only a full turn offers Send now again', () => {
  const ways = (['file', 'quote', 'document', 'other_ai', 'costs', 'stopping', 'full'] satisfies NotNow[]).map(notNow => [notNow, ...shown({ notNow })!.slice(0, 2)])
  assert.deepEqual(ways, [
    ['file', 'This has a file, so it starts after this work.', ''],
    ['quote', 'This has a quote, so it starts after this work.', ''],
    ['document', 'This has a document, so it starts after this work.', ''],
    ['other_ai', 'This is for another AI, so it starts after this work.', ''],
    ['costs', 'The AI for this work costs money per use now. This starts after this work only if the AI costs nothing then.', ''],
    ['stopping', 'This work is about to end. This starts after it.', ''],
    ['full', 'Legan has many messages to read first. This starts after this work.', 'now'],
  ])
})

test('where nothing goes in, the line keeps its own words', () => {
  assert.equal(shown({}, { takes: false }), null)
  assert.equal(shown({ notNow: 'agent' }), null)
  assert.equal(shown({ notNow: 'file' }, { state: 'done' }), null)
  assert.equal(shown({ notNow: 'file' }, { state: 'waiting_input' }), null)
  for (const state of ['paused', 'refused'] as const) assert.equal(shown({ state }), null)
})

test('a message is heard when it waits and once more when it was read, and a step adds nothing', () => {
  const heard = (activities: SessionActivity[], line: WaitingItem[]) => insideAloud({ runs: [run()], activities }, line)
  const waits = heard([opening], [item({ state: 'handed', run: 'run-1' })])
  assert.deepEqual(waits.map(({ text }) => text), ['Your message waits for Legan’s next step.'])
  assert.deepEqual(heard([opening, step('a', 10)], [item({ state: 'handed', run: 'run-1' })]), waits)
  assert.deepEqual(heard([opening, step('a', 10), read], []).map(({ text }) => text), ['Legan read your message.'])
  assert.deepEqual(heard([opening], [item()]), [])
})

test('a message that is taken back says nothing until its computer is lost, and then says once what is not known', () => {
  const heard = (state: RunState, leaving?: true) => insideAloud({ runs: [run(state)], activities: [] }, [item({ state: 'handed', run: 'run-1', ...(leaving && { leaving }) })])
  assert.deepEqual(heard('running', true), [])
  assert.deepEqual(heard('lost', true).map(({ text }) => text), ['Not known yet if Legan read this, because its computer lost contact. If not, it is taken back.'])
  assert.notEqual(heard('lost', true)[0]!.key, heard('lost')[0]!.key)
})

test('a message that was taken back too late to know is heard once, with its own words', () => {
  const heard = insideAloud({ runs: [run('done')], activities: [] }, [item({ state: 'unclear', leaving: true })])
  assert.deepEqual(heard.map(({ text }) => text), ['You took your message back, but Legan may have read it first.'])
})

test('finished work is folded before and after a read message, and the times add up', () => {
  const pieces = piecesOf([step('a', 10), read, step('b', 30)], run('done', { endedAt: at(60) }))
  assert.deepEqual(pieces.map(({ message, steps, seconds, isFirst, isLast }) => [message?.id ?? null, steps.length, seconds, isFirst, isLast]), [[null, 1, 20, true, false], ['later', 1, 40, false, true]])
  assert.deepEqual(piecesOf([step('a', 10)], run('done', { endedAt: at(60) })).map(({ seconds, isFirst, isLast }) => [seconds, isFirst, isLast]), [[60, true, true]])
})

test('a read message opens no turn, so the chat keeps its state', () => {
  const answer: SessionActivity = { id: 'end', runId: 'run-1', at: at(50), type: 'response', body: 'Done.' }
  const late = { ...read, at: at(55) }
  assert.equal(sessionState({ runs: [run('done')], activities: [opening, answer, late] }), 'complete')
  assert.equal(isUnread({ runs: [run('done')], activities: [opening, answer, late], seenAt: at(40) }), true)
  const own: SessionActivity = { ...opening, by: { by: 'legan' } as NonNullable<SessionActivity['by']> }
  assert.equal(goesOnByItself({ runs: [run()], activities: [own, read] }), 'working')
})
