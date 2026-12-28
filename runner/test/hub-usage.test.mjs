import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { legan } from '../home.mjs'
import { createQuestion } from '../hub-count.mjs'
import { createUsage, readTotals } from '../hub-usage.mjs'
import { createDoor } from '../hub.mjs'
import { fixture } from './fake-agents.mjs'
import { ask, begin, listen, standInProvider } from './hub-provider.mjs'
import { eventually, sleep } from './harness.mjs'

const KEY = 'made-up-provider-key-0123456789'
const POSIX = { skip: process.platform === 'win32' }
const sse = events => events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')

const CLAUDE = [
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-made-up-1', content: [], stop_reason: null, usage: { input_tokens: 12, cache_creation_input_tokens: 300, cache_read_input_tokens: 4000, cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 0 }, output_tokens: 1, service_tier: 'standard' } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'ping' },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Xin chào "usage":{"output_tokens":9} \\ 🙂\n' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: null }, usage: { output_tokens: 40 } },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { input_tokens: null, output_tokens: 77 } },
  { type: 'message_stop' },
]
const CLAUDE_COUNT = { model: 'claude-made-up-1', fresh: 12, cached: 4000, written: 300, output: 77, counted: true }
const CLAUDE_WHOLE = { ...CLAUDE[0].message, content: [{ type: 'tool_use', id: 't1', name: 'x', input: { model: 'inner', usage: { input_tokens: 5, output_tokens: 6 } } }], usage: { ...CLAUDE[0].message.usage, output_tokens: 77 } }

