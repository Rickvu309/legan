import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createGrokParser } from '../grok-json.mjs'
import { grokPrompt } from '../grok-prompt.mjs'
import { createEnding } from '../limits.mjs'
import { conversationGone, isHiddenPiece } from '../stream-json.mjs'
import { FIXTURE_CWD } from './fake-agents.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const SESSION = '70052d2a-a5eb-4681-9f1c-3d1e605a4175'
const USAGE = { input_tokens: 60, cache_read_input_tokens: 40, cache_creation_input_tokens: 0, output_tokens: 20, reasoning_tokens: 5, total_tokens: 120 }
const MODELS = { 'grok-one': { inputTokens: 60, outputTokens: 20, cacheReadInputTokens: 40, cacheCreationInputTokens: 0, modelCalls: 1 } }
const COUNTS = { fresh: 60, cached: 40, written: 0, output: 20 }
const commands = { type: 'available_commands', tools: ['read_file'], commands: ['compact'] }
const text = data => ({ type: 'text', data })
const thought = data => ({ type: 'thought', data })
const call = (id, toolName, rawInput = {}) => ({ type: 'tool_call', toolCallId: id, title: toolName, status: 'pending', toolName, rawInput, content: [], locations: [] })
const update = (id, status = null, content = []) => ({ type: 'tool_call_update', toolCallId: id, status, content, rawOutput: null, locations: [] })
const end = (stopReason = 'end_turn', more) => ({ type: 'end', stopReason, sessionId: SESSION, requestId: 'r', cwd: FIXTURE_CWD, usage: USAGE, num_turns: 1, modelUsage: MODELS, ...more })
const parser = options => createGrokParser({ cwd: FIXTURE_CWD, sessionId: SESSION, now: () => 0, streams: ['textDelta', 'writeDelta'], ...options })
const reads = (lines, options) => {
  const parse = parser(options)
  return lines.flatMap(line => parse(typeof line === 'string' ? line : JSON.stringify(line)))
}
const last = (...args) => reads(...args).at(-1)

test('a reply streams in pieces and comes once more as a whole, and the run starts with the id the runner gave', () => {
  let at = 0
  const events = reads([commands, commands, text('Go'), text('od '), text('there.'), { type: 'usage', usage: USAGE }, end()], { now: () => (at += 300) })
  assert.deepEqual(events, [
    { type: 'started', sessionId: SESSION },
    { type: 'textDelta', id: 'text-1', text: 'Go' }, { type: 'textDelta', id: 'text-1', text: 'od ' }, { type: 'textDelta', id: 'text-1', text: 'there.' },
    { type: 'text', id: 'text-1', text: 'Good there.' },
    { type: 'done', text: 'Good there.', costUsd: undefined, tokens: { total: { 'grok-one': COUNTS }, turn: COUNTS } },
  ])
  assert.ok(events.filter(({ type }) => type === 'textDelta').every(isHiddenPiece))
})

test('a server that takes no live pieces gets the whole text only', () => {
  assert.deepEqual(reads([text('One '), text('two.'), end()], { streams: [] }).map(({ type, id, text: said }) => [type, id, said]), [['started', undefined, undefined], ['text', undefined, 'One two.'], ['done', undefined, 'One two.']])
})

test('what it thinks comes as one text when the thinking ends', () => {
  const events = reads([thought('Let me '), thought('think.'), text('Hi'), thought(' '), end()], { streams: [] })
  assert.deepEqual(events.slice(1, 3), [{ type: 'text', text: 'Let me think.' }, { type: 'text', text: 'Hi' }])
  assert.equal(events.length, 4)
  assert.equal(events.at(-1).text, 'Hi')
})

