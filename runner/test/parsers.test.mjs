import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { readJsonLines } from '../json-lines.mjs'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { homedir } from 'node:os'
import { AGENTS, buildProblem, claudeArgs, codexArgs, codexProfileOf, personalGrants, questionOf, rightsOf, runProblem } from '../agents.mjs'
import { createEnding } from '../limits.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { codexTokens } from '../tokens.mjs'
import { claudeTools } from '../tools.mjs'
import { FIXTURE_CWD, fixture } from './fake-agents.mjs'

const STREAMS = ['textDelta', 'writeDelta']
const golden = JSON.parse(readFileSync(new URL('../fixtures/events.json', import.meta.url), 'utf8'))
const names = readdirSync(new URL('../fixtures/', import.meta.url)).filter(f => f.endsWith('.jsonl')).sort()

for (const agent of ['codex', 'claude', 'grok']) test(`${agent} keeps Unicode separators in an answer`, async () => {
  const text = 'first\u2028second\u2029third'
  const answers = {
    codex: { type: 'item.completed', item: { type: 'agent_message', text } },
    claude: { type: 'assistant', message: { content: [{ type: 'text', text }] } },
    grok: { type: 'text', data: text },
  }
  const input = new PassThrough()
  const parse = AGENTS[agent].parser({ cwd: '/work' })
  const lines = []
  readJsonLines(input, line => lines.push(line))
  const done = once(input, 'end')
  const data = Buffer.from(JSON.stringify(answers[agent]) + '\r\n' + JSON.stringify({ type: 'end', stopReason: 'end_turn' }))
  for (const byte of data) input.write(Buffer.from([byte]))
  input.end()
  await done
  assert.deepEqual(lines, [JSON.stringify(answers[agent]), JSON.stringify({ type: 'end', stopReason: 'end_turn' })])
  assert.deepEqual(lines.flatMap(parse).filter(event => event.type === 'text').map(event => event.text), [text])
})

