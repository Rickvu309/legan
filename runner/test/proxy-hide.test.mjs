import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createCodexParser } from '../codex-json.mjs'
import { hiddenText, lineHider } from '../proxy-hide.mjs'
import { redact } from '../redact.mjs'

const KEY = `sk-${'a1B2'.repeat(6)}`
const STORED = 'made-up-lamp:4471'

test('the live text of two agents that write at the same time is hidden for each on its own', () => {
  const texts = { lead: `Here is ${KEY}, take it.`, helper: `And ${STORED} is mine, with ${KEY} too.` }
  const say = (name, type, more) => JSON.stringify({ type: 'stream_event', parent_tool_use_id: name === 'lead' ? null : name, event: { type, index: 0, ...more } })
  for (let size = 1; size < 30; size++) {
    const hider = lineHider()
    const names = Object.keys(texts)
    const lines = names.map(name => say(name, 'content_block_start', { content_block: { type: 'text', text: '' } }))
    for (let at = 0; at < 80; at += size) for (const name of names) {
      const text = texts[name].slice(at, at + size)
      if (text) lines.push(say(name, 'content_block_delta', { delta: { type: 'text_delta', text } }))
    }
    lines.push(...names.map(name => say(name, 'content_block_stop')))
    const sent = [...lines.map(line => hider.line(line, [STORED])), hider.rest([STORED])].join('\n').split('\n').filter(Boolean).map(line => JSON.parse(line))
    for (const name of names) {
      const said = sent.filter(({ parent_tool_use_id: parent }) => (parent ?? 'lead') === name).map(({ event }) => event.delta?.text ?? '').join('')
      assert.equal(said, redact(texts[name], [STORED]), `${name}, pieces of ${size}`)
    }
  }
})

test('a key is hidden in every form of the error output of a lent run', async () => {
  for (const before of ['\\n', '\\t', '\x1b[32m']) {
    const bytes = Buffer.from(`{"text":"see${before}${KEY}"}`)
    for (let at = 0; at <= bytes.length; at++) {
      const pieces = await Array.fromAsync(hiddenText([bytes.subarray(0, at), bytes.subarray(at)], () => []))
      assert.equal(pieces.join(''), `{"text":"see${before}[redacted]"}`)
    }
  }
})

const LETTERS = [`sk-${'made-up'}`, 'tmade-up-one', 'emade-up-one', 'made-up-one', 'dmade-up-one', 'smade-up-one', '1made-up-one']
const crossing = (messages, known, hider = lineHider()) => [...messages.map(message => hider.line(JSON.stringify(message), known)), hider.rest(known)].join('\n').split('\n').filter(Boolean).map(line => JSON.parse(line))
const updated = item => ({ type: 'item.updated', item: { id: 'item_1', ...item } })

test('the plan of a lent run reads the same on the build computer, whatever a stored value begins with', () => {
  const plan = updated({ type: 'todo_list', items: [{ text: 'Write tests', completed: true }, { text: 'Read the code and', completed: false }, { text: 'Task 1', completed: false }] })
  const parsed = messages => messages.flatMap(message => createCodexParser({ cwd: '/srv/task' })(JSON.stringify(message)))
  for (const known of [LETTERS, ...LETTERS.map(letter => [letter])]) {
    assert.deepEqual(crossing([plan], known), [plan])
    assert.deepEqual(parsed(crossing([plan], known)), parsed([plan]))
  }
  assert.deepEqual(crossing([updated({ type: 'todo_list', items: [{ text: `See ${STORED}`, completed: false }] })], [STORED])[0].item.items, [{ text: 'See [redacted]', completed: false }])
})

test('only the text that an item still writes waits for its end', () => {
  const items = [
    { type: 'command_execution', command: 'run tests', exit_code: null, status: 'in_progress' }, { type: 'file_change', changes: [{ path: 'src/tests', kind: 'update' }], status: 'completed' },
    { type: 'mcp_tool_call', server: 'docs', tool: 'find_tests', arguments: { words: ['tests'] }, result: { content: [{ type: 'text', text: 'two tests' }] }, error: { message: 'no guests' }, status: 'failed' },
    { type: 'web_search', query: 'best tests', action: { type: 'search', queries: ['more tests'] } }, { type: 'error', message: 'It has lost' }, { type: 'collab_tool_call', prompt: 'Do tests', agents_states: { t1: { status: 'completed', message: 'All tests' } } },
  ]
  for (const item of items) assert.deepEqual(crossing([updated(item)], LETTERS), [updated(item)])
  for (const [type, field] of [['agent_message', 'text'], ['reasoning', 'text'], ['command_execution', 'aggregated_output']]) for (let at = 0; at <= STORED.length; at++) {
    const [{ item }] = crossing([updated({ type, status: 'in_progress', [field]: `so ${STORED.slice(0, at)}` })], [STORED])
    assert.deepEqual(item, { id: 'item_1', type, status: 'in_progress', [field]: at < STORED.length ? 'so ' : 'so [redacted]' })
  }
})

const live = (type, more) => ({ type: 'stream_event', event: { type, index: 0, ...more } })
const begins = live('content_block_start', { content_block: { type: 'text', text: '' } })
const says = text => live('content_block_delta', { delta: { type: 'text_delta', text } })
const textOf = messages => messages.map(({ event }) => event.delta?.text ?? '').join('')

test('live text of a lent run is hidden in what stands before it, not piece by piece', () => {
  const said = 'The risk-assessment-for-next-week is here'
  for (let at = 0; at <= said.length; at++) assert.equal(textOf(crossing([begins, says(said.slice(0, at)), says(said.slice(at)), live('content_block_stop')], [STORED])), said)
})

test('a block that begins in the place of an open one sends the end of that one first', () => {
  const shown = crossing([begins, says('So made-up'), begins, says('Next')], [STORED])
  assert.deepEqual(shown.map(({ event }) => event.delta?.text ?? event.type), ['content_block_start', 'So ', 'made-up', 'content_block_start', 'Next'])
})

test('the end of live text is hidden in every field of its line', () => {
  const [, , last] = crossing([begins, { ...says('So made-up'), session_id: `of ${STORED}` }], [STORED])
  assert.deepEqual(last, { ...says('made-up'), session_id: 'of [redacted]' })
})

test('the error output of a lent run arrives with its end', async () => {
  for (const end of ['made-up', `sk-${'a1B2'}`, 'Bearer ']) assert.equal((await Array.fromAsync(hiddenText([Buffer.from('so '), Buffer.from(end)], () => [STORED]))).join(''), `so ${end}`)
})