const OPENAI_USAGE = { input_tokens: 1000, input_tokens_details: { cached_tokens: 900 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 1050 }
const openai = (type, usage = OPENAI_USAGE) => [
  { type: 'response.created', sequence_number: 0, response: { id: 'resp_1', object: 'response', status: 'in_progress', model: 'gpt-made-up-2', output: [], usage: null } },
  { type: 'response.output_text.delta', sequence_number: 1, delta: 'chào "response":{"usage":{"input_tokens":1,"output_tokens":1}}' },
  { sequence_number: 2, response: { id: 'resp_1', object: 'response', status: 'done', output: [{ type: 'message', content: [{ type: 'output_text', text: 'chào'.repeat(1000) }] }], model: 'gpt-made-up-2', usage }, type },
]
const wrote = tokens => ({ ...OPENAI_USAGE, input_tokens_details: { cached_tokens: 900, cache_write_tokens: tokens } })
const OPENAI_COUNT = { model: 'gpt-made-up-2', fresh: 100, cached: 900, written: 0, output: 50, counted: true }
const CHAT_USAGE = { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, prompt_tokens_details: { cached_tokens: 900 } }
const piece = (more = {}) => ({ id: 'c1', object: 'chat.completion.chunk', model: 'chat-made-up-3', choices: [{ index: 0, delta: { content: 'chào "usage":{"completion_tokens":1} [DONE]' }, finish_reason: null }], ...more })
const chat = (pieces, end = 'data: [DONE]\n\n') => pieces.map(one => `data: ${JSON.stringify(one)}\n\n`).join('') + end
const CHAT_COUNT = { model: 'chat-made-up-3', fresh: 100, cached: 900, written: 0, output: 50, counted: true }
const NOTHING = { fresh: 0, cached: 0, written: 0, output: 0, counted: false }

async function door(t, { answer, key = KEY, form = 'anthropic', usage, guest = false, models = null } = {}) {
  const provider = await standInProvider(t, answer)
  const records = []
  const lines = []
  const made = createDoor({
    admit: async () => ({ caller: { id: 'c1', name: 'Laptop', ...(guest && { guest }) }, done() {} }),
    guard: { enter: async () => ({ leave() {}, tokens: guest === 'limited' }), again: async () => null },
    accounts: () => ['anthropic', 'responses', 'chat'].map(one => ({ id: `account-${one}`, kind: 'key', label: 'Work key', form: one, address: provider.address, key, models, on: true })),
    usage: usage ?? { begin: () => null, add: record => { delete record.id; records.push(record) } }, log: line => lines.push(line),
  })
  const port = await listen(made.server)
  t.after(() => made.close({ waitMs: 0 }))
  const path = { anthropic: '/v1/messages', responses: '/v1/responses', chat: '/v1/chat/completions' }[form]
  return { provider, records, lines, port, path, made }
}

async function counted(t, { body, headers = {}, form, path, asked = '{"model":"asked-for"}', sent = {}, answer, ...rest }) {
  const bytes = Buffer.from(body ?? '')
  const made = await door(t, { form, answer: answer ?? ((_, res) => res.writeHead(200, headers).end(bytes)), ...rest })
  const got = await ask(made.port, { path: path ?? made.path, body: asked, headers: sent })
  if (body !== undefined) assert.ok(got.body.equals(bytes), 'the caller gets the bytes of the provider')
  await eventually(() => made.lines.length === 1)
  return made.records
}

const facts = ({ model, fresh, cached, written, output, counted: yes }) => ({ model, fresh, cached, written, output, counted: yes })

const SHAPES = {
  'Anthropic, streamed': ['anthropic', sse(CLAUDE), CLAUDE_COUNT],
  'Anthropic, streamed with CRLF': ['anthropic', sse(CLAUDE).replaceAll('\n', '\r\n'), CLAUDE_COUNT],
  'Anthropic, whole': ['anthropic', JSON.stringify(CLAUDE_WHOLE, null, 2), CLAUDE_COUNT],
  'Anthropic, streamed, with the input only at the end': ['anthropic', sse([CLAUDE[0], { type: 'message_delta', delta: {}, usage: { input_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 6, output_tokens: 7 } }, { type: 'message_stop' }]), { ...CLAUDE_COUNT, fresh: 20, cached: 5, written: 6, output: 7 }],
  'Responses, streamed': ['responses', sse(openai('response.completed')), OPENAI_COUNT],
  'Responses, incomplete': ['responses', sse(openai('response.incomplete')), OPENAI_COUNT],
  'Responses, failed with a count': ['responses', sse(openai('response.failed')), OPENAI_COUNT],
  'Responses, failed without a count': ['responses', sse(openai('response.failed', null)), { ...NOTHING, model: 'gpt-made-up-2' }],
  'Responses, whole': ['responses', JSON.stringify(openai('x')[2].response), OPENAI_COUNT],
  'Responses, without cached input': ['responses', JSON.stringify({ usage: { input_tokens: 3, output_tokens: 4 } }), { ...NOTHING, model: 'asked-for', fresh: 3, output: 4, counted: true }],
  'Responses, streamed, with cache writes': ['responses', sse(openai('response.completed', wrote(60))), { ...OPENAI_COUNT, fresh: 40, written: 60 }],
  'Responses, whole, with cache writes': ['responses', JSON.stringify(openai('x', wrote(100))[2].response), { ...OPENAI_COUNT, fresh: 0, written: 100 }],
  'cached input and cache writes above the whole input': ['responses', JSON.stringify({ usage: wrote(101) }), { ...NOTHING, model: 'asked-for' }],
  'cache writes below zero': ['responses', JSON.stringify({ usage: wrote(-1) }), { ...NOTHING, model: 'asked-for' }],
  'chat, streamed with its count asked for': ['chat', chat([piece({ usage: null }), piece({ usage: null }), piece({ choices: [], usage: CHAT_USAGE })]), CHAT_COUNT],
  'chat, whole': ['chat', JSON.stringify(piece({ object: 'chat.completion', usage: CHAT_USAGE })), CHAT_COUNT],
  'chat, without cached input': ['chat', chat([piece({ usage: { prompt_tokens: 3, completion_tokens: 4 } })]), { ...CHAT_COUNT, fresh: 3, cached: 0, output: 4 }],
  'chat, streamed without a count': ['chat', chat([piece(), piece()]), { ...NOTHING, model: 'chat-made-up-3' }],
  'chat, cut before its end': ['chat', chat([piece({ usage: CHAT_USAGE })], ''), { ...NOTHING, model: 'chat-made-up-3' }],
  'a provider that sends no count': ['anthropic', sse(CLAUDE.map(event => ({ ...event, usage: undefined }))), { ...NOTHING, model: 'claude-made-up-1' }],
  'cached input above the whole input': ['responses', JSON.stringify({ usage: { ...OPENAI_USAGE, input_tokens: 1 } }), { ...NOTHING, model: 'asked-for' }],
  'numbers that are no counts': ['anthropic', JSON.stringify({ usage: { input_tokens: -1, output_tokens: 1e300 } }), { ...NOTHING, model: 'asked-for' }],
  'broken JSON': ['anthropic', sse(CLAUDE).replace('"message_start",', '"message_start",{'), { ...NOTHING, model: 'asked-for' }],
  'no JSON at all': ['anthropic', '<html>hello</html>', { ...NOTHING, model: 'asked-for' }],
  'an empty answer': ['anthropic', '', { ...NOTHING, model: 'asked-for' }],
}

for (const [what, [form, body, count]] of Object.entries(SHAPES)) {
  test(`the count of an answer: ${what}`, async t => {
    const records = await counted(t, { form, body })
    assert.deepEqual(records.map(facts), [count])
    assert.deepEqual([records[0].caller, records[0].account, records[0].kind, records[0].result], ['c1', `account-${form}`, null, 'done'])
  })
}

const RECORDED = {
  'streamed, with thinking and a tool': ['hub-answer-streamed', 'sse', { model: 'made_up_model', fresh: 2, cached: 0, written: 7920, output: 284, counted: true }],
  whole: ['hub-answer-whole', 'json', { model: 'made_up_model', fresh: 138, cached: 0, written: 0, output: 6, counted: true }],
}

for (const [what, [name, kind, count]] of Object.entries(RECORDED)) {
  test(`the count of an answer in the form a provider really sent: ${what}`, async t => {
    const records = await counted(t, { body: fixture(name, kind) })
    assert.deepEqual(records.map(facts), [count])
  })
}

const LONG = 'x y '.repeat(1000)
const PICTURE = 'QUJD'.repeat(100_000)
const NUMBERS = '1,20,300\n'.repeat(1000)
const begun = (...deltas) => [CLAUDE[0], ...deltas.map(delta => ({ type: 'content_block_delta', index: 0, delta }))]
const talk = content => ({ model: 'mmmm', messages: [{ role: 'user', content }] })
const choice = (kind, said) => ({ ...piece(), choices: [{ index: 0, [kind]: said }, { index: 1, [kind]: { content: 'x'.repeat(40) } }] })
const said = { role: 'assistant', content: LONG, reasoning_content: 'x'.repeat(400), tool_calls: [{ index: 0, id: 't1', function: { name: 'read', arguments: 'x'.repeat(80) } }] }
const thought = { reasoning: LONG, refusal: 'x'.repeat(40) }
const GUESSES = {
  'chat, streamed without a count': ['chat', talk(LONG), chat([choice('delta', said)]), 1002 + 1130],
  'chat, whole without a count': ['chat', talk('x'), JSON.stringify(choice('message', said)), 3 + 1130],
  'chat, its thinking and a refusal': ['chat', talk('x'), chat([choice('delta', thought), choice('delta', thought)]), 3 + 2040],
  'chat, its thinking under two names': ['chat', talk('x'), chat([choice('delta', { ...thought, reasoning_content: 'x'.repeat(400) }), choice('delta', { reasoning: 'xx', reasoning_content: LONG })]), 3 + 2030],
  'chat, whole, its thinking under two names': ['chat', talk('x'), JSON.stringify(choice('message', { ...thought, reasoning_content: LONG })), 3 + 1020],
  'long text without a space': ['chat', talk(`${NUMBERS}${'one_word_'.repeat(1000)}`), chat([]), 4752],
  'chat, with a count for the input only': ['chat', talk(LONG), chat([piece({ usage: { prompt_tokens: 7 } })], ''), 7 + 12],
  'Anthropic, cut after its input': ['anthropic', talk('x'), sse(begun({ type: 'text_delta', text: LONG }, { type: 'thinking_delta', thinking: 'x'.repeat(400) }, { type: 'signature_delta', signature: LONG }, { type: 'input_json_delta', partial_json: 'x'.repeat(40) })), 4312 + 1110],
  'Anthropic, cut after a count in the middle': ['anthropic', talk('x'), sse(CLAUDE.slice(0, 6)), 4312 + 40],
  'Anthropic, cut, with an input of zero': ['anthropic', talk(LONG), sse([{ type: 'message_start', message: { usage: { input_tokens: 0, output_tokens: 0 } } }]), 1002],
  'Responses, cut': ['responses', { model: 'mmmm', input: LONG }, sse([openai('x')[0], { type: 'response.output_text.delta', delta: LONG }, { type: 'response.function_call_arguments.delta', delta: 'x'.repeat(40) }, { type: 'response.output_text.done', text: LONG }, { type: 'response.output_audio.delta', delta: LONG }]), 1001 + 1010],
  'Responses, whole without a count': ['responses', { model: 'mmmm', input: 'xxxx' }, JSON.stringify({ output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: LONG }] }, { arguments: 'xxxx' }] }), 2 + 1001],
  'a picture and a file, Anthropic': ['anthropic', talk([{ type: 'image', source: { type: 'base64', data: PICTURE } }, { type: 'document', source: { type: 'text', data: LONG } }]), sse([{ type: 'ping' }]), 1008],
  'a picture, a sound and a file, chat': ['chat', talk([{ type: 'image_url', image_url: { url: `data:image/png;base64,${PICTURE}` } }, { type: 'input_audio', input_audio: { data: PICTURE, format: 'wav' } }, { type: 'file', file: { file_data: PICTURE } }]), chat([]), 9],
  'a picture and a file, Responses': ['responses', { model: 'mmmm', input: [{ type: 'input_image', image_url: `data:image/png;base64,${PICTURE}` }, { type: 'input_file', file_data: PICTURE }] }, sse([openai('x')[0]]), 7],
  'text in the arguments of a tool': ['anthropic', talk([{ type: 'tool_use', id: 't1', name: 'save', input: { data: LONG } }]), sse([{ type: 'ping' }]), 1006],
  'numbers that are no counts': ['anthropic', talk('xxxx'), JSON.stringify({ usage: { input_tokens: -1, output_tokens: 1e300 } }), 3],
}