test('each call is a step under the name the pages know, with one id from its start to its end', () => {
  const calls = [
    ['read_file', { target_file: 'inputs/brief.md' }, 'Read', 'Read inputs/brief.md', ''],
    ['write', { file_path: `${FIXTURE_CWD}/note.md`, content: 'a\nb\n' }, 'Write', 'Wrote note.md', '2 lines'],
    ['search_replace', { file_path: 'note.md', old_string: 'a', new_string: 'c' }, 'Edit', 'Edited note.md', ''],
    ['list_dir', { target_directory: 'inputs' }, 'Glob', 'Looked for files', 'in inputs'],
    ['list_dir', { target_directory: '.' }, 'Glob', 'Looked for files', ''],
    ['grep', { pattern: 'total', glob: '*.md' }, 'Grep', 'Searched files for “total”', '*.md'],
    ['web_search', { query: 'rates' }, 'WebSearch', 'Searched the web for “rates”', ''],
    ['use_tool', { tool_name: 'legan__airdesign_execute', tool_input: { code: 'x' } }, 'mcp__legan__airdesign_execute', 'Worked on the slides', ''],
    ['something_new', {}, 'something_new', 'Used something_new', ''],
  ]
  for (const [name, input, tool, label, detail] of calls) {
    assert.deepEqual(reads([call('c1', name, input), update('c1'), update('c1', 'completed')]).slice(1), [{ type: 'step', id: 'c1', tool, label, detail }, { type: 'stepDone', id: 'c1', ok: true }], name)
  }
})

test('a refused or failed call ends as not done, and one still open when the run ends does too', () => {
  const events = reads([call('c1', 'read_file', { target_file: '../x' }), update('c1', 'failed', [{ type: 'content', content: { type: 'text', text: 'Hook denied: no.' } }]), call('c2', 'grep', { pattern: 'x' }), text('Done.'), end()])
  assert.deepEqual(events.filter(({ type }) => type === 'stepDone'), [{ type: 'stepDone', id: 'c1', ok: false }, { type: 'stepDone', id: 'c2', ok: false }])
})

test('a text before a call is whole before the step begins, and the last text is the answer', () => {
  const events = reads([text('I will write it.'), call('c1', 'write', { file_path: 'note.md', content: 'x' }), update('c1', 'completed'), text('Wrote it.'), end()], { streams: [] })
  assert.deepEqual(events.map(({ type }) => type), ['started', 'text', 'step', 'stepDone', 'text', 'done'])
  assert.equal(events.at(-1).text, 'Wrote it.')
  const silent = last([text('I will write it.'), call('c1', 'write', { file_path: 'note.md', content: 'x' }), update('c1', 'completed'), end()])
  assert.deepEqual([silent.type, silent.text], ['done', 'I will write it.'])
})

test('the plan is shown once for each change, and writing it is no step', () => {
  const plan = status => ({ type: 'plan', entries: [{ content: 'Read', priority: 'medium', status }, { content: 'Write', priority: 'medium', status: 'pending' }] })
  const events = reads([call('c1', 'todo_write', { todos: [] }), update('c1'), update('c1', 'completed'), plan('in_progress'), text('ok'), plan('in_progress'), plan('completed'), end()], { streams: [] })
  assert.deepEqual(events.map(({ type }) => type), ['started', 'plan', 'plan', 'text', 'done'])
  assert.deepEqual(events[1].items, [{ text: 'Read', state: 'inProgress' }, { text: 'Write', state: 'pending' }])
})

test('the task folder leaves no text, thought, label or reason', () => {
  const events = reads([thought(`In ${FIXTURE_CWD}/a.md`), text(`Saved ${FIXTURE_CWD.slice(0, 20)}`), text(`${FIXTURE_CWD.slice(20)}/note.md.`), call('c1', 'read_file', { target_file: `${FIXTURE_CWD}/a.md` }), { type: 'error', message: `Lost ${FIXTURE_CWD}/a.md` }])
  assert.ok(!JSON.stringify(events).includes(FIXTURE_CWD), JSON.stringify(events))
  assert.equal(events.at(-1).type, 'failed')
})

test('a cost is given only when the program names one', () => {
  assert.equal(last([text('ok'), end('end_turn', { total_cost_usd: 0.02 })]).costUsd, 0.02)
  assert.equal(last([text('ok'), end()]).costUsd, undefined)
  assert.deepEqual(last([text('ok'), end('end_turn', { modelUsage: undefined })]).tokens, undefined)
})

