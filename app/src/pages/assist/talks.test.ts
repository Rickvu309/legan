import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession, RunState, SubagentsTalk, SubagentsTalkMessage, SubagentsTalkText } from '../../../../shared/index.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../lib/store.ts')
const { askedAloud, waitsHere } = await import('./askFirst.ts')
const { usedHere } = await import('./messagesUsed.ts')
const { workList } = await import('./workList.ts')
const { earlierIn, earlierLine, inView, isThisChat, talkFacts, talkMark, talkNeedsYou, talkSigns, talksAloud, talksOf, withEarlier, withNext, datedBy, readAsFar, stillTrue } = await import('./talks.ts')

startStore([])
update({ subagentsHere: true })

const at = '2026-12-18T09:00:00.000Z'
const later = '2026-12-18T09:05:00.000Z'
const chat = (state: RunState, fields: Partial<AgentSession> & { mine?: boolean } = {}): AgentSession => ({
  id: 'main', title: 'Plan the trip', issue: null, document: null, project: null, creator: 'me', createdAt: at, agent: 'claude', sessionId: 'main', plan: null,
  runs: [{ id: 'run', state, startedAt: at, agent: 'claude' }],
  activities: [{ id: 'ask', runId: 'run', at, type: 'prompt', body: 'Plan it' }, ...(state === 'done' ? [{ id: 'end', runId: 'run', at, type: 'response' as const, body: 'I asked.' }] : [])],
  ...fields,
})
const talk = (state: SubagentsTalk['state'], fields: Partial<SubagentsTalk> = {}): SubagentsTalk => ({ id: 'talk', chat: 'other', agent: 'codex', asks: 'this', kind: 'review', state, round: 2, mostRounds: 5, openPoints: 0, messages: 2, needsYou: false, mayStop: false, why: null, at: later, ...fields })
const said = (one: SubagentsTalk, needsYou = one.needsYou) => talkFacts(one, 'Codex', needsYou).join(' | ')

test('each state of a review has its words in the chat that asks', () => {
  assert.equal(said(talk('waits')), 'Codex | Review, round 2 of 5 | Waiting for its answer')
  assert.equal(said(talk('open', { openPoints: 2 })), 'Codex | Review, round 2 of 5 | 2 points open')
  assert.equal(said(talk('open', { openPoints: 1 })), 'Codex | Review, round 2 of 5 | 1 point open')
  assert.equal(said(talk('open')), 'Codex | Review, round 2 of 5 | Not agreed yet')
  assert.equal(said(talk('agreed', { round: 3 })), 'Codex | Review | Agreed after 3 rounds')
  assert.equal(said(talk('agreed', { round: 1 })), 'Codex | Review | Agreed after 1 round')
  assert.equal(said(talk('undecided', { round: 5, needsYou: true })), 'Codex | Review, 5 rounds | Not agreed: you decide')
  assert.equal(said(talk('undecided', { round: 5 })), 'Codex | Review, 5 rounds | Not agreed')
  assert.equal(said(talk('left', { openPoints: 2 })), 'Codex | Review, 2 rounds | Ended with 2 points open')
  assert.equal(said(talk('left')), 'Codex | Review, 2 rounds | Ended before they agreed')
  assert.equal(said(talk('stopped')), 'Codex | Review, 2 rounds | You stopped the talk')
  assert.equal(said(talk('stopped', { why: 'You said no, so the review ended.' })), 'Codex | Review, 2 rounds | You said no, so the review ended.')
  assert.match(said(talk('failed', { why: 'Bad \u202Eend.' })), /Bad \\u202Eend\.$/)
  assert.equal(said(talk('failed', { round: 1, why: 'Its computer is offline.' })), 'Codex | Review, 1 round | Couldn’t answer. Its computer is offline.')
})

test('questions and work have their own words', () => {
  const question = (state: SubagentsTalk['state'], fields: Partial<SubagentsTalk> = {}) => said(talk(state, { kind: 'question', round: 0, messages: 1, ...fields }))
  const work = (state: SubagentsTalk['state'], fields: Partial<SubagentsTalk> = {}) => said(talk(state, { kind: 'work', round: 0, messages: 1, ...fields }))
  assert.equal(question('waits'), 'Codex | 1 question | Waiting for its answer')
  assert.equal(question('answered', { messages: 3 }), 'Codex | 3 messages | Answered')
  assert.equal(question('stopped'), 'Codex | 1 question | Stopped')
  assert.equal(question('failed'), 'Codex | 1 question | Couldn’t answer.')
  assert.equal(work('waits_for_chat'), 'Codex | Work | Waits until that chat is free')
  assert.equal(work('works'), 'Codex | Work | Works on it')
  assert.equal(work('waits'), 'Codex | Work | Waits for your answer')
  assert.equal(talkMark(talk('waits', { kind: 'work' }), false).status, 'waiting')
  assert.equal(work('done'), 'Codex | Work | Done')
  assert.equal(work('stopped'), 'Codex | Work | Stopped')
  assert.equal(work('stopped', { why: 'That chat was deleted.' }), 'Codex | Work | Stopped. That chat was deleted.')
  assert.equal(work('failed', { why: 'Its plan limit is used up.' }), 'Codex | Work | Failed. Its plan limit is used up.')
})