for (const [what, [form, question, body, guess]] of Object.entries(GUESSES)) {
  test(`the estimate of an answer without a count: ${what}`, async t => {
    const all = Buffer.from(body)
    for (const size of [all.length, 61]) {
      const answer = (_, res) => { for (let at = 0; at < all.length; at += size) res.write(all.subarray(at, at + size)); res.end() }
      const [one] = await counted(t, { form, asked: JSON.stringify(question), answer, guest: 'limited' })
      assert.deepEqual([one.guess, one.counted, one.fresh + one.cached + one.written + one.output], [guess, false, 0], `in pieces of ${size}`)
    }
  })
}

test('only an answer without a count is estimated, and only for a limit of tokens', async t => {
  const guesses = async options => (await counted(t, options)).map(({ guess }) => guess)
  assert.deepEqual(await guesses({ body: '{}' }), [undefined])
  assert.deepEqual(await guesses({ body: '{}', guest: true }), [undefined])
  assert.deepEqual(await guesses({ body: sse(CLAUDE), guest: 'limited' }), [undefined])
  assert.deepEqual(await guesses({ answer: (_, res) => res.writeHead(500).end(LONG), guest: 'limited' }), [])
  assert.deepEqual(await guesses({ body: '{}', asked: '{"model":"m', guest: 'limited' }), [0])
  assert.deepEqual(await guesses({ body: '{}', asked: `{ "model" : "mmmm", "content": "${'\\u4e2d'.repeat(1000)}\\"xx" }`, guest: 'limited' }), [1502])
})