test('every recorded fixture replays to the same events as the original parsers', () => {
  assert.deepEqual(names, Object.keys(golden).sort())
  for (const name of names) {
    const parse = (name.startsWith('codex-') ? createCodexParser : createStreamParser)({ cwd: FIXTURE_CWD, now: () => 0, streams: STREAMS })
    assert.deepEqual(fixture(name.replace('.jsonl', '')).trim().split('\n').flatMap(parse), golden[name], name)
  }
  assert.deepEqual(golden['write-and-read.jsonl'].map(e => e.type), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(golden['write-and-read.jsonl'][1].label, 'Wrote note.md')
  assert.deepEqual(golden['codex-answer.jsonl'].at(-1).tokens, { total: { '': { fresh: 5269, cached: 52129, written: 0, output: 334 } } })
  assert.equal(golden['codex-write-blocked.jsonl'].at(-1).reason, 'sandbox')
  assert.deepEqual(golden['codex-reasoning.jsonl'].map(e => e.type), ['started', 'text', 'text', 'text', 'done'])
  assert.match(golden['codex-reasoning.jsonl'][1].text, /Counting text manually/)
  assert.deepEqual(golden['codex-document.jsonl'].map(e => e.type), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
})

test('a turn reports the running total of its conversation for each model, also when it was stopped', () => {
  const of = (name, model) => golden[name].flatMap(({ tokens }) => (tokens ? [Object.values(tokens.total[model])] : []))
  assert.deepEqual(of('continued.jsonl', 'claude-haiku-5-5'), [[2, 0, 2604, 4], [6, 2603, 2622, 9], [10, 5224, 2641, 20], [14, 7864, 2670, 822], [18, 10533, 3698, 826]])
  assert.deepEqual(golden['continued.jsonl'].map(({ type, tokens }) => [type, tokens.turn && Object.values(tokens.turn)]), [['done', [2, 0, 2604, 4]], ['done', [4, 2603, 18, 5]], ['done', [4, 2621, 19, 11]], ['failed', undefined], ['done', [4, 2669, 1028, 4]]])
  assert.deepEqual(of('codex-continued.jsonl', ''), [[900, 100, 0, 10], [2700, 300, 0, 30], [9000, 1000, 0, 100], [13500, 1500, 0, 150]])
  assert.deepEqual([...of('codex-answer.jsonl', ''), ...of('codex-resume.jsonl', '')], [[5269, 52129, 0, 334], [5425, 66858, 0, 374]])
})

test('Codex counts what it reads from and writes to a cache inside its input, and names the model that was asked for', () => {
  const tokens = usage => codexTokens(usage, 'gpt-6-luna').tokens.total
  assert.deepEqual(tokens({ input_tokens: 1000, cached_input_tokens: 100, cache_write_input_tokens: 50, output_tokens: 10 }), { 'gpt-6-luna': { fresh: 850, cached: 100, written: 50, output: 10 } })
  assert.deepEqual(tokens({ input_tokens: 1000, cached_input_tokens: 700, cache_write_input_tokens: 900, output_tokens: 10 }), { 'gpt-6-luna': { fresh: 0, cached: 700, written: 900, output: 10 } })
  assert.deepEqual(tokens({ input_tokens: 8, output_tokens: 2 }), { 'gpt-6-luna': { fresh: 8, cached: 0, written: 0, output: 2 } })
})

test('a program that reports no count, or one that is no count, has none', () => {
  const claude = modelUsage => createStreamParser({ cwd: FIXTURE_CWD })(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', modelUsage }))[0]
  const codex = usage => createCodexParser({ cwd: FIXTURE_CWD })(JSON.stringify({ type: 'turn.completed', usage }))[0]
  const sound = { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 1, cacheCreationInputTokens: 1 }
  const ended = [undefined, null, 'many', 7, {}, { haiku: null }, { haiku: 'many' }, { haiku: { ...sound, outputTokens: undefined } }, { haiku: { ...sound, inputTokens: -1 } }, { haiku: sound, opus: { ...sound, outputTokens: 1.5 } }].map(claude)
  for (const event of [...ended, ...[undefined, null, 'many', 7, {}, { input_tokens: 'many', output_tokens: 2 }].map(codex)]) assert.deepEqual([event.type, 'tokens' in event], ['done', false])
})

const TASK = '/home/user/.legan/tasks/task-1'
const CODEX_SESSION = '01a27d0b-9e00-7483-9b3b-68167cd22470'

test('Codex sends reasoning summaries so a long think shows progress', () => {
  for (const args of [codexArgs({ task: TASK }), codexArgs({ task: TASK, sessionId: CODEX_SESSION })]) {
    assert.equal(args[args.indexOf('model_reasoning_summary="detailed"') - 1], '-c')
  }
  const parse = createCodexParser({ cwd: FIXTURE_CWD })
  assert.deepEqual(parse(JSON.stringify({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: '' } })), [])
})

test('a file Claude Code starts writing shows as a step before any of its content has streamed', () => {
  const lines = fixture('write-streaming').trim().split('\n')
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS })
  const at = lines.findIndex(line => parse(line).some(e => e.type === 'step'))
  const streamed = lines.slice(0, at + 1).map(line => JSON.parse(line).event?.delta?.partial_json ?? '').join('')
  assert.ok(streamed.includes(`"file_path": "${FIXTURE_CWD}/note.md"`) && !streamed.includes('"content"'), streamed)
  const steps = golden['write-streaming.jsonl'].filter(e => e.type === 'step' || e.type === 'stepDone')
  assert.deepEqual(steps.map(({ type, label, detail }) => [type, label, detail]), [['step', 'Writing note.md', ''], ['stepDone', 'Wrote note.md', '3 lines']])
})

const lines = name => fixture(name).trim().split('\n')
const joined = (events, type, id) => events.filter(e => e.type === type && e.id === id).map(e => e.text).join('')
const finalWrite = name => lines(name).map(l => JSON.parse(l)).flatMap(m => m.type === 'assistant' ? m.message.content : []).find(b => b.name === 'Write').input.content

test('the streamed pieces of a reply and a written file join to exactly the final text, escapes and emoji included', () => {
  for (const name of ['write-escapes', 'write-streaming']) {
    const events = lines(name).flatMap(createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS }))
    const step = events.find(e => e.type === 'step')
    assert.equal(joined(events, 'writeDelta', step.id), finalWrite(name), name)
    for (const text of events.filter(e => e.type === 'text')) assert.equal(joined(events, 'textDelta', text.id), text.text, name)
  }
  const escapes = golden['write-escapes.jsonl']
  assert.match(joined(escapes, 'writeDelta', escapes[1].id), /"double quoted" phrase, a Windows path C:\\\\Users\\\\demo, and an emoji 🚀/)
  assert.ok(!JSON.stringify(escapes).includes(FIXTURE_CWD), 'the task folder path never reaches the server')
})

const stream = (...events) => events.map(event => JSON.stringify({ type: 'stream_event', event }))
const start = (index, content_block) => ({ type: 'content_block_start', index, content_block })
const json = (index, partial_json) => ({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } })
const said = (index, text) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })
const write = (id = 'toolu_w') => start(0, { type: 'tool_use', id, name: 'Write', input: {} })

