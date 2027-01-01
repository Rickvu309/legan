import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession, RunState, SubagentsWish } from '../../../../shared/index.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../lib/store.ts')
const { alsoLine, askedAloud, foldedText, openWishes, startOf, waitsHere, wantsLine } = await import('./askFirst.ts')
const { goesLine, lineFor, mayBeSent } = await import('./filesAlong.ts')
const { moveSign } = await import('./seesSubagents.ts')
const { workList } = await import('./workList.ts')

startStore([])
update({ subagentsHere: true })

const at = '2026-12-18T09:00:00.000Z'
const chat = (state: RunState, fields: Partial<AgentSession> & { mine?: boolean } = {}): AgentSession => ({
  id: 'main', title: 'Plan the trip', issue: null, document: null, project: null, creator: 'me', createdAt: at, agent: 'claude', sessionId: 'main', plan: null,
  runs: [{ id: 'run', state, startedAt: at, agent: 'claude' }],
  activities: [{ id: 'ask', runId: 'run', at, type: 'prompt', body: 'Plan it' }, ...(state === 'done' ? [{ id: 'end', runId: 'run', at, type: 'response' as const, body: 'I asked.' }] : [])],
  ...fields,
})
const wish = (id: string, fields: Partial<SubagentsWish> = {}): SubagentsWish => ({ id, chat: 'other', kind: 'ask', text: 'Which hotel?', outside: false, agent: 'codex', at, ...fields })

test('a chat with an open question needs input once its turn is over, and the list says so', () => {
  assert.deepEqual(waitsHere(chat('done', { wishes: ['a'] }), []), { label: 'Needs input', asks: true })
  assert.equal(waitsHere(chat('running', { wishes: ['a'] }), []), null)
  assert.equal(waitsHere(chat('done', { wishes: [] }), []), null)
  const row = workList({ sessions: [chat('done', { wishes: ['a'] })] }).loose[0]
  assert.deepEqual([row?.status, row?.statusLabel, row?.state], ['needs-review', 'Needs input', 'complete'])
})

test('only what the chat still holds open is shown, and only to the person whose chat it is', () => {
  const read = { wishes: [wish('a'), wish('b')] }
  assert.deepEqual(openWishes(chat('done', { wishes: ['b'] }), read).map(({ id }) => id), ['b'])
  assert.deepEqual(openWishes(chat('done'), read), [])
  assert.deepEqual(askedAloud(chat('done', { wishes: ['a', 'b'] })).map(({ key }) => key), ['a', 'b'])
  assert.deepEqual(askedAloud(chat('done')), [])
  assert.deepEqual(openWishes(chat('done', { wishes: ['a'] }), { subagent: { of: 'main', stoppedBy: null } }), [])
  update(s => ({ workspace: { ...s.workspace, isShared: true } }))
  try {
    const others = chat('done', { wishes: ['a'] })
    assert.equal(waitsHere(others, []), null)
    assert.deepEqual(openWishes(others, read), [])
    assert.deepEqual(askedAloud(others), [])
    assert.equal(openWishes(chat('done', { wishes: ['a'], mine: true }), read).length, 1)
  } finally {
    update(s => ({ workspace: { ...s.workspace, isShared: false } }))
  }
})

test('each kind has its own words', () => {
  assert.equal(wantsLine(wish('a')), 'Codex wants to ask')
  assert.equal(wantsLine(wish('a', { kind: 'work', agent: 'claude' })), 'Claude Code wants to give work to')
  assert.equal(wantsLine(wish('a', { kind: 'read' })), 'Codex wants to read')
  assert.match(alsoLine(wish('a')), /read that chat and write to it again/)
  assert.equal(wantsLine(wish('a', { review: true })), 'Codex wants a review from')
  assert.equal(alsoLine(wish('a', { review: true })), 'The two chats go on until they agree, for up to 5 rounds. Send also lets it read that chat and write to it again until this request is done.')
  assert.match(alsoLine(wish('a', { kind: 'work' })), /read that chat, write to it and give it more work/)
  assert.match(alsoLine(wish('a', { text: null })), /can’t be sent/)
  assert.match(alsoLine(wish('a', { kind: 'read', text: '' })), /^Allow lets it read/)
})

test('a message with files says what Send allows for them, and one with a deleted file can’t be sent', () => {
  const file = (name: string) => ({ id: name, name, outside: false })
  assert.equal(alsoLine(wish('a', { files: [file('a.md')] })), 'Send also lets it read that chat, write to it again and send newer versions of this file there until this request is done.')
  assert.match(alsoLine(wish('a', { review: true, files: [file('a.md'), file('b.md')] })), /^The two chats go on[^]* newer versions of these files there/)
  const gone = wish('a', { files: [file('a.md'), { closed: true }] })
  assert.equal(alsoLine(gone), 'A file of this message was deleted or is private now. So it can’t be sent.')
  assert.deepEqual([wish('a'), wish('a', { files: [file('a.md')] }), gone, wish('a', { text: null })].map(mayBeSent), [true, true, false, false])
  assert.deepEqual([goesLine([file('a')]), goesLine(Array.from({ length: 10 }, () => file('a')))], ['1 file goes along:', '10 files go along:'])
})

test('the line over the files of a message says only what is true: on the way, arrived, or neither', () => {
  const [one, two] = [[{ id: 'a', name: 'a.md', outside: false }], [{ id: 'a', name: 'a.md', outside: false }, { closed: true as const }]]
  assert.deepEqual((['waits', 'went', undefined] as const).map(state => [one, two].map(lineFor(state))), [
    ['1 file goes along:', '2 files go along:'], ['1 file went along:', '2 files went along:'], ['1 file belongs to this message:', '2 files belong to this message:'],
  ])
})

test('a long text is cut at letters or lines, and never inside a letter', () => {
  assert.equal(startOf('Short.'), null)
  assert.equal(startOf('a'.repeat(700)), null)
  assert.equal(startOf('a'.repeat(701)), `${'a'.repeat(700)}…`)
  assert.equal(startOf(`${'a'.repeat(699)}😀😀`), `${'a'.repeat(699)}…`)
  assert.equal(startOf(`One\n${'\n'.repeat(40)}Two`), 'One…')
  assert.equal(foldedText({ text: 'a'.repeat(701), outside: false }), `${'a'.repeat(700)}…`)
  assert.equal(foldedText({ text: 'a'.repeat(100_000), outside: true }), null)
})

test('a move suggestion is read only while the matching turn runs with sub-agents on', () => {
  const moveSuggestion = { id: 'suggestion', run: 'run' }
  const session = chat('running', { moveSuggestion })
  const enabled = (on: boolean) => update(s => ({ computer: { ...s.computer, subagents: { on } } }))
  enabled(true)
  assert.equal(moveSign(session), moveSuggestion.id)
  assert.equal(moveSign(chat('done', { moveSuggestion })), null)
  assert.equal(moveSign(chat('running', { moveSuggestion: { ...moveSuggestion, run: 'earlier' } })), null)
  enabled(false)
  assert.equal(moveSign(session), null)
})