test('an estimate tells a file from text in its place, wherever the kind is named', () => {
  const binary = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 197 + (i >> 5)) % 256))
  const files = [binary.toString('base64'), binary.toString('base64url'), binary.toString('base64').replace(/.{76}/g, '$&\r\n'), `data:application/pdf;base64,${binary.toString('base64')}`, '']
  const texts = [LONG, NUMBERS, 'Việt Nam '.repeat(50), '{"a":1}'.repeat(50), `${'one_word_'.repeat(14)} and more`, 'data:text/plain,hello there']
  const size = text => {
    const sizes = new Set()
    for (const source of [{ type: 'text', data: text }, { data: text, type: 'text' }]) {
      const bytes = Buffer.from(JSON.stringify(source))
      for (const step of [1, 7, 100, 127, 128, 129, bytes.length]) {
        const read = createQuestion()
        for (let at = 0; at < bytes.length; at += step) read.take(bytes.subarray(at, at + step))
        sizes.add(read.size() - 'text'.length)
      }
    }
    assert.equal(sizes.size, 1)
    return [...sizes][0]
  }
  assert.deepEqual(files.map(size), files.map(() => 0))
  assert.deepEqual(texts.map(size), texts.map(text => Buffer.byteLength(JSON.stringify(text)) - 2))
})

test('an estimate knows a file also when its signs are written as escapes, wherever the first bytes end', () => {
  const sizeOf = data => {
    const read = createQuestion()
    read.take(Buffer.from(`{"file_data":"${data}"}`))
    return read.size()
  }
  for (const sign of ['\\u002b', '\\u002B', '\\u002f', '\\u002F', '\\u003d', '\\u003D']) {
    for (let before = 118; before <= 130; before++) assert.equal(sizeOf('Q'.repeat(before) + sign.repeat(60)), 0, `${sign} after ${before}`)
    assert.equal(sizeOf(`${'QUJD'.repeat(10)}${sign}`), 0, `${sign} at the end`)
  }
  for (const other of ['\\u0020', '\\u003c', '\\u1ea1', '\\t']) assert.equal(sizeOf(other.repeat(40)), other.length * 40, other)
})

test('a question that arrives in pieces is read the same as in one', () => {
  const texts = ['plain', '', 'say "hi"\\', '\\\\"', 'chào\n', ':', '{"background":true}', 'data:', LONG]
  const nested = { background: true, previous_response_id: 'x', conversation: [':', '"'] }
  const cases = [[{ model: 'm', input: texts, nested, n: -1.5e3, yes: true }, false], [{ input: [nested], background: false, previous_response_id: null, conversation: null }, false], [[nested], false]]
  for (const [name, value] of [['background', true], ['previous_response_id', 'resp_1'], ['conversation', { id: 'c' }], ['conversation', 'c']]) cases.push([{ input: texts, [name]: value }, true], [{ [name]: value, input: texts }, true])
  const sum = value => typeof value === 'string' ? Buffer.byteLength(JSON.stringify(value)) - 2 : value && typeof value === 'object' ? Object.values(value).reduce((all, one) => all + sum(one), 0) : 0
  for (const [question, stored] of cases) {
    for (const space of [0, 2]) {
      const bytes = Buffer.from(JSON.stringify(question, null, space))
      for (const size of [1, 2, 3, 7, bytes.length]) {
        const read = createQuestion()
        for (let at = 0; at < bytes.length; at += size) read.take(bytes.subarray(at, at + size))
        assert.deepEqual([read.size(), read.stored()], [sum(question), stored], `${bytes.subarray(0, 80)} in pieces of ${size}`)
      }
    }
  }
  for (const [text, stored] of [['{"b\\u0061ckground" : true}', true], ['{"background":false,"background":true}', true], ['{"\\x":1,"input":"background"}', false], [`{"${'x'.repeat(5000)}":true}`, false]]) {
    const read = createQuestion()
    read.take(Buffer.from(text))
    assert.equal(read.stored(), stored, text.slice(0, 60))
  }
})

test('compact is counted, and models, count_tokens and errors are no requests', async t => {
  const whole = JSON.stringify(openai('x')[2].response)
  assert.deepEqual((await counted(t, { form: 'responses', path: '/v1/responses/compact', body: whole })).map(facts), [OPENAI_COUNT])
  assert.deepEqual(await counted(t, { path: '/v1/messages/count_tokens', body: '{"input_tokens":5}' }), [])
  for (const status of [401, 500]) assert.deepEqual(await counted(t, { answer: (_, res) => res.writeHead(status).end('{"usage":{"input_tokens":1,"output_tokens":1}}') }), [])
})