test('when the counts per model are all zero and the answer names a total, the total stands', () => {
  const NONE = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, modelCalls: 0 }
  const counted = (more, options) => last([text('ok'), end('end_turn', more)], options).tokens
  assert.deepEqual(counted({ modelUsage: { 'grok-one': NONE } }), { total: { 'grok-one': COUNTS }, turn: COUNTS })
  assert.deepEqual(counted({ modelUsage: { 'grok-one': NONE, 'grok-two': NONE } }, { model: 'grok-two' }), { total: { 'grok-two': COUNTS }, turn: COUNTS })
  assert.deepEqual(counted({ modelUsage: { 'grok-one': NONE }, usage: { ...USAGE, output_tokens: 0 } }), { total: { 'grok-one': { ...COUNTS, output: 0 } } })
  assert.deepEqual(counted({ modelUsage: { ...MODELS, 'grok-two': NONE } }).total['grok-two'], { fresh: 0, cached: 0, written: 0, output: 0 })
  assert.deepEqual(counted({ modelUsage: { 'grok-one': NONE }, usage: {} }).total, { 'grok-one': { fresh: 0, cached: 0, written: 0, output: 0 } })
  assert.deepEqual(last([text('Half'), end('refusal', { modelUsage: { 'grok-one': NONE } })]).tokens.total, { 'grok-one': COUNTS })
})

test('every end other than the end of a turn is a failure with a sentence, also when the program exits well', () => {
  for (const [reason, said] of [['cancelled', /stopped before it finished/], ['max_tokens', /got too long/], ['max_turn_requests', /steps/], ['refusal', /declined/], ['something_new', /for a reason Legan doesn’t know/]]) {
    const failed = last([text('Half'), end(reason)])
    assert.equal(failed.type, 'failed', reason)
    assert.match(failed.error, said)
    assert.deepEqual(failed.tokens.total, { 'grok-one': COUNTS })
  }
  assert.match(last([text('Half'), end('hook_stopped', { error: 'Agent stopped by a rule' })]).error, /an error that Legan doesn’t know/)
})

test('a turn that ends without a word is a failure', () => {
  for (const lines of [[end()], [text(' \n'), end()], [thought('Hm.'), end()]]) {
    const failed = last(lines)
    assert.deepEqual([failed.type, failed.error], ['failed', 'Grok Build ended without an answer. Try again.'])
  }
})

test('an error that Legan does not know is told in Legan’s own words, is no start, and leaves the words of the program to the log', () => {
  const wrapped = (message, http_status) => ({ type: 'error', message: `Internal error: ${JSON.stringify({ message, http_status }, null, 2)}` })
  const told = (message, options) => {
    const parse = parser(options)
    const [{ type, error }, ...more] = parse(JSON.stringify(message))
    assert.deepEqual([type, more], ['failed', []])
    return [error, parse.trouble()]
  }
  const [unknown, own] = told({ type: 'error', message: 'It broke.' })
  assert.match(unknown, /^Grok Build stopped with an error that Legan doesn’t know\. .* Start the work again\./)
  assert.equal(own, 'It broke.')
  const boom = 'API error (status 500 Internal Server Error): boom'
  assert.match(told(wrapped(boom, 500))[0], /^Grok Build’s service had a problem/)
  assert.match(told(wrapped(boom, 503), { source: true })[0], /^The AI address had a problem/)
  assert.equal(told(wrapped(boom, 500))[1], boom)
  assert.deepEqual(told(wrapped('It is not there\n\n  Model:     grok-one\n  Auth:      ApiKey', 418)), [unknown, 'It is not there'])
  assert.deepEqual(told({ type: 'error' }), [unknown, 'an error without words'])
  assert.deepEqual(told(wrapped(boom, 500), { reasonOf: () => ({ error: 'Known.' }) }), ['Known.', null])
})