test('the asked chat sees the same talk from its side', () => {
  const here = (state: SubagentsTalk['state'], fields: Partial<SubagentsTalk> = {}) => said(talk(state, { asks: 'other', ...fields }))
  assert.equal(here('waits'), 'Asked this chat for a review, round 2 of 5 | Waiting for the answer of this chat')
  assert.equal(here('answered', { kind: 'question', messages: 1 }), 'Asked this chat 1 question | Answered')
  assert.equal(here('answered', { kind: 'question', messages: 2 }), 'Sent this chat 2 messages | Answered')
  assert.equal(here('waits_for_chat', { kind: 'work' }), 'Gave this chat work | Waits until this chat is free')
  assert.equal(here('works', { kind: 'work' }), 'Gave this chat work | This chat works on it')
  const mine = { side: 'asks' } as const
  assert.deepEqual([isThisChat({ asks: 'this' }, mine), isThisChat({ asks: 'other' }, mine)], [true, false])
})

test('the mark never says more than the words', () => {
  const marks = (['waits', 'open', 'works', 'waits_for_chat', 'answered', 'done', 'agreed', 'left', 'stopped', 'failed'] as const).map(state => { const { status, done } = talkMark(talk(state), false); return done ? 'done' : status })
  assert.deepEqual(marks, ['running', 'running', 'running', 'waiting', 'done', 'done', 'done', 'idle', 'stopped', 'failed'])
  assert.equal(talkMark(talk('undecided'), true).status, 'needs-review')
  assert.equal(talkMark(talk('undecided'), false).status, 'idle')
})

test('a chat needs the person from its record alone, until something runs in it again', () => {
  const talks: AgentSession['talks'] = [{ id: 'a', rev: 3 }, { id: 'b', rev: 1, needsYou: true }]
  assert.deepEqual(waitsHere(chat('done', { talks }), []), { label: 'Needs input', asks: true })
  assert.equal(waitsHere(chat('queued', { talks }), []), null)
  assert.equal(talkNeedsYou(chat('done', { talks: [{ id: 'a', rev: 3 }] })), false)
  assert.equal(talkSigns(chat('done', { talks })), 'a:3 b:1')
  assert.equal(talkSigns(chat('done')), '')
  assert.equal(talkSigns(chat('done', { talks: [] })), 'none', 'the page reads again when the last talk leaves')
  update(s => ({ workspace: { ...s.workspace, isShared: true } }))
  try {
    assert.deepEqual([talkNeedsYou(chat('done', { talks })), talkSigns(chat('done', { talks }))], [false, ''])
    assert.deepEqual([talkNeedsYou(chat('done', { talks, mine: true })), talkSigns(chat('done', { talks, mine: true }))], [true, 'a:3 b:1'])
  } finally {
    update(s => ({ workspace: { ...s.workspace, isShared: false } }))
  }
})

test('only an end that belongs to the last request is read out, and only in the chat that asks', () => {
  const aloud = (one: SubagentsTalk, state: RunState = 'done') => talksAloud(chat(state), { talks: [one] }).map(({ text }) => text)
  assert.deepEqual(aloud(talk('agreed', { round: 3 })), ['The talk with another chat: Agreed after 3 rounds.'])
  assert.deepEqual(aloud(talk('undecided', { needsYou: true })), ['The talk with another chat: Not agreed: you decide.'])
  assert.deepEqual(aloud(talk('undecided', { needsYou: true }), 'running'), [])
  assert.deepEqual(aloud(talk('undecided')), [])
  assert.deepEqual(aloud(talk('open')), [])
  assert.deepEqual(aloud(talk('failed', { why: 'Its computer is offline.' })), ['The talk with another chat: Couldn’t answer.'], 'the reason stands in the row alone')
  assert.deepEqual(aloud(talk('agreed', { asks: 'other' })), [])
  assert.deepEqual(aloud(talk('agreed', { at: '2026-12-18T08:00:00.000Z' })), [])
})