test('an answer cut at any byte is counted the same', async t => {
  const text = [Buffer.from(sse(CLAUDE)), Buffer.from(sse(openai('response.completed').map(event => ({ ...event, pad: undefined }))))]
  for (const [form, bytes, count] of [['anthropic', text[0], CLAUDE_COUNT], ['responses', text[1], OPENAI_COUNT]]) {
    for (const size of [1, 7, 61]) {
      const { records, port, path } = await door(t, {
        form,
        answer: async (_, res) => {
          for (let at = 0; at < bytes.length; at += size) {
            res.write(bytes.subarray(at, at + size))
            if (at % (size * 50) === 0) await new Promise(setImmediate)
          }
          res.end()
        },
      })
      const got = await ask(port, { path, body: '{}' })
      assert.ok(got.body.equals(bytes))
      await eventually(() => records.length === 1)
      assert.deepEqual(facts(records[0]), count, `${form} in pieces of ${size}`)
    }
  }
})

test('a packed answer passes as it is and is not counted', async t => {
  const body = gzipSync(sse(CLAUDE))
  assert.deepEqual((await counted(t, { body, headers: { 'content-encoding': 'gzip' } })).map(facts), [{ ...NOTHING, model: 'asked-for' }])
})

test('a count in the middle of an answer is not the whole count', async t => {
  const { records, port, path } = await door(t, { answer: async (_, res) => { res.write(sse(CLAUDE.slice(0, 6))); await sleep(50); res.destroy() } })
  await assert.rejects(ask(port, { path, body: '{}' }))
  await eventually(() => records.length === 1)
  assert.deepEqual([facts(records[0]), records[0].result], [{ ...NOTHING, model: 'claude-made-up-1' }, 'cut'])
  for (const [events, count] of [
    [CLAUDE.slice(0, 6), { ...NOTHING, model: 'claude-made-up-1' }],
    [[...CLAUDE.slice(0, 6), CLAUDE[7]], { ...CLAUDE_COUNT, output: 40 }],
    [CLAUDE.slice(0, 7), CLAUDE_COUNT],
  ]) assert.deepEqual((await counted(t, { body: sse(events) })).map(facts), [count])
})

test('a question that can’t be read doesn’t stop the count of its answer', async t => {
  assert.deepEqual((await counted(t, { asked: '{"\\x":1,"model":"asked-for"}', body: sse(CLAUDE) })).map(facts), [CLAUDE_COUNT])
})

test('an answer that names no packing in capitals is counted', async t => {
  assert.deepEqual((await counted(t, { body: sse(CLAUDE), headers: { 'content-encoding': ' Identity ' } })).map(facts), [CLAUDE_COUNT])
})

test('an answer that is cut or left before its count is not counted, and one with its count is', async t => {
  let send = sse(CLAUDE.slice(0, 4))
  let stop = res => res.destroy()
  const { records, port, path } = await door(t, { answer: async (_, res) => { res.write(send); await sleep(50); stop(res) } })
  await assert.rejects(ask(port, { path, body: '{}' }))
  await eventually(() => records.length === 1)
  assert.deepEqual([facts(records[0]), records[0].result], [{ ...NOTHING, model: 'claude-made-up-1' }, 'cut'])
  stop = () => {}
  for (const [text, count] of [[send, { ...NOTHING, model: 'claude-made-up-1' }], [sse(CLAUDE), CLAUDE_COUNT]]) {
    send = text
    const { req, answered } = begin(port, { path })
    req.end('{}')
    const res = await answered
    res.on('error', () => {})
    let got = 0
    const wanted = Buffer.byteLength(text)
    res.on('data', piece => { got += piece.length })
    try {
      await eventually(() => {
        if (got >= wanted) return true
        if (res.destroyed || res.readableEnded) throw new Error(`The response ended after ${got} of ${wanted} bytes`)
        return false
      }, `the caller to receive ${wanted} bytes before leaving`)
    } finally {
      req.destroy()
    }
    await eventually(() => records.at(-1).result === 'left' && records.at(-1).output === count.output)
    assert.deepEqual(facts(records.at(-1)), count)
    records.push({})
  }
})

test('an answer that breaks off and the same request sent again are two requests in the store, the first one not counted', async t => {
  const { home, open } = folder(t)
  const usage = await open()
  let asked = 0
  const { port, path } = await door(t, { usage, answer: async (_, res) => {
    if (++asked > 1) return res.end(sse(CLAUDE))
    res.write(sse(CLAUDE.slice(0, 4)))
    await sleep(20)
    res.destroy()
  } })
  const body = '{"model":"claude-made-up-1"}'
  await assert.rejects(ask(port, { path, body }))
  assert.equal((await ask(port, { path, body })).status, 200)
  await eventually(async () => Object.values(await days(home).catch(() => ({}))).flat()[0]?.requests === 2, 'both requests in the store')
  await usage.close()
  const { counted: _, model, ...tokens } = CLAUDE_COUNT
  const [[, rows], ...more] = Object.entries((await readTotals(home, {})).days)
  assert.deepEqual([rows.map(row => ({ ...row })), more], [[{ caller: 'c1', account: 'account-anthropic', model, kind: null, ...tokens, requests: 2, notCounted: 1 }], []])
})

test('a caller that leaves before the answer starts is no request to count', async t => {
  const { records, lines, port, path, provider } = await door(t, { answer: () => {} })
  const { req } = begin(port, { path })
  req.end('{}')
  await eventually(() => provider.requests.length === 1)
  req.destroy()
  await eventually(() => lines.length === 1)
  assert.deepEqual(records, [])
})