test('a run counts as shut out when the limits refused each write in its own folder, and nothing else counts', UNIX, async t => {
  const root = await mkdtemp(join(tmpdir(), 'legan-shut-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const [cwd, beside] = ['.legan/one', 'beside'].map(name => join(root, name))
  for (const folder of [cwd, beside]) await mkdir(folder, { recursive: true })
  await symlink(beside, join(cwd, 'link'), 'junction')
  const said = words => [{ type: 'content', content: { type: 'text', text: words } }]
  const [RULE, HOOK, SYSTEM] = ['Tool `write` was not executed: Denied by permission policy: deny rule on edit matching "/x/**"', 'Hook denied: Legan could not check this call.', 'Tool `write` failed: IO Error: Read-only file system (os error 30)']
  const NOT_FOUND = 'The string to replace was not found in the file, use the read_file tool to see the correct string.'
  const after = (tries, before) => {
    const parse = createGrokParser({ cwd, sessionId: SESSION, before })
    for (const [at, [file_path, words, tool = 'write']] of tries.entries()) for (const line of [call(`c${at}`, tool, { file_path, content: 'x' }), update(`c${at}`, words ? 'failed' : 'completed', said(words ?? 'ok'))]) parse(JSON.stringify(line))
    return parse
  }
  const shut = (...tries) => after(tries).shutOut()
  for (const words of [RULE, HOOK, SYSTEM]) assert.equal(shut(['note.md', words]), true, words)
  assert.equal(shut([join(cwd, 'new/note.md'), RULE], ['a.md', HOOK, 'search_replace']), true)
  assert.equal(shut(['a.md', NOT_FOUND, 'search_replace']), false)
  assert.equal(shut(['a.md', 'Failed to parse arguments for tool `write`: missing field `content`']), false)
  for (const path of ['../beside/a.md', join(beside, 'a.md'), 'link/a.md', '.git/config']) assert.equal(shut([path, HOOK]), false, path)
  assert.equal(shut(['note.md', RULE], ['note.md']), false)
  assert.equal(shut(['note.md'], ['note.md', RULE]), false)
  assert.equal(after([], after([['note.md', RULE]]).soFar()).shutOut(), true)
  assert.equal(after([['note.md', RULE]], after([['note.md']]).soFar()).shutOut(), false)
})

test('a refused sign-in is known by the number in the program’s own error, and only when no step is open', () => {
  const told = message => ({ type: 'error', message })
  const inside = (http_status, message = 'x') => told(`Internal error: ${JSON.stringify({ message, http_status }, null, 2)}`)
  const refused = lines => {
    const parse = createGrokParser({ cwd: '/w', sessionId: 's' })
    for (const line of lines) parse(JSON.stringify(line))
    return parse.refused()
  }
  const step = { type: 'tool_call', toolCallId: 'c1', toolName: 'write', rawInput: {} }
  assert.deepEqual([[inside(401)], [step, inside(401)], [inside(403)], [inside('401')], [inside(500, '"http_status": 401')], [told('status 401')], [text('{"http_status": 401}')], []].map(refused), [true, false, false, false, false, false, false, false])
})

test('a reason that is known by its words travels with the failure, and gets the whole message', () => {
  const heard = []
  const failed = last([{ type: 'error', message: 'Not signed in. To authenticate, run:\n  grok login' }], { reasonOf: message => { heard.push(message); return { error: 'Sign in again.', reason: 'account_expired' } } })
  assert.deepEqual(failed, { type: 'failed', error: 'Sign in again.', reason: 'account_expired' })
  assert.deepEqual(heard, ['Not signed in. To authenticate, run:\n  grok login'])
})

test('a conversation that is gone is known by its words', () => {
  const parse = parser()
  parse(JSON.stringify({ type: 'error', message: `No session found with ID: ${SESSION}. Sessions saved to the session registry weren't searched.` }))
  assert.equal(conversationGone(SESSION, parse.trouble()), true)
  assert.equal(conversationGone('70052d2a-a5eb-4681-9f1c-3d1e605a4176', parse.trouble()), false)
  const words = 'Session does not exist locally (session registry is disabled by GROK_SESSION_REGISTRY)'
  const here = parser()
  here(JSON.stringify({ type: 'error', message: words }))
  assert.deepEqual([here.trouble(), `\nwarning\nError: ${words}\n`, `It said: ${words}`].map(text => conversationGone(SESSION, text)), [true, true, false])
  assert.equal(conversationGone(null, words), false)
  const answers = parser()
  for (const event of [text(words), text(`\nNo session found with ID: ${SESSION}\n`), { type: 'error', message: 'It broke.' }]) answers(JSON.stringify(event))
  assert.equal(conversationGone(SESSION, answers.trouble()), false)
})

test('an event it does not know is passed over, and a broken line ends nothing', () => {
  const events = reads(['', '{"type":"te', 'null', '7', '[]', { type: 'auto_compact_started' }, { type: 'text' }, { type: 'tool_call' }, { type: 'plan' }, update('unknown', 'completed'), text('ok'), end()], { streams: [] })
  assert.deepEqual(events.map(({ type }) => type), ['started', 'text', 'done'])
})

test('only the first end counts', () => {
  const ending = createEnding()
  for (const event of reads([text('ok'), end(), { type: 'error', message: 'late' }])) ending.take(event)
  assert.equal(ending.outcome.type, 'done')
})

test('the web counts as used after a search, as unused only when every call was seen, and otherwise nothing is said', () => {
  const says = lines => {
    const parse = parser()
    for (const line of lines) parse(typeof line === 'string' ? line : JSON.stringify(line))
    return parse.usedWeb()
  }
  const read = call('c1', 'read_file', { target_file: 'a' })
  assert.equal(says([read, call('c2', 'web_search', { query: 'x' })]), true)
  assert.equal(says([call('c2', 'web_fetch', { url: 'x' }), end()]), true)
  assert.equal(says([read, call('c2', 'use_tool', { tool_name: 'legan__airdesign_execute' }), text('ok'), end()]), false)
  assert.equal(says([read]), undefined)
  assert.equal(says([call('c1', 'something_new'), text('ok'), end()]), undefined)
  assert.equal(says([call('c1', 'use_tool', { tool_name: 'other__fetch' }), text('ok'), end()]), undefined)
  assert.equal(says(['{"type":"tool_c', text('ok'), end()]), undefined)
})

test('text that is still held back comes out when the runner asks for the rest', () => {
  const parse = parser()
  parse(JSON.stringify(text('One ')))
  parse(JSON.stringify(text('two')))
  assert.deepEqual(parse.rest(), [{ type: 'textDelta', id: 'text-1', text: 'two' }])
})

test('a prompt opens with Legan’s own words and is otherwise the same to the reader', () => {
  for (const said of ['Write a note', '/compact', '@note.md and (@note.md)', 'a @ b', 'end@', '.@note.md', 'é@note.md', 'a@/x', 'a@.x', '']) {
    const sent = grokPrompt(said)
    assert.match(sent, /^Here is what Legan asks/)
    assert.ok(sent.replaceAll('\u2060', '').endsWith(`\n\n${said}`))
    assert.doesNotMatch(sent, /@(?!\u2060)/)
  }
})

test('an address with a letter or a digit on both sides of its sign stays as it was written', () => {
  const kept = ['a@in.txt', '1@in.txt', '.a@in.txt', '(a@in.txt)', '"a@in.txt"', 'a@in.txt first', 'last a@in.txt', 'x\ta@in.txt', 'x\na@in.txt\ny', 'a@b@in.txt', 'a@in/x.txt', 'a@in.txt:1-5', 'Ask lan@example.com.']
  for (const said of kept) assert.ok(grokPrompt(said).endsWith(`\n\n${said}`), said)
})

test('what comes back reads as it was asked, also when a line spells its characters out', () => {
  const lines = [text('Ask @\u2060minh'), call('c1', 'grep', { pattern: '@\u2060minh' }), text('Told @\u2060minh'), end()]
  for (const said of [lines, lines.map(line => JSON.stringify(line).replaceAll('\u2060', '\\u2060'))]) {
    const events = reads(said, { streams: [] })
    assert.deepEqual([events[1].text, events[2].label, events.at(-1).text], ['Ask @minh', 'Searched files for “@minh”', 'Told @minh'])
  }
})