test('an escape or an emoji split across chunks arrives whole', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const events = stream(write(), json(0, '{"file_path": "a.md", "content": "say \\'), json(0, '"hi\\'), json(0, '" \\ud83d'), json(0, '\\ude80 \\u00'), json(0, 'e9\\'), json(0, 'n"}'), { type: 'content_block_stop', index: 0 }).flatMap(parse)
  const pieces = events.filter(e => e.type === 'writeDelta').map(e => e.text)
  assert.equal(pieces.join(''), 'say "hi" 🚀 é\n')
  for (const piece of pieces) assert.ok(!/[\ud800-\udbff]$/.test(piece) && !piece.includes('\\'), piece)
})

test('pieces after the first wait 250 ms or 4 KB, and the end of a block sends the rest at once', () => {
  let clock = 0
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => clock })
  const sent = []
  const feed = (event, at) => {
    clock = at
    sent.push(...stream(event).flatMap(parse).filter(e => e.type === 'textDelta').map(e => [at, e.text]))
  }
  feed(start(0, { type: 'text', text: '' }), 0)
  feed(said(0, 'Hen'), 0)
  feed(said(0, 'ce'), 100)
  feed(said(0, ', wor'), 249)
  feed(said(0, 'ld'), 250)
  feed(said(0, 'x'.repeat(4096)), 260)
  feed(said(0, '!'), 270)
  feed({ type: 'content_block_stop', index: 0 }, 280)
  assert.deepEqual(sent.map(([at, text]) => [at, text.length]), [[0, 3], [250, 9], [260, 4096], [280, 1]])
})

test('a piece that ends in “l” holds back that letter, which can begin a key of a hub, until the next piece or the end of the block', () => {
  let clock = 0
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => clock })
  const sent = [start(0, { type: 'text', text: '' }), said(0, 'Hel'), said(0, 'lo to all'), { type: 'content_block_stop', index: 0 }].map(event => {
    clock += 250
    return stream(event).flatMap(parse).filter(e => e.type === 'textDelta').map(e => e.text).join('')
  })
  assert.deepEqual(sent, ['', 'He', 'llo to al', 'l'])
})

test('the task folder is taken out of a reply even when its path is split across chunks', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const half = FIXTURE_CWD.length >> 1
  const events = stream(start(0, { type: 'text', text: '' }), said(0, 'Saved to '), said(0, FIXTURE_CWD.slice(0, half)), said(0, FIXTURE_CWD.slice(half)), said(0, '/brief.md.'), { type: 'content_block_stop', index: 0 }).flatMap(parse)
  assert.equal(joined(events, 'textDelta', 'text-1'), 'Saved to brief.md.')
  let clock = 0
  const slow = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => clock += 300 })
  const recorded = lines('write-escapes').flatMap(slow)
  assert.equal(joined(recorded, 'textDelta', 'text-1'), recorded.find(e => e.type === 'text').text)
})

test('a server that does not list the live pieces gets the same steps and final text, and nothing else', () => {
  for (const name of ['write-escapes', 'write-streaming']) {
    const plain = lines(name).flatMap(createStreamParser({ cwd: FIXTURE_CWD, now: () => 0 }))
    const expected = golden[`${name}.jsonl`].filter(e => !e.type.endsWith('Delta')).map(({ id, ...e }) => e.type === 'text' ? e : { ...e, ...(id && { id }) })
    assert.deepEqual(plain, expected, name)
  }
})

function sendLargeWrite(parse) {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc')
  const chunk = 'a'.repeat(256)
  const [piece] = stream(json(0, chunk))
  collect()
  const before = process.memoryUsage().heapUsed
  for (let i = 0; i < 1024; i++) assert.deepEqual(parse(piece), [])
  collect()
  const held = process.memoryUsage().heapUsed - before
  assert.ok(held < 2 * 1024 * 1024, `kept ${held} bytes`)
  return chunk.repeat(1024)
}

test('a build that needs only the step keeps no copy of the file as it is written', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD })
  const [step] = stream(write(), json(0, '{"file_path":"note.md","content":"')).flatMap(parse)
  assert.equal(step.label, 'Writing note.md')
  sendLargeWrite(parse)
  const done = JSON.stringify({ type: 'result', subtype: 'success', result: 'Done.' })
  assert.deepEqual(parse(done).map(e => [e.type, e.ok]), [['stepDone', false], ['done', undefined]])
})

test('a live write keeps the chunks that precede the file name and emits them once after the step', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: ['writeDelta'], now: () => 0 })
  assert.deepEqual(stream(write(), json(0, '{"content":"')).flatMap(parse), [])
  const expected = sendLargeWrite(parse)
  const events = stream(json(0, '","file_path":"note.md"}'), { type: 'content_block_stop', index: 0 }).flatMap(parse)
  assert.deepEqual(events.map(e => e.type), ['step', 'writeDelta'])
  assert.equal(events[0].label, 'Writing note.md')
  assert.equal(events[1].text, expected)
})