test('the kind of work is one the hub knows, else none, and its header goes no further', async t => {
  const { records, provider, port, path } = await door(t, { answer: (_, res) => res.end(JSON.stringify(CLAUDE_WHOLE)) })
  for (const kind of ['build', 'factory_chat', 'private words', undefined]) {
    await ask(port, { path, body: '{}', headers: kind ? { 'x-legan-work': kind } : {} })
    await eventually(() => records.length === provider.requests.length)
  }
  assert.deepEqual(records.map(({ kind }) => kind), ['build', 'factory_chat', null, null])
  for (const { headers } of provider.requests) assert.equal(headers['x-legan-work'], undefined)
})

test('names are cleaned before they are kept', async t => {
  const NAMES = [
    ['provider/model-1.5:free', 'provider/model-1.5:free'], ['qwen3:30b', 'qwen3:30b'], ['org/model', 'org/model'], ['llama3.1:70', 'llama3.1:70'],
    ['/home/someone/models/small.gguf', 'small.gguf'], ['C:\\Users\\someone\\small.gguf', 'small.gguf'], ['\\\\server\\share\\small.gguf', 'small.gguf'],
    ['192.0.2.5:8080/small', 'small'], ['made-up.example:8080/org/small', 'org/small'], ['[2001:db8::1]:8080/small', 'small'], ['192.0.2.5:8080', 'other'], ['http://192.0.2.1/model', 'other'],
    [KEY, 'other'], [`lgh_${'c'.repeat(43)}`, 'other'], [`sk-${'a'.repeat(30)}`, 'other'], [`x_sk-${'a'.repeat(30)}`, 'other'], [`xlgh_${'c'.repeat(43)}`, 'other'],
    ['a prompt with words', 'other'], ['x'.repeat(101), 'other'], ['a\u0000b', 'other'],
  ]
  for (const [index, [name, kept]] of NAMES.entries()) {
    const [record] = await counted(t, { asked: JSON.stringify({ messages: [{ model: 'inner' }], model: name }), body: '{}' })
    assert.ok(record.model === kept, `case ${index + 1} is kept as it should be`)
  }
  assert.equal((await counted(t, { asked: 'no json', body: '{}' }))[0].model, 'other')
})

test('a fault in the store never reaches the caller', async t => {
  const { port, path } = await door(t, { usage: { begin() { throw new Error('planted') }, add() { throw new Error('planted') } }, answer: (_, res) => res.end(sse(CLAUDE)) })
  for (let i = 0; i < 2; i++) assert.equal((await ask(port, { path, body: '{}' })).status, 200)
})

