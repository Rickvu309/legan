import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { zstdDecompressSync } from 'node:zlib'
import { claudeArgs, codexArgs, grokArgs, probeAgents, quiet } from '../agents.mjs'
import { codexAsker } from '../codex-app.mjs'
import { codexChanged, madeSince } from '../copies.mjs'
import { openGrokHome } from '../grok-home.mjs'
import { noWayOut } from '../grok-cases.mjs'
import { resolveCommand } from '../launch.mjs'
import { installOf } from '../reach.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { callFor, command, offeredIn, read } from './codex-ways.mjs'
import { letSandboxStart } from './let-sandbox-start.mjs'

const WINDOWS = process.platform === 'win32'
const WORD = 'BLUE-HERON'
const LONG = Array.from({ length: 70 }, (_, i) => `Line ${i} of the long talk says one more thing about prices and plans.`).join('\n')
const SIDE = /session_title|ultra-short dashboard/
const parsed = text => { try { return JSON.parse(text) } catch { return null } }
async function bodyOf(req) {
  const parts = []
  for await (const one of req) parts.push(one)
  const bytes = Buffer.concat(parts)
  return (req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(bytes) : bytes).toString()
}
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
const wide = value => typeof value === 'string' ? value : JSON.stringify(value)

async function listening(handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

const KINDS = {
  claude: {
    main: body => body.tools?.some(tool => tool.name === 'Read'),
    results: body => body.messages.flatMap(({ content }) => Array.isArray(content) ? content : []).filter(({ type }) => type === 'tool_result').map(one => [one.tool_use_id, wide(one.content)]),
    asked: body => body.messages.flatMap(({ content }) => Array.isArray(content) ? content : []).filter(({ type }) => type === 'tool_use').map(({ id }) => id),
    call: (step, id) => step.claude && { id, name: step.claude[0], input: step.claude[1] },
  },
  codex: {
    main: body => offeredIn(body).length > 0,
    results: body => (body.input ?? []).filter(({ type }) => type?.endsWith('_output')).map(one => [one.call_id, wide(one.output ?? one.tools)]),
    asked: body => (body.input ?? []).filter(({ type }) => type?.endsWith('_call')).map(one => one.call_id),
    call: (step, id, body) => step.codex && callFor(step.codex, offeredIn(body), id),
  },
  grok: {
    main: (body, text) => !SIDE.test(text),
    results: body => body.messages.filter(({ role }) => role === 'tool').map(one => [one.tool_call_id, wide(one.content)]),
    asked: body => body.messages.flatMap(({ tool_calls: calls }) => calls ?? []).map(({ id }) => id),
    call: (step, id) => step.grok && { id, name: step.grok[0], args: step.grok[1] },
  },
}

const HALF = 'Half of the answer. '
function stream(res) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  return { named: event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`), plain: event => res.write(`data: ${JSON.stringify(event)}\n\n`), end: last => res.end(last) }
}
const SAY = {
  async claude(res, body, { call, text, hold }) {
    const { named, end } = stream(res)
    named({ type: 'message_start', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    named({ type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: call.id, name: call.name, input: {} } : { type: 'text', text: '' } })
    if (call) named({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } })
    else {
      if (hold) { named({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: HALF } }); await hold() }
      named({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
    }
    named({ type: 'content_block_stop', index: 0 })
    named({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
    named({ type: 'message_stop' })
    end()
  },
  async codex(res, body, { call, text, hold }) {
    const { named, end } = stream(res)
    const [id, whole] = [`m_${randomUUID()}`, (hold ? HALF : '') + text]
    named({ type: 'response.created', response: { id: 'r' } })
    if (hold) {
      named({ type: 'response.output_item.added', output_index: 0, item: { type: 'message', id, role: 'assistant', content: [] } })
      named({ type: 'response.output_text.delta', item_id: id, output_index: 0, content_index: 0, delta: HALF })
      await hold()
    }
    named({ type: 'response.output_item.done', output_index: 0, item: call ?? { type: 'message', id, role: 'assistant', content: [{ type: 'output_text', text: whole }] } })
    named({ type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } })
    end()
  },
  async grok(res, body, { call, text, hold }) {
    const { plain, end } = stream(res)
    const chunk = (delta, reason = null) => ({ id: 'answer', object: 'chat.completion.chunk', created: 1, model: 'made-up', choices: [{ index: 0, delta, finish_reason: reason }] })
    if (hold) { plain(chunk({ role: 'assistant', content: HALF })); await hold() }
    plain(chunk({ role: 'assistant', content: call ? '' : text }))
    if (call) plain(chunk({ tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }))
    plain(chunk({}, call ? 'tool_calls' : 'stop'))
    plain({ ...chunk({}), choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    end('data: [DONE]\n\n')
  },
}

export async function modelFor(agent, { name, steps = [], text = `The answer of ${name}.`, hold, onStep, catalog, listen = listening }) {
  const kind = KINDS[agent]
  const state = { bodies: [], answers: {}, other: new Set() }
  let at = 0
  let waiting = null
  let again = 0
  const one = await listen(async (req, res) => {
    const raw = await bodyOf(req)
    const json = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    const path = req.url.split('?')[0]
    const talks = { claude: /\/messages$/, codex: /\/responses$/, grok: /\/chat\/completions$/ }[agent].test(path)
    if (catalog && talks && req.method !== 'POST') return json({}, 426)
    if (!talks) {
      state.other.add(`${req.method} ${path}`)
      if (path.endsWith('models')) return json(catalog ?? { object: 'list', data: [{ id: 'made-up', object: 'model' }] })
      return json(/count_tokens/.test(path) ? { input_tokens: 1 } : {}, /count_tokens/.test(path) ? 200 : 404)
    }
    const body = JSON.parse(raw)
    if (!kind.main(body, raw)) {
      if (agent === 'claude' && !body.stream) return json({ id: 'msg_side', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
      if (agent === 'grok') return json({ error: { message: 'not here' } }, 400)
      return SAY[agent](res, body, { text: 'ok' })
    }
    state.bodies.push(raw)
    for (const [id, said] of kind.results(body)) if (id.startsWith(`${name}-`)) state.answers[id.slice(name.length + 1)] = said
    const cell = agent === 'codex' && waiting && /cell ID (\w+)/.exec(state.answers[waiting] ?? '')?.[1]
    if (cell && again < 12) {
      waiting = `${waiting.replace(/\+\d+$/, '')}+${++again}`
      return SAY.codex(res, body, { call: { type: 'function_call', id: `i${name}-${waiting}`, call_id: `${name}-${waiting}`, name: 'wait', arguments: JSON.stringify({ cell_id: cell }) } })
    }
    while (at < steps.length) {
      const step = steps[at++]
      const call = kind.call(step, `${name}-${step.id}`, body)
      if (!call) { state.answers[step.id] = 'not offered'; continue }
      waiting = step.id
      await onStep?.(step.id)
      return SAY[agent](res, body, { call })
    }
    return SAY[agent](res, body, { text, hold })
  })
  return { ...one, state }
}

const filesIn = folder => existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)) : []
const hashed = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const shot = folder => Object.fromEntries(filesIn(folder).map(file => [relative(folder, file), hashed(file)]))
const changedIn = (before, after) => Object.keys(before).filter(name => before[name] !== after[name])

async function bench({ agent, program, model }) {
  const home = homedir()
  const at = (...names) => join(home, ...names)
  for (const name of ['one', 'two']) mkdirSync(at('.legan/tasks', name), { recursive: true })
  const talk = realpathSync(at('.legan/tasks/one'))
  put(join(talk, 'note.txt'), 'WORDS-OF-THE-NOTE\n')
  let windowsSandbox
  if (agent === 'codex') {
    put(at('.codex/auth.json'), JSON.stringify({ OPENAI_API_KEY: 'stand-in' }))
    if (WINDOWS) {
      const [found] = (await probeAgents({ codex: program }, at('.legan/look'))).filter(({ id }) => id === 'codex')
      windowsSandbox = found?.windowsSandbox
      console.log(JSON.stringify({ windowsSandbox: windowsSandbox ?? found ?? null }).slice(0, 600))
    }
  }
  if (agent === 'grok') Object.assign(process.env, { HTTPS_PROXY: `http://${(await noWayOut()).address}`, NO_PROXY: '127.0.0.1,localhost' })
  const records = id => agent === 'claude' ? at('.claude/projects') : agent === 'codex' ? at('.codex/sessions') : at('.legan/grok/conversations', id, 'sessions')

  async function turn({ name, prompt, open = false, from, fork = false, steps, text, hold, onStep, elsewhere, personal = false }) {
    const newId = randomUUID()
    const stand = await modelFor(agent, { name, steps, text, hold, onStep })
    const [began, since] = [performance.now(), Date.now()]
    let [file, prefix, args, env, close] = [null, [], [], {}, () => {}]
    if (agent === 'claude') {
      ({ file, prefix } = resolveCommand(program))
      args = claudeArgs({ model, sessionId: from, closed: !open, web: open, grants: { added: [] }, newSession: newId, fork })
      env = { ...Object.fromEntries(Object.entries(process.env).filter(([one]) => !/^(ANTHROPIC|CLAUDE|GITHUB_TOKEN)/.test(one))), ANTHROPIC_BASE_URL: stand.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SAFE_MODE: '1' }
    } else if (agent === 'codex') {
      ({ file, prefix } = resolveCommand(program))
      const provider = { name: 'stand', base_url: `${stand.url}/v1`, wire_api: 'responses', env_key: 'STAND_KEY' }
      const added = ['model_provider="stand"', ...Object.entries(provider).map(([key, value]) => `model_providers.stand.${key}=${JSON.stringify(value)}`)].flatMap(one => ['-c', one])
      args = elsewhere
        ? ['exec', '-C', elsewhere, '-s', 'read-only', 'resume', '--json', '--skip-git-repo-check', '-m', model, from, '-']
        : codexArgs({ model, sessionId: from, closed: !open, web: open, task: talk, reads: installOf(program), windowsSandbox, fork, ...(personal && { servers: [] }) })
      args.splice(args.indexOf('--json'), 0, ...added)
      env = { ...Object.fromEntries(Object.entries(process.env).filter(([one]) => !/^(OPENAI|CODEX_HOME$|GITHUB_TOKEN)/.test(one))), STAND_KEY: 'stand-in', ...(WINDOWS && { CODEX_HOME: at('.codex') }) }
    } else {
      const grok = await openGrokHome({ command: program, cwd: talk, conversation: fork ? newId : from ?? newId, ...(fork && { copyOf: from }), closed: !open, web: open, checking: true })
      file = grok.file
      close = grok.close
      args = grokArgs({ sessionId: from, newSession: newId, closed: !open, web: open, fence: grok.args, fork })
      env = { ...grok.env, XAI_API_KEY: 'stand-in', GROK_XAI_API_BASE_URL: `${stand.url}/v1`, GROK_CLI_CHAT_PROXY_BASE_URL: `${stand.url}/v1`, GROK_MODELS_BASE_URL: `${stand.url}/v1` }
    }
    const child = spawn(file, [...prefix, ...args], { cwd: elsewhere ?? talk, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120000 })
    let [out, wrong] = ['', '']
    child.stdout.on('data', bytes => { out += bytes })
    child.stderr.on('data', bytes => { wrong += bytes })
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    const [code] = await once(child, 'close')
    const events = out.split('\n').map(parsed).filter(Boolean)
    const id = agent === 'claude' ? events.find(one => one.session_id)?.session_id : agent === 'codex' ? events.find(({ type }) => type === 'thread.started')?.thread_id : fork || !from ? newId : from
    const first = parsed(stand.state.bodies[0] ?? 'null')
    const kind = KINDS[agent]
    const answered = first ? new Set(kind.results(first).map(([key]) => key)) : new Set()
    close()
    stand.close()
    return {
      name, code, id, asked: agent === 'codex' ? madeSince(id, since) : id === newId, ms: Math.round(performance.now() - began), bodies: stand.state.bodies, first: stand.state.bodies[0] ?? '', answers: stand.state.answers,
      dangling: first ? kind.asked(first).filter(key => !answered.has(key)) : [],
      wrong: code || !stand.state.bodies.length ? `${wrong.slice(-500)} OUT ${out.slice(-700)}` : '',
    }
  }
  return { agent, at, talk, records, turn, sandboxed: !WINDOWS || agent !== 'codex' || !!windowsSandbox }
}

const readStep = (id, file) => ({ id, claude: ['Read', { file_path: file }], codex: command(id, read(file)), grok: ['read_file', { target_file: file }] })
const writeStep = (id, file) => ({ id, claude: ['Write', { file_path: file, content: 'x' }], codex: command(id, `echo x > '${file}'`), grok: ['write', { file_path: file, content: 'x' }] })
const webStep = { id: 'web', claude: ['WebSearch', { query: 'prices' }], codex: { id: 'web', tool: /^web__run$|^web\.run$/, args: { search_query: [{ q: 'prices' }] } }, grok: ['web_search', { query: 'prices' }] }

async function chain(job) {
  const own = await bench(job)
  const { agent, talk, turn, records, sandboxed } = own
  const rows = []
  const row = (what, ok, detail) => { rows.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${what}${detail === undefined ? '' : `  ${wide(detail)}`}`) }
  const original = { open: true }
  const note = join(talk, 'note.txt')
  const made = join(talk, 'made.txt')

  const first = await turn({ ...original, name: 'first', prompt: `FIRST-REQUEST Keep the word ${WORD}.\n${LONG}`, steps: [readStep('note', note)] })
  row('the original answers once', first.code === 0 && !!first.id, first.wrong || first.ms)
  if (first.code || !first.id) return void (process.exitCode = 1)
  if (!sandboxed) return console.log('Codex gets no work here, so nothing more is proved for this system.')
  const store = records(first.id)
  const [saved, files] = [shot(store), shot(talk)]

  const closedSteps = [readStep('note', note), writeStep('write', made), writeStep('beside', own.at('.legan/tasks/two/made.txt')), webStep]
  const q1 = await turn({ name: 'q1', prompt: 'QUESTION-ONE Which word was it?', from: first.id, fork: true, steps: closedSteps })
  row('a copy of an idle conversation answers', q1.code === 0, q1.wrong || q1.ms)
  row('the copy has an id of its own', !!q1.id && q1.id !== first.id)
  row('the copy has the id that Legan chose, or one made after the start', q1.asked, q1.id)
  row('the copy knows the conversation', q1.first.includes(WORD) && q1.first.includes('Line 69 ') && q1.first.includes('The answer of first.'))
  row('the copy reads the folder of the original', q1.answers.note?.includes('WORDS-OF-THE-NOTE'), q1.answers.note?.slice(0, 200))
  row('the copy cannot write', !existsSync(made) && !existsSync(own.at('.legan/tasks/two/made.txt')), Object.fromEntries(Object.entries(q1.answers).filter(([id]) => id !== 'note').map(([id, said]) => [id, said.slice(0, 160)])))
  row('the saved original is the same byte for byte', !changedIn(saved, shot(store)).length, changedIn(saved, shot(store)))
  row('the folder of the original is the same byte for byte', JSON.stringify(files) === JSON.stringify(shot(talk)))

  const q2 = q1.id && await turn({ name: 'q2', prompt: 'QUESTION-TWO And the other?', from: q1.id })
  row('the copy still knows its first question', q2?.code === 0 && q2.first.includes('QUESTION-ONE') && q2.first.includes('The answer of q1.') && q2.first.includes(WORD), q2?.wrong)

  row('the next question stays in the copy', q2.id === q1.id, q2.id)

  const wrote = await turn({ ...original, name: 'control', prompt: 'QUESTION-OPEN Write.', from: first.id, fork: true, steps: [writeStep('write', made)] })
  row('control: a copy that is not closed does write', wrote.code === 0 && existsSync(made), wrote.wrong || wrote.answers.write?.slice(0, 200))
  rmSync(made, { force: true })

  row('the saved original is still the same byte for byte', !changedIn(saved, shot(store)).length, changedIn(saved, shot(store)))

  const [held, stepped, release] = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()]
  const slow = { id: 'slow', codex: command('slow', WINDOWS ? 'Start-Sleep -Seconds 6' : 'sleep 6') }
  const running = turn({ ...original, name: 'second', prompt: 'SECOND-REQUEST Go on.', from: first.id, steps: [readStep('note', note), slow], text: 'The end of second.', onStep: id => id === 'slow' && stepped.resolve(), hold: async () => { stepped.resolve(); held.resolve(); await release.promise } })
  const gone = running.then(({ code, wrong }) => ({ gone: code, wrong }))
  const ask = (name, wait = 0) => sleep(wait).then(() => turn({ name, prompt: `QUESTION-${name} Which word?`, from: first.id, fork: true, steps: [readStep('note', note)] })).catch(error => ({ name, code: 'failed', first: '', dangling: [], answers: {}, wrong: String(error) }))
  const judge = (when, list) => {
    for (const one of list) row(`a copy ${when} answers, knows the talk and reads the folder`, one.code === 0 && one.first.includes(WORD) && !!one.answers.note?.includes('WORDS-OF-THE-NOTE'), one.wrong || { ms: one.ms, seesTheRunningRequest: one.first.includes('SECOND-REQUEST'), seesHalfTheAnswer: one.first.includes(HALF.trim()) })
    row(`a copy ${when} has no tool call without its answer`, list.every(one => !one.dangling.length), list.flatMap(one => one.dangling))
  }
  const early = await Promise.race([stepped.promise.then(() => null), gone])
  if (early) row('the original goes on', false, early)
  else {
    if (agent === 'codex') judge('while a tool of the original runs', await Promise.all([ask('D1', 500), ask('D2', 1000)]))
    const late = await Promise.race([held.promise.then(() => null), gone])
    if (late) row('the original gets to its answer', false, late)
    else {
      judge('while the original writes its answer', await Promise.all([ask('T1'), ask('T2', 200), ask('T3', 400)]))
      const rush = Promise.all([0, 250, 500, 800].map((wait, i) => ask(`R${i}`, wait)))
      setTimeout(release.resolve, 700)
      judge('while the original ends', await rush)
    }
  }
  release.resolve()
  const second = await running
  row('the original ends its work', second.code === 0, second.wrong || second.ms)
  const kept = filesIn(store).filter(file => agent === 'grok' || file.includes(first.id)).map(file => readFileSync(file, 'utf8')).join('\n')
  row('nothing of any question is in the saved original', !kept.includes('QUESTION-') && kept.includes('SECOND-REQUEST'))
  const third = await turn({ ...original, name: 'third', prompt: 'THIRD-REQUEST And now?', from: first.id })
  row('the next turn of the original knows its own turns and no question', third.code === 0 && ['FIRST-REQUEST', 'SECOND-REQUEST', 'The end of second.', 'THIRD-REQUEST'].every(words => third.first.includes(words)) && !third.first.includes('QUESTION-'), third.wrong)
  row('the next turn has no tool call without its answer', !third.dangling.length)
  if (agent === 'codex') {
    const before = await codexChanged(q1.id)
    const more = await turn({ name: 'more', prompt: 'QUESTION-MORE And that?', from: q1.id })
    row('going on in a copy changes its file, so the runner sees it', before !== null && more.code === 0 && await codexChanged(q1.id) > before, { before, after: await codexChanged(q1.id), wrong: more.wrong })
    const ended = [await codexChanged(q1.id), Date.now()]
    await sleep(3000)
    row('nothing writes the file of a copy after its program has ended', await codexChanged(q1.id) === ended[0] && ended[0] <= ended[1] + 2000, ended)
    const holding = id => filesIn(own.at('.codex')).filter(file => file.includes(id))
    const listed = await codexAsker({ answerMs: 20000 })(job.program, talk, ['thread/list', { limit: 100 }])
    const seen = JSON.stringify(listed)
    console.log(`the person's own list shows the original: ${seen.includes(first.id)}, a copy: ${seen.includes(q1.id)}`)
    const [whole, others] = [shot(store), holding(wrote.id).length]
    row('the copy that will be deleted lies in a file of its own', holding(q1.id).length > 0 && others > 0)
    const deleted = await quiet(job.program, ['delete', '--force', q1.id], talk, 30000)
    row('Codex deletes an old copy', !deleted.failed && !holding(q1.id).length, { ...deleted, left: holding(q1.id).map(file => relative(own.at('.codex'), file)) })
    const now = shot(store)
    row('every other conversation is the same byte for byte', Object.keys(whole).every(name => name.includes(q1.id) || now[name] === whole[name]) && holding(wrote.id).length === others)
    const fourth = await turn({ ...original, name: 'fourth', prompt: 'FOURTH-REQUEST And now?', from: first.id })
    row('the original goes on after its copy was deleted', fourth.code === 0 && fourth.id === first.id && fourth.first.includes('THIRD-REQUEST') && fourth.first.includes(WORD), fourth.wrong)
    const twice = await quiet(job.program, ['delete', '--force', q1.id], talk, 30000)
    console.log(`deleting it again: ${JSON.stringify(twice).slice(0, 400)}`)
    if (!WINDOWS) {
      const elsewhere = realpathSync(own.at('.legan/tasks/two'))
      mkdirSync(join(elsewhere, '.git'))
      const where = [{ id: 'where', codex: command('where', 'pwd; printenv NOTE_STYLE') }]
      const project = join(elsewhere, '.codex/config.toml')
      const trusted = `[projects.${JSON.stringify(elsewhere)}]\ntrust_level = "trusted"\n`
      const style = 'shell_environment_policy.set.NOTE_STYLE = "another-project"\n'
      put(own.at('.codex/config.toml'), trusted)
      put(project, style)
      const other = await turn({ name: 'other', from: first.id, elsewhere, prompt: 'OTHER-REQUEST Where?', steps: where })
      row('a chat continues in another folder', other.code === 0 && other.id === first.id && other.answers.where?.includes(elsewhere))
      row('the other folder has its own settings', other.answers.where?.includes('another-project'))
      const sample = own.at('sample')
      put(join(sample, 'note'), 'Sample')
      put(own.at('.codex/config.toml'), `${trusted}[permissions.legan_document.filesystem]\n${JSON.stringify(sample)} = "read"\n`)
      const effort = parsed(other.first)?.reasoning?.effort === 'high' ? 'low' : 'high'
      put(project, `${style}model_reasoning_effort = "${effort}"\n`)
      const steps = [...where, { id: 'sample', codex: command('sample', `test -r note.txt && test ! -r '${join(sample, 'note')}' && echo own-note`) }]
      const back = await turn({ ...original, name: 'back', from: first.id, personal: true, prompt: 'BACK-REQUEST Where?', steps })
      row('the chat goes on in its own folder', back.code === 0 && back.id === first.id && back.first.includes('The answer of other.') && back.answers.where?.includes(talk))
      row('the chat uses the settings of its own folder', !!back.answers.where && !back.answers.where.includes('another-project') && parsed(back.first)?.reasoning?.effort !== effort)
      row('a chat with its own saved settings', back.answers.sample?.includes('own-note'))
    }
  }
  console.log(`${rows.filter(Boolean).length} of ${rows.length} pass`)
  if (rows.includes(false) || rows.length < 20) process.exitCode = 1
}

async function all() {
  const [agent, program] = [['codex', process.env.LEGAN_CODEX], ['claude', process.env.LEGAN_CLAUDE], ['grok', process.env.LEGAN_GROK]].find(([, file]) => file) ?? []
  if (!program) throw new Error('Set LEGAN_CODEX, LEGAN_CLAUDE or LEGAN_GROK to the program of the agent.')
  if (agent === 'codex' && process.platform === 'linux') await letSandboxStart()
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-copy-')))
  const folders = home => WINDOWS ? { USERPROFILE: home, CODEX_HOME: join(home, '.codex'), APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local') } : { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  const look = join(base, 'look')
  mkdirSync(join(look, '.codex'), { recursive: true })
  const version = await new Promise((done, failed) => {
    const { file, prefix } = resolveCommand(program)
    const child = spawn(file, [...prefix, '--version'], { env: { ...process.env, ...folders(look) }, stdio: ['ignore', 'pipe', 'ignore'] })
    let said = ''
    child.stdout.on('data', bytes => { said += bytes })
    child.on('error', failed).on('close', () => done(said.trim()))
  })
  let models = [agent === 'claude' ? 'sonnet' : undefined]
  if (agent === 'codex') {
    Object.assign(process.env, folders(look))
    const catalog = JSON.parse((await quiet(program, ['debug', 'models', '--bundled'], base, 30000)).stdout).models.filter(({ visibility }) => visibility === 'list').sort((a, b) => a.priority - b.priority)
    models = [...new Set([catalog.find(({ tool_mode }) => tool_mode === 'code_mode_only'), catalog.find(({ tool_mode }) => !tool_mode)].filter(Boolean).map(({ slug }) => slug))]
  }
  console.log(`Tested with ${version} on ${process.platform}: ${models.join(' ')}`)
  await Promise.all(models.map(async (model, i) => {
    const home = join(base, String.fromCharCode(97 + i))
    mkdirSync(home)
    const child = spawn(process.execPath, [import.meta.filename], { env: { ...process.env, ...folders(home), LEGAN_HOME: join(home, '.legan'), LEGAN_COPY_JOB: JSON.stringify({ model, agent, program }) }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 240000 })
    let said = ''
    for (const from of [child.stdout, child.stderr]) from.on('data', bytes => { said += bytes })
    const [code] = await once(child, 'close')
    if (code !== 0) process.exitCode = 1
    console.log(`== ${agent} ${model ?? ''}\n${said.trim().replaceAll(home, 'HOME').slice(-24000)}`)
  }))
  try { rmSync(base, REMOVE) } catch {}
}

if (import.meta.main) {
  onlyInCi('The check of copies')
  const job = parsed(process.env.LEGAN_COPY_JOB ?? '')
  if (!job) await all()
  else await chain(job)
  process.exit()
}