test('a talk in view stays when a new message makes it an earlier one, and then asks for nothing', () => {
  const seen = new Map<string, SubagentsTalk>()
  const [a, b] = [talk('undecided', { id: 'a', needsYou: true }), talk('waits', { id: 'b', mayStop: true })]
  assert.deepEqual(inView([a, b], seen), [a, b])
  assert.deepEqual(inView([b], seen).map(({ id, needsYou, mayStop }) => [id, needsYou, mayStop]), [['b', false, true], ['a', false, false]])
  assert.deepEqual(inView([a, b], seen), [a, b], 'the server’s own row counts again')
  assert.deepEqual(inView([a], seen), [a], 'a talk last seen running does not stay as if it still runs')
  assert.deepEqual([earlierIn({ talks: [], earlierTalks: 12 }), earlierIn({ talks: [] }), earlierIn(null)], [12, 0, 0])
  assert.deepEqual([earlierLine(1), earlierLine(12)], ['Show 1 earlier talk', 'Show 12 earlier talks'])
  const [first, next] = [datedBy({ talks: [a], before: '1' }, ''), datedBy({ talks: [a, b], before: null }, '')]
  assert.deepEqual(withNext(withNext(null, first), next), next)
})

test('with sub-agents switched off here, what a chat still carries says nothing', () => {
  const carries = chat('done', { talks: [{ id: 'talk', rev: 1, needsYou: true }], wishes: ['a'] })
  const read = { talks: [talk('undecided', { needsYou: true })], messagesUsed: { run: 'run', messages: 20 } }
  const says = (one: AgentSession) => [waitsHere(one, [])?.label ?? null, workList({ sessions: [one] }).loose[0]?.statusLabel ?? null, talkSigns(one), talksAloud(one, read).length, askedAloud(one).length, usedHere({ ...one, wishes: [] }, read)?.messages ?? null]
  assert.deepEqual(says(carries), ['Needs input', 'Needs input', 'talk:1', 1, 1, 20])
  for (const subagentsHere of [false, undefined]) {
    update({ subagentsHere })
    assert.deepEqual(says(carries), [null, 'Done', '', 0, 0, null])
  }
  update({ subagentsHere: true })
})

test('an earlier talk loses its reason and its count when any talk of the chat has changed since it was loaded', () => {
  const failed = talk('failed', { why: 'The offer is 700.', openPoints: 2 })
  const loaded = datedBy({ talks: [failed], before: null }, 'other:1').talks[0]!
  assert.match(said(stillTrue(loaded, 'other:1')), /The offer is 700\./)
  assert.doesNotMatch(said(stillTrue(loaded, 'other:2')), /700/)
  assert.equal(stillTrue(loaded, 'other:2').openPoints, 0)
  const seen = new Map<string, SubagentsTalk>()
  inView([failed], seen)
  assert.equal(inView([], seen)[0]!.why, null)
})

test('talks are read from each form of the answer', () => {
  const talks = [talk('waits')]
  assert.equal(talksOf({ talks }), talks)
  assert.equal(talksOf({ wishes: [], talks }), talks)
  assert.deepEqual(talksOf({ wishes: [] }), [])
  assert.deepEqual(talksOf(null), [])
})

test('a talk is read again as far back as it was loaded, so no old words stay', async () => {
  const page = (ids: string, before: string | null = null): Pick<SubagentsTalkText, 'messages' | 'before' | 'open'> => ({ messages: [...ids].map(id => ({ id }) as SubagentsTalkMessage), before, open: null })
  const ids = ({ messages, before }: ReturnType<typeof page>) => [messages.map(({ id }) => id).join(''), before]
  const loaded = withEarlier(page('cd', 'c'), page('ab', null))
  assert.deepEqual(ids(loaded), ['abcd', null])
  assert.deepEqual(ids(withEarlier(page('cd', 'c'), page('bc', 'b'))), ['bcd', 'b'])
  const pages: Record<string, ReturnType<typeof page>> = { newest: page('ef', 'e'), e: page('cd', 'c'), c: page('ab') }
  const asked: (string | null)[] = []
  const read = async (before: string | null) => { asked.push(before); return pages[before ?? 'newest']! }
  assert.deepEqual(ids(await readAsFar(read, null)), ['ef', 'e'])
  assert.deepEqual(ids(await readAsFar(read, 'c')), ['cdef', 'c'])
  assert.deepEqual(ids(await readAsFar(read, 'gone')), ['abcdef', null])
  assert.deepEqual(asked, [null, null, 'e', null, 'e', 'c'])
})