test('a build without live writes reads a late file name across a split escape even when the input ends badly', () => {
  const chunks = ['{"content":"', 'body', '","file_path":"n\\u00', '6f', 'te', '.md","other":', 'broken']
  for (const streams of [[], ['textDelta']]) {
    const parse = createStreamParser({ cwd: FIXTURE_CWD, streams })
    const events = stream(write(), ...chunks.map(chunk => json(0, chunk)), { type: 'content_block_stop', index: 0 }).flatMap(parse)
    assert.deepEqual(events.map(e => [e.type, e.label]), [['step', 'Writing note.md']])
  }
})

test('a server may take live pieces of a reply or a file independently', () => {
  const input = stream(write(), json(0, '{"content":"early text","file_'), json(0, 'path":"late.md"}'), { type: 'content_block_stop', index: 0 },
    start(1, { type: 'text' }), said(1, 'words'), { type: 'content_block_stop', index: 1 })
  for (const [kind, content] of [['writeDelta', 'early text'], ['textDelta', 'words']]) {
    const events = input.flatMap(createStreamParser({ cwd: FIXTURE_CWD, streams: [kind] }))
    assert.deepEqual(events.map(e => [e.type, e.label ?? e.text]), [['step', 'Writing late.md'], [kind, content]])
  }
})

test('no written text is sent before its file has a step', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const events = stream(write(), json(0, '{"content": "early text", "file_'), json(0, 'path": "late.md"}'), { type: 'content_block_stop', index: 0 }).flatMap(parse)
  assert.deepEqual(events.map(e => [e.type, e.label ?? e.text]), [['step', 'Writing late.md'], ['writeDelta', 'early text']])
})

test('a file cut off mid-write ends as not written, never as done', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const cut = [...stream({ type: 'message_start', message: {} }, write('toolu_cut'), json(0, '{"file_path": "half.md", "content": "# Ha'), { type: 'message_start', message: {} }), JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' })]
  assert.deepEqual(cut.flatMap(parse).map(e => [e.type, e.ok]), [['step', undefined], ['writeDelta', undefined], ['stepDone', false], ['done', undefined]])
  const failed = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const events = [...stream(write('toolu_x'), json(0, '{"file_path": "x.md"')), JSON.stringify({ type: 'result', subtype: 'error_during_execution', errors: ['boom'] })].flatMap(failed)
  assert.deepEqual(events.map(e => [e.type, e.ok]), [['step', undefined], ['stepDone', false], ['failed', undefined]])
})

test('four Writes cut off by the output cap end as four unwritten steps before the run fails', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const tries = [1, 2, 3, 4].flatMap(n => stream({ type: 'message_start', message: {} }, write(`toolu_${n}`), json(0, `{"file_path": "${FIXTURE_CWD}/handbook.md", "content": "# Handbook\\n\\nPart ${n}`)))
  const events = [...tries, JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Claude reached its output token maximum.', total_cost_usd: 0.4 })].flatMap(parse)
  const brief = events.map(e => [e.type, e.label ?? e.text ?? e.ok ?? e.error])
  assert.deepEqual(brief.filter(([type]) => type === 'step'), [1, 2, 3, 4].map(() => ['step', 'Writing handbook.md']))
  assert.deepEqual(brief.slice(-5), [['stepDone', false], ['stepDone', false], ['stepDone', false], ['stepDone', false], ['failed', 'Claude reached its output token maximum.']])
  assert.deepEqual(events.filter(e => e.type === 'stepDone').map(e => e.id), ['toolu_1', 'toolu_2', 'toolu_3', 'toolu_4'])
  assert.equal(events.at(-1).costUsd, 0.4)
})