const at = (day, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`)
const record = (more = {}) => ({ start: at('2026-12-24'), caller: 'c1', account: 'a1', model: 'm1', kind: null, fresh: 1, cached: 2, written: 3, output: 4, counted: true, result: 'done', ...more })
const total = (requests, more = {}) => ({ caller: 'c1', account: 'a1', model: 'm1', kind: null, fresh: requests, cached: 2 * requests, written: 3 * requests, output: 4 * requests, requests, notCounted: 0, ...more })

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const usage = join(home.home, 'hub', 'usage')
  const lines = []
  let now = at('2026-12-24')
  const open = async (more = {}) => {
    const store = createUsage({ home, log: line => lines.push(line), now: () => now, saveMs: 20, ...more })
    await store.start()
    return store
  }
  return { home, usage, lines, open, today: day => { now = at(day) }, records: () => readdirSync(join(usage, 'records')).sort() }
}

async function days(home, options) {
  const { days: all } = await readTotals(home, options)
  return Object.fromEntries(Object.entries(all).map(([day, rows]) => [day, rows.map(row => ({ ...row }))]))
}

test('the name that chose the account is the name that is counted', async t => {
  const asked = '{"model":"first","model":"second"}'
  assert.deepEqual((await counted(t, { body: '{}', asked, models: ['second'] })).map(({ model }) => model), ['second'])
  assert.deepEqual((await counted(t, { body: sse(CLAUDE), asked, models: ['second'] })).map(({ model }) => model), ['claude-made-up-1'])
})

test('two hubs that count on one computer hide nothing of each other', async t => {
  const { home, open, records } = folder(t)
  const [one, two] = [await open(), await open()]
  const start = at('2026-12-24')
  const row = (caller, output) => ({ start, caller, account: 'a1', model: 'm', kind: null, fresh: 0, cached: 0, written: 0, output, counted: true, result: 'done' })
  const seen = async () => Object.fromEntries(((await readTotals(home))?.days['2026-12-24'] ?? []).map(({ caller, output, requests }) => [caller, [output, requests]]))
  const spent = store => store.spent(['c1', 'c2'], { from: '2026-12-24', to: '2026-12-24' })
  one.add(row('c1', 1))
  await eventually(async () => (await seen()).c1)
  two.add(row('c2', 10))
  await eventually(async () => (await seen()).c2)
  assert.deepEqual([await seen(), await spent(two)], [{ c1: [1, 1], c2: [10, 1] }, 11])
  one.add(row('c1', 100))
  await eventually(async () => (await seen()).c1?.[1] === 2)
  assert.deepEqual([await seen(), await spent(one)], [{ c1: [101, 2], c2: [10, 1] }, 111])
  one.add(row('c1', 1000))
  await one.close()
  two.add(row('c2', 10_000))
  await two.close()
  assert.deepEqual([await seen(), await spent(two), records()], [{ c1: [1101, 3], c2: [10_010, 2] }, 11_111, ['2026-12-24.jsonl']])
})

test('a day keeps one total for each caller, account, model and kind, and says what was not counted', async t => {
  const { home, open } = folder(t)
  assert.equal(await readTotals(home), null)
  const store = await open()
  for (const more of [{}, {}, { kind: 'build' }, { caller: 'c2' }, { start: at('2026-12-23', 23) }, { fresh: 0, cached: 0, written: 0, output: 0, counted: false, result: 'cut' }]) store.add(record(more))
  await eventually(async () => (await readTotals(home))?.days['2026-12-24'])
  await store.close()
  const { ledger } = await readTotals(home)
  assert.match(ledger, /^[\w-]{8,64}$/)
  assert.deepEqual(await days(home), {
    '2026-12-23': [total(1)],
    '2026-12-24': [total(2, { requests: 3, notCounted: 1 }), total(1, { kind: 'build' }), total(1, { caller: 'c2' })],
  })
  assert.deepEqual(Object.keys(await days(home, { from: '2026-12-24' })), ['2026-12-24'])
})

test('what the hub had written before a crash is in the totals after it, once', async t => {
  const { home, usage, open } = folder(t)
  const first = await open()
  first.add(record())
  first.add(record())
  await first.close()
  const { ledger } = await readTotals(home)
  const file = join(usage, 'records', '2026-12-24.jsonl')
  const line = readFileSync(file, 'utf8').trim().split('\n')[0]
  writeFileSync(file, `${line}\n${line}\n${line}\n${line.slice(0, 40)}`)
  const second = await open()
  assert.deepEqual(await days(home), { '2026-12-24': [total(3)] })
  second.add(record())
  await second.close()
  const third = await open()
  await third.close()
  assert.deepEqual(await days(home), { '2026-12-24': [total(4)] })
  assert.equal((await readTotals(home)).ledger, ledger)
})

test('no total goes down when records are lost, and a store that is lost starts a new ledger', async t => {
  const { home, usage, open } = folder(t)
  const first = await open()
  for (let i = 0; i < 3; i++) first.add(record())
  await first.close()
  const { ledger } = await readTotals(home)
  const file = join(usage, 'records', '2026-12-24.jsonl')
  writeFileSync(file, readFileSync(file, 'utf8').split('\n')[0] + '\n')
  const second = await open()
  second.add(record())
  await second.close()
  assert.deepEqual(await days(home), { '2026-12-24': [total(4)] })
  rmSync(usage, { recursive: true })
  const third = await open()
  third.add(record())
  await third.close()
  assert.notEqual((await readTotals(home)).ledger, ledger)
  assert.deepEqual(await days(home), { '2026-12-24': [total(1)] })
})

test('the records of the eighth day are deleted, and the totals stay', async t => {
  const { home, open, today, records } = folder(t)
  const store = await open()
  store.add(record())
  await store.close()
  today('2026-12-30')
  const seventh = await open()
  assert.deepEqual(records(), ['2026-12-24.jsonl'])
  today('2026-12-31')
  seventh.add(record({ start: at('2026-12-31') }))
  await seventh.close()
  assert.deepEqual(records(), ['2026-12-31.jsonl'])
  assert.deepEqual(await days(home), { '2026-12-24': [total(1)], '2026-12-31': [total(1)] })
})

test('a day holds 500 totals, and what finds no place is counted in one of them', async t => {
  const { home, usage, open } = folder(t)
  const store = await open()
  for (let i = 0; i < 1100; i++) store.add(record({ caller: `c${i % 40}`, account: `a${i % 3}`, model: `m${i}`, kind: 'chat' }))
  store.add(record({ caller: 'c0', account: 'a0', model: 'm0', kind: 'chat' }))
  await store.close()
  const { '2026-12-24': rows } = await days(home)
  assert.equal(rows.length, 500)
  assert.deepEqual(rows[0], total(2, { caller: 'c0', account: 'a0', model: 'm0', kind: 'chat' }))
  assert.deepEqual(rows.at(-1), total(601, { caller: 'other', account: 'other', model: 'other' }))
  const file = join(usage, 'records', '2026-12-24.jsonl')
  writeFileSync(file, readFileSync(file, 'utf8').trim().split('\n').slice(300).join('\n') + '\n')
  await (await open()).close()
  assert.deepEqual(await days(home), { '2026-12-24': rows })
})

test('at the start each number of a total only goes up', async t => {
  const { home, usage, open } = folder(t)
  const store = await open()
  for (let i = 0; i < 3; i++) store.add(record())
  await store.close()
  const file = join(usage, 'days', '2026-12-24.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  for (const [more, kept] of [
    [{ requests: 4, fresh: 1, output: 50 }, total(3, { requests: 4, output: 50 })],
    [{ requests: 2, fresh: 9, notCounted: 7 }, total(3, { fresh: 9, notCounted: 3 })],
  ]) {
    writeFileSync(file, JSON.stringify({ ...saved, totals: [{ ...saved.totals[0], ...more }] }))
    await (await open()).close()
    assert.deepEqual(await days(home), { '2026-12-24': [kept] })
  }
})

test('totals that are lost are made again under the same ledger, and records without any ledger are not sent as new', async t => {
  const { home, usage, open } = folder(t)
  const first = await open()
  first.add(record())
  await first.close()
  const { ledger } = await readTotals(home)
  rmSync(join(usage, 'days'), { recursive: true })
  await (await open()).close()
  assert.deepEqual([(await readTotals(home))?.ledger, await days(home)], [ledger, { '2026-12-24': [total(1)] }])
  rmSync(join(usage, 'ledger.json'))
  await (await open()).close()
  assert.equal((await readTotals(home)).ledger, ledger, 'the totals still name it')
  for (const name of ['days', 'ledger.json']) rmSync(join(usage, name), { recursive: true })
  writeFileSync(join(usage, 'records', 'song.jsonl'), 'x')
  const last = await open()
  assert.deepEqual(readdirSync(join(usage, 'records')), ['song.jsonl'])
  last.add(record({ caller: 'c2' }))
  await last.close()
  assert.notEqual((await readTotals(home)).ledger, ledger)
  assert.deepEqual(await days(home), { '2026-12-24': [total(1, { caller: 'c2' })] })
})

test('a folder that can’t be written stops the counting with one line, and closing still ends', async t => {
  const { home, usage, open, lines } = folder(t)
  mkdirSync(join(home.home, 'hub'), { recursive: true })
  writeFileSync(usage, 'in the way')
  const store = await open()
  for (let i = 0; i < 3; i++) {
    store.add(record())
    await sleep(40)
  }
  await store.close()
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^hub: /)
  assert.ok(!lines[0].includes(home.home))
})

test('a save that meets an open file is tried again, and one that never gets through ends within about a second', async t => {
  const { home, usage, open, lines } = folder(t)
  const codes = ['EPERM', 'EACCES', 'EBUSY']
  let left = []
  const move = async (from, to) => {
    const code = left.shift()
    if (code) throw Object.assign(new Error('planted'), { code })
    await rename(from, to)
  }
  const store = await open({ move })
  for (let i = 1; i <= 2; i++) {
    left = [...codes]
    store.add(record())
    await eventually(async () => (await readTotals(home))?.days['2026-12-24']?.[0].requests === i || lines.length, `save ${i}`)
    assert.deepEqual([lines, left], [[], []])
  }
  left = Array(10_000).fill('EPERM')
  store.add(record())
  const began = performance.now()
  await store.close()
  assert.ok(performance.now() - began < 5000)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /\(EPERM\)/)
  assert.deepEqual(readdirSync(join(usage, 'days')), ['2026-12-24.json'])
  assert.deepEqual(await days(home), { '2026-12-24': [total(2)] })
})

test('a day that another process is saving at the same moment is left alone', async t => {
  const { home, usage, open, lines } = folder(t)
  for (const theirs of ['', `.${2 ** 22 + 1}`]) mkdirSync(join(usage, 'days', `2026-12-24.json${theirs}.tmp`), { recursive: true })
  const store = await open()
  store.add(record())
  await store.close()
  assert.deepEqual([lines, await days(home)], [[], { '2026-12-24': [total(1)] }])
})

test('neither a key nor a prompt is in the store or the log, and its files are the owner’s only', POSIX, async t => {
  const { usage, open, lines: storeLines } = folder(t)
  const store = await open()
  const PROMPT = 'planted-private-prompt'
  const CALLER = `lgh_${'q'.repeat(43)}`
  const planted = `${PROMPT} ${KEY} ${CALLER}`
  const everywhere = value => JSON.parse(JSON.stringify(value), (key, item) => typeof item === 'string' && key !== 'type' ? planted : item)
  const answers = [sse(CLAUDE.map(everywhere)), JSON.stringify(everywhere(CLAUDE_WHOLE)), JSON.stringify({ [planted]: planted, usage: { [planted]: 1, input_tokens: planted, output_tokens: 3 } })]
  const { lines, port, path, provider } = await door(t, { usage: store })
  for (const body of answers) {
    provider.answer = (_, res) => res.writeHead(200, { 'x-echo': planted }).end(body)
    await ask(port, { path: `${path}?q=${encodeURIComponent(planted)}`, headers: { 'x-api-key': CALLER, 'x-legan-work': planted, 'x-legan-caller': planted }, body: JSON.stringify({ model: planted, system: planted, messages: [{ content: planted }] }) })
  }
  await eventually(() => lines.length === answers.length)
  await store.close()
  const names = readdirSync(usage, { recursive: true }).map(name => join(usage, name))
  const files = names.filter(name => statSync(name).isFile())
  assert.equal(files.length, 3)
  const text = [...files.map(name => readFileSync(name, 'utf8')), ...names, ...lines, ...storeLines].join('\n')
  for (const secret of [PROMPT, KEY, CALLER, 'Work key', '127.0.0.1']) assert.ok(!text.replaceAll(lines.join('\n'), '').includes(secret), secret)
  for (const secret of [PROMPT, KEY, CALLER]) assert.ok(!lines.join('\n').includes(secret), secret)
  assert.equal(readFileSync(join(usage, 'records', readdirSync(join(usage, 'records'))[0]), 'utf8').trim().split('\n').filter(line => 'counted' in JSON.parse(line)).length, 3)
  for (const name of names) assert.equal(statSync(name).mode & 0o777, statSync(name).isFile() ? 0o600 : 0o700, name)
})