test('a Write whose streamed input is broken JSON ends as a failed step, and the run still ends with its own result', () => {
  const parse = createStreamParser({ cwd: FIXTURE_CWD, streams: STREAMS, now: () => 0 })
  const lines = [
    ...stream({ type: 'message_start', message: {} }, write('toolu_bad'), json(0, '{"file_path": "bad.md", "content": "# Bad\\q'), json(0, ']]}'), { type: 'content_block_stop', index: 0 }),
    JSON.stringify({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'toolu_bad', name: 'Write', input: { file_path: `${FIXTURE_CWD}/bad.md` } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bad', is_error: true, content: 'InputValidationError: content is missing' }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'I could not write bad.md.' }),
  ]
  const events = lines.flatMap(parse)
  assert.equal(joined(events, 'writeDelta', 'toolu_bad'), '# Badq]]}')
  assert.deepEqual(events.filter(e => e.type !== 'writeDelta').map(e => [e.type, e.ok, e.label ?? e.text]), [['step', undefined, 'Writing bad.md'], ['stepDone', false, undefined], ['done', undefined, 'I could not write bad.md.']])
})

test('a Codex that does not label its last message still gives it as the answer', () => {
  const message = (id, text, phase) => JSON.stringify({ type: 'item.completed', item: { id, type: 'agent_message', text, ...(phase && { phase }) } })
  const answer = lines => {
    const parse = createCodexParser({ cwd: FIXTURE_CWD })
    return [...lines, JSON.stringify({ type: 'turn.completed', usage: {} })].flatMap(parse).at(-1).text
  }
  assert.equal(answer([message('item_0', 'I will look first.'), message('item_1', 'The answer is 42.')]), 'The answer is 42.')
  assert.equal(answer([message('item_0', 'I will look first.', 'commentary'), message('item_1', 'The answer is 42.', 'final_answer')]), 'The answer is 42.')
  assert.equal(answer([message('item_0', 'I will look first.', 'commentary')]), '')
})

test('Claude Code never gets a shell', () => {
  const claude = claudeArgs({ model: 'haiku', sessionId: 'session-42' })
  assert.ok(claude.includes('--include-partial-messages'))
  assert.doesNotMatch(claude[claude.indexOf('--tools') + 1], /Bash/)
  assert.equal(claude[claude.indexOf('--setting-sources') + 1], 'user')
  assert.deepEqual(claude.slice(claude.indexOf('--resume'), claude.indexOf('--resume') + 2), ['--resume', 'session-42'])
  assert.ok(!claude.some(a => /danger|bypass/.test(a)))
})

const TOOLS_OF_LEGAN = claudeTools({ allow: ['mcp__legan__read_record'], file: '/made-up/run/tools.json' }, { env: {} })
const closedClaude = [undefined, 'session-42'].map(sessionId => claudeArgs({ sessionId, tools: TOOLS_OF_LEGAN, closed: true }))
const closedCodex = [undefined, CODEX_SESSION].map(sessionId => codexArgs({ sessionId, closed: true, task: TASK, servers: [] }))
const flagOf = (args, flag) => args[args.indexOf(flag) + 1]

test('a closed run has no web, shell or network tool, first time and resumed', () => {
  for (const args of closedClaude) {
    assert.deepEqual(flagOf(args, '--tools').split(','), ['Read', 'Glob', 'Grep', 'TodoWrite'])
    assert.deepEqual(flagOf(args, '--allowedTools').split(' '), ['Read', 'Glob', 'Grep', 'TodoWrite', 'mcp__legan__read_record'])
  }
  for (const args of closedCodex) {
    for (const wanted of ['web_search="disabled"', `permissions.${codexProfileOf(args)}.network.enabled=false`, 'features.browser_use=false', 'features.browser_use_external=false']) assert.ok(args.includes(wanted), wanted)
    assert.ok(!args.join(' ').includes('"write"'))
  }
})

test('a run without the web gets no web tool from either program, first time and resumed', () => {
  for (const sessionId of [undefined, CODEX_SESSION]) {
    const claude = claudeArgs({ sessionId, web: false, tools: TOOLS_OF_LEGAN })
    assert.deepEqual(flagOf(claude, '--tools').split(','), ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'TodoWrite'])
    assert.doesNotMatch(flagOf(claude, '--allowedTools'), /Web/)
    assert.equal(JSON.parse(flagOf(claude, '--settings')).disableAllHooks, true)
    assert.ok(claude.includes('--strict-mcp-config') && claude.includes('--disable-slash-commands'))
    assert.match(flagOf(claudeArgs({ sessionId }), '--tools'), /WebSearch,WebFetch/)
    const codex = codexArgs({ sessionId, web: false, task: TASK, servers: [] })
    for (const wanted of ['web_search="disabled"', `permissions.${codexProfileOf(codex)}.network.enabled=false`, 'features.browser_use=false', 'features.browser_use_external=false']) assert.ok(codex.includes(wanted), wanted)
    assert.match(codex.join(' '), new RegExp(`"${TASK}"="write"`))
    assert.ok(!codexArgs({ sessionId, task: TASK, servers: [] }).includes('web_search="disabled"'))
  }
})

test('a chat turn gets Legan’s own tools and no file or web tool, keeps no conversation on the computer, and works only with Claude Code', () => {
  const chat = claudeArgs({ chat: true, tools: TOOLS_OF_LEGAN })
  assert.equal(flagOf(chat, '--tools'), '')
  assert.equal(flagOf(chat, '--allowedTools'), 'mcp__legan__read_record')
  assert.equal(flagOf(claudeArgs({ chat: true }), '--allowedTools'), '')
  assert.ok(chat.includes('--no-session-persistence'))
  for (const other of [{}, { web: false }, { closed: true }]) assert.ok(!claudeArgs(other).includes('--no-session-persistence'))
  assert.match(runProblem({ agent: 'codex', version: '0.139.0', chat: true }), /Choose Claude Code/)
})

test('the web opens only when the server says so, and a server from before modes keeps today’s tools', () => {
  const said = [{}, { mode: 'work', web: true }, { mode: 'outside', web: true }, { mode: 'outside', web: false }, { mode: 'outside' }, { mode: 'chat', web: true }, { mode: 'later' }]
  assert.deepEqual(said.map(spec => rightsOf(spec).web), [true, true, true, false, false, false, false])
})

test('a closed run can’t reach the person’s own MCP servers, apps, hooks or skills', () => {
  for (const args of closedClaude) {
    assert.ok(args.includes('--strict-mcp-config') && args.includes('--disable-slash-commands'))
    assert.equal(flagOf(args, '--mcp-config'), '/made-up/run/tools.json')
    assert.equal(JSON.parse(flagOf(args, '--settings')).disableAllHooks, true)
  }
  for (const args of closedCodex) for (const wanted of ['--ignore-rules', ...codexAlone(args)]) assert.ok(args.includes(wanted), wanted)
})

const codexAlone = args => ['approval_policy="never"', `permissions.${codexProfileOf(args)}.network.enabled=false`, 'shell_environment_policy.inherit="core"', 'project_doc_max_bytes=0', 'features.apps=false', 'features.plugins=false', 'features.hooks=false', 'features.memories=false', 'notify=[]']
const UNTRUSTED = `projects={"${TASK}"={"trust_level"="untrusted"}}`
const EXTRA = process.platform === 'darwin' ? ',"/private/tmp"="deny","/private/var/tmp"="deny"' : ''
const SYSTEM = ['/usr', '/opt', '/nix', '/System/Library/Perl'].filter(path => existsSync(path)).map(path => `"${path}"="read",`).join('')

test('each Codex start selects its own settings', () => {
  const seen = new Set(['legan_document'])
  for (const closed of [false, true]) for (const sessionId of [undefined, CODEX_SESSION, CODEX_SESSION]) {
    const args = codexArgs({ task: TASK, closed, sessionId, servers: [] })
    const name = codexProfileOf(args)
    assert.ok(name && !seen.has(name))
    seen.add(name)
    assert.equal(args.filter(arg => arg.startsWith('default_permissions=')).length, 1)
    assert.deepEqual(args.filter(arg => arg.startsWith('permissions.')).map(arg => arg.split('=')[0]), [`permissions.${name}.filesystem`, `permissions.${name}.network.enabled`])
  }
})

test('every Codex run is held inside its folder, first time and resumed', () => {
  const reads = ['/home/user/.nvm/lib/node_modules/@openai']
  for (const sessionId of [undefined, CODEX_SESSION]) for (const closed of [false, true]) {
    const args = codexArgs({ sessionId, closed, model: 'gpt-6.3-astra', task: TASK, reads, servers: ['notes', 'my "own"'] })
    assert.deepEqual(args.slice(0, 4), ['exec', '-C', TASK, sessionId ? 'resume' : '--json'])
    if (sessionId) assert.deepEqual(codexArgs({ sessionId, closed, task: TASK, fork: true }).slice(0, 4), ['exec', '-C', TASK, 'fork'])
    assert.deepEqual(args.slice(-4), sessionId ? ['-m', 'gpt-6.3-astra', sessionId, '-'] : [args.at(-4), '-m', 'gpt-6.3-astra', '-'])
    for (const wanted of ['--ignore-rules', UNTRUSTED, ...codexAlone(args), 'mcp_servers={"notes"={enabled=false},"my \\"own\\""={enabled=false}}']) assert.ok(args.includes(wanted), wanted)
    const own = closed ? `"${TASK}"="read"` : `":tmpdir"="write","${TASK}"="write"`
    assert.ok(args.includes(`permissions.${codexProfileOf(args)}.filesystem={":minimal"="read",${SYSTEM}"${reads[0]}"="read",${own}${EXTRA}}`), args.join(' '))
    assert.equal(args.includes('web_search="disabled"'), closed)
    assert.ok(!args.some(a => /danger|bypass|sandbox_mode|--sandbox|--ignore-user-config|workspace_roots/.test(a)), 'an older sandbox setting would switch the profile off')
  }
})

test('without the names of the person’s tool servers, Codex runs without the person’s own settings', () => {
  for (const sessionId of [undefined, CODEX_SESSION]) for (const closed of [false, true]) {
    const args = codexArgs({ sessionId, closed, task: TASK })
    for (const wanted of ['--ignore-user-config', '--ignore-rules', UNTRUSTED, ...codexAlone(args)]) assert.ok(args.includes(wanted), wanted)
    assert.ok(!args.some(a => a.startsWith('mcp_servers')))
  }
  const none = codexArgs({ task: TASK, servers: [] })
  assert.ok(!none.some(a => a === '--ignore-user-config' || a.startsWith('mcp_servers')), 'with no servers there is nothing to switch off')
})

const IN_FOLDER = { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true, denyInsteadOfPrompting: true }
const KINDS = [{}, { web: false }, { web: false, tools: TOOLS_OF_LEGAN, sessionId: 'session-42' }, { chat: true, tools: TOOLS_OF_LEGAN }, { sessionId: 'session-42' }, { tools: TOOLS_OF_LEGAN }, { closed: true }, { closed: true, tools: TOOLS_OF_LEGAN, sessionId: 'session-42' }]
const WINDOWS = process.platform === 'win32'
const adding = folders => personalGrants({ permissions: { additionalDirectories: folders } })
const addsFolder = shown => `Your own Claude Code settings on this computer add the folder ${shown}, and Legan can't keep its work out of it. Remove it from ~/.claude/settings.json and start the work again.`

test('every Claude Code run is held inside its folder', () => {
  for (const kind of KINDS) {
    const plain = claudeArgs({ ...kind, grants: adding([]) })
    assert.deepEqual(JSON.parse(flagOf(plain, '--settings')).permissions, IN_FOLDER)
    assert.equal(flagOf(plain, '--setting-sources'), 'user')
  }
})

test('a folder the person added to their own Claude Code is denied to every run', { skip: WINDOWS && 'on Windows such a folder stops the run' }, () => {
  for (const kind of KINDS) {
    const added = JSON.parse(flagOf(claudeArgs({ ...kind, grants: adding(['/srv/shared', '~/notes']) }), '--settings')).permissions
    assert.deepEqual(added, { ...IN_FOLDER, deny: ['Read(//srv/shared/**)', 'Edit(//srv/shared/**)', `Read(/${homedir()}/notes/**)`, `Edit(/${homedir()}/notes/**)`] })
  }
})

test('a run starts only when its agent can be held inside its folder', () => {
  const cwd = '/home/user/.legan/tasks/task-1'
  const problem = (version, folders = [], settings) => runProblem({ agent: 'claude', version, cwd, grants: settings ? personalGrants(settings) : adding(folders) })
  const codex = version => runProblem({ agent: 'codex', version, cwd })
  const real = process.platform
  try {
    for (const [platform, oldest, before] of [['linux', '0.139.0', '0.138.9'], ['darwin', '0.156.0', '0.155.9']]) {
      Object.defineProperty(process, 'platform', { value: platform })
      assert.equal(codex(oldest), null)
      assert.equal(codex(before), `Codex ${before} is too old to be kept inside the folder of its work. Update it to ${oldest} or newer on this computer.`)
      assert.equal(codex(undefined), `Codex is too old to be kept inside the folder of its work. Update it to ${oldest} or newer on this computer.`)
      assert.equal(buildProblem({ agent: 'codex', version: oldest, commands: true }), null)
      assert.equal(buildProblem({ agent: 'codex', version: before, commands: true }).reason, 'agent_outdated')
      for (const suffix of ['-beta.1', '+build.7']) {
        assert.deepEqual([codex(`${oldest}${suffix}`), codex(`${before}${suffix}`)?.includes('too old')], [null, true])
        assert.deepEqual([problem(`2.1.319${suffix}`), problem(`2.1.10${suffix}`)?.includes('too old')], [null, true])
        assert.deepEqual([`2.1.341${suffix}`, `2.1.340${suffix}`].map(version => buildProblem({ agent: 'claude', version })?.reason ?? null), [null, 'agent_outdated'])
      }
    }
  } finally {
    Object.defineProperty(process, 'platform', { value: real })
  }
  assert.equal(problem('2.1.319'), null)
  assert.equal(problem('2.1.347', ['/srv/shared']), WINDOWS ? addsFolder('/srv/shared') : null)
  assert.equal(problem('2.1.318'), 'Claude Code 2.1.318 is too old to be kept inside the folder of its work. Update it to 2.1.319 or newer on this computer.')
  assert.equal(problem(undefined), 'Claude Code is too old to be kept inside the folder of its work. Update it to 2.1.319 or newer on this computer.')
  for (const [folders, shown] of [[['../docs'], '../docs'], [['', '../docs'], '""'], [['/'], '/'], [['/home/user/.legan/tasks'], '/home/user/.legan/tasks'], [[cwd], cwd]]) assert.equal(problem('2.1.347', folders), addsFolder(shown))
  for (const settings of [{ permissions: null }, { sandbox: null }, {}]) assert.equal(problem('2.1.347', [], settings), null)
})

test('the last LEGAN_QUESTION line is the question', () => {
  assert.equal(questionOf('Done.'), null)
  assert.equal(questionOf('I read it.\nLEGAN_QUESTION: Năm nào?\n'), 'Năm nào?')
  assert.equal(questionOf('  LEGAN_QUESTION:   '), null)
})

test('a question line that only says there is none asks nothing', () => {
  for (const none of ['none', 'None.', '(none)', '**none**', '“None”', '[n/a]', 'N/A', 'no question', 'No questions.', 'Không', 'không có.', 'Không có câu hỏi.', 'không có'.normalize('NFD')]) {
    assert.equal(questionOf(`I read it.\nLEGAN_QUESTION: ${none}`), null, none)
    assert.equal(questionOf(`LEGAN_QUESTION: Which year?\nLEGAN_QUESTION: ${none}`), 'Which year?', none)
  }
  for (const asked of ['None of the files has a year. Which one?', 'None?', 'Is “none” right?', 'Không có năm nào trong tệp. Năm nào?', 'No question of money, but which year?']) assert.equal(questionOf(`LEGAN_QUESTION: ${asked}`), asked)
})

test('the line that asks nothing is not in what the agent said at the end, and the rest stays as it is', () => {
  const said = text => {
    const ending = createEnding()
    ending.take({ type: 'done', text })
    return ending.outcome.text
  }
  assert.equal(said('The deck is ready.\n\nLEGAN_QUESTION: none'), 'The deck is ready.')
  assert.equal(said('The deck is ready.\n\n**LEGAN_QUESTION: None.**\n'), 'The deck is ready.')
  assert.equal(said('LEGAN_QUESTION: (none)\n\nThe deck is ready.\n\nSend it on Monday.'), 'The deck is ready.\n\nSend it on Monday.')
  assert.equal(said('LEGAN_QUESTION: none'), '')
  for (const kept of ['None of it changed.\n\nnone', 'I read it.\nLEGAN_QUESTION: Which year?\n', '  Kept as it is.\n']) assert.equal(said(kept), kept)
})

test('a suggestion shows while it is being written, then says what was suggested, and a failed one is not shown as done', () => {
  const parse = createStreamParser({ cwd: '/work' })
  const lines = [
    { type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 's1', name: 'mcp__legan__suggest_text' } } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 's1', name: 'mcp__legan__suggest_text', input: { key: 'REQ-1', text: 'secret text' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's1' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'mcp__legan__read_record', input: { key: 'BP-2' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', is_error: true }] } },
  ].flatMap(line => parse(JSON.stringify(line)))
  assert.deepEqual(lines, [
    { type: 'step', id: 's1', tool: 'mcp__legan__suggest_text', label: 'Writing a suggestion', detail: '' },
    { type: 'stepDone', id: 's1', ok: true, label: 'Suggested changes to REQ-1', detail: '' },
    { type: 'step', id: 'r1', tool: 'mcp__legan__read_record', label: 'Read BP-2', detail: '' },
    { type: 'stepDone', id: 'r1', ok: false },
  ])
})

for (const [name, input, label] of [
  ['mcp__legan__suggest_text', { key: 'REQ-1' }, 'Suggested changes to REQ-1'],
  ['mcp__legan__suggest_text', {}, 'Suggested changes to '],
  ['mcp__legan__suggest_record', {}, 'Suggested “”'],
  ['mcp__legan__suggest_record', { title: 'private ' + 'a'.repeat(80) }, 'Suggested “[redacted] ' + 'a'.repeat(48) + '…”'],
]) {
  test(`${name} keeps the same label on success and failure ${Object.keys(input).length ? 'after redaction and shortening' : 'without a name'}`, () => {
    for (const ok of [true, false]) {
      const parse = createStreamParser({ cwd: '/work', secrets: ['private'] })
      const block = { type: 'tool_use', id: 's', name }
      parse(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: block } }))
      parse(JSON.stringify({ type: 'assistant', message: { content: [{ ...block, input }] } }))
      const ended = parse(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's', is_error: !ok }] } }))
      assert.deepEqual(ended, [{ type: 'stepDone', id: 's', ok, label, detail: '' }])
    }
  })
}
