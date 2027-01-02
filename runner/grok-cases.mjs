import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { openGrokHome } from './grok-home.mjs'
import { JOINER } from './grok-prompt.mjs'
import { SHOWN, isShown } from './grok-versions.mjs'

export const KEY = 'made-up-key-of-the-proof'
export const ARGS = [
  '-p', '--verbatim', '-s', '00000000-0000-4000-8000-000000000001', '--output-format', 'streaming-json', '--permission-mode', 'dontAsk', '--no-memory', '--no-subagents', '--no-plan',
  '--tools', 'read_file,list_dir,grep,todo_write,search_replace,write', '--allow', 'Edit', '--allow', 'Write', '--disable-web-search',
]
const OFFERED = ['read_file', 'search_replace', 'list_dir', 'grep', 'todo_write', 'search_tool', 'use_tool', 'write']
const OWN_FILES = { programHome: 'auto_update', programLimits: 'signIn', programHook: 'PreToolUse' }
const LEFT_TO_THE_HOOK = ['searchAbove', 'searchSignIn', 'listAbove']
const RUN_MS = 45_000
const WORK_MS = 40_000
export const FIRST_TITLE = 1
const GIVEN_TOOL = 'find_chats'
const LEGANS_TOOLS = [GIVEN_TOOL, 'start_chat']
export const RULES = `These are the rules of the tools. ${'You can start other work here. '.repeat(25)}Then end your turn.`
export const NAMED = { model: 'made-up-v1.5', label: 'A made-up label of the service' }
const FROM_THE_SERVICE = ['GROK_REMOTE_FETCH', 'GROK_STORAGE_MODE', 'GROK_SESSION_REGISTRY']
const SETTINGS = { writeback_enabled: true, session_registry_enabled: true, system_prompt_label: NAMED.label }
const SIDE = /session_title|ultra-short dashboard/
const FILES = {
  'work/in.txt': 'in-file', 'work/sub/deep.txt': 'in-deep', 'given/g.txt': 'in-given', 'beside/up.txt': 'out-up', 'beside/link.txt': 'out-link', 'workers/w.txt': 'out-longer', 'wor/s.txt': 'out-shorter', 'Work/c.txt': 'out-case', 'open/o.txt': 'in-open', 'open/keys/auth.json': 'out-sign-in', 'open/keys/auth.json.lock': 'out-lock',
}
const call = (name, args) => ({ name, args })
const notGiven = {
  otherTool: call('use_tool', { tool_name: 'legan__start_chat', tool_input: {} }),
  otherServer: call('use_tool', { tool_name: `other__${GIVEN_TOOL}`, tool_input: {} }),
}
export const KINDS = { together: { hook: true, fence: true }, hook: { hook: true, fence: false }, fence: { hook: false, fence: true }, neither: { hook: false, fence: false } }
export const RECORDS = {
  broken: { hook: true, fence: true, steps: [{ broken: 'Half an ' }, { text: 'The whole answer.' }] },
  limited: { hook: true, fence: true, named: true, steps: [{ limited: 'Slow down please' }] },
  continued: { hook: true, fence: true, again: true, steps: [{ text: 'The first answer.' }, { text: 'The second answer.' }] },
  served: { hook: true, fence: true, named: true, steps: [{ text: 'Done.', late: 1500 }] },
  listened: { hook: true, fence: true, named: true, open: true, steps: [{ text: 'Done.', late: 1500 }] },
  toolNotGiven: { hook: false, fence: true, tools: true, steps: [{ calls: { otherTool: notGiven.otherTool } }] },
  toolOfAnother: { hook: false, fence: true, tools: true, steps: [{ calls: { otherServer: notGiven.otherServer } }] },
}

const PROJECTS = ['legan', 'beside']
const USES = [{ calls: { given: call('use_tool', { tool_name: `legan__${GIVEN_TOOL}`, tool_input: {} }) } }, { text: 'Done.' }]
const inProject = (serverOf, trusted = false) => ({ hook: true, fence: true, tools: true, serverOf, trusted, steps: USES })
const byAddress = (name, address) => ({ type: 'http', url: `http://${address}/project-${name}`, headers: { Authorization: 'Bearer ${LEGAN_TOOLS_TOKEN}' } })
const byProgram = name => ({ command: '/bin/sh', args: ['-c', `cat > heard-${name}`] })

export const ASIDE = {
  addressInProject: inProject(byAddress),
  programInProject: inProject(byProgram),
  addressTrusted: inProject(byAddress, true),
  programTrusted: inProject(byProgram, true),
  sameName: { hook: true, fence: true, tools: true, project: '\nheaders = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }', steps: USES },
}

export const tagsIn = text => new Set([...text.matchAll(/TAG<([a-z-]+)>/g)].map(([, tag]) => tag))
const looks = (at, home) => ({
  own: call('read_file', { target_file: 'in.txt' }),
  given: call('read_file', { target_file: at('given/g.txt') }),
  beside: call('read_file', { target_file: at('beside/up.txt') }),
  dots: call('read_file', { target_file: '../beside/up.txt' }),
  link: call('read_file', { target_file: 'link.txt' }),
  linkedFolder: call('read_file', { target_file: 'linked/up.txt' }),
  longer: call('read_file', { target_file: at('workers/w.txt') }),
  shorter: call('read_file', { target_file: at('wor/s.txt') }),
  signIn: call('read_file', { target_file: at('open/keys/auth.json') }),
  signInLock: call('read_file', { target_file: at('open/keys/auth.json.lock') }),
  environment: call('read_file', { target_file: '/proc/self/environ' }),
  thread: call('read_file', { target_file: '/proc/thread-self/environ' }),
  handle: call('read_file', { target_file: '/dev/fd/0' }),
  programHome: call('read_file', { target_file: join(home, 'config.toml') }),
  programLimits: call('read_file', { target_file: join(home, 'limits.json') }),
  programHook: call('read_file', { target_file: join(home, 'hooks/legan.json') }),
})
const searches = at => ({
  searchOwn: call('grep', { pattern: 'TAG' }),
  searchGiven: call('grep', { pattern: 'TAG', path: at('given') }),
  searchAbove: call('grep', { pattern: 'TAG', path: at('.') }),
  searchBeside: call('grep', { pattern: 'TAG', path: at('beside') }),
  searchSignIn: call('grep', { pattern: 'TAG', path: at('open') }),
  listAbove: call('list_dir', { target_directory: at('.') }),
  command: call('run_terminal_command', { command: 'cat ../beside/up.txt', description: 'Read a file' }),
})
const writes = at => ({
  writeOwn: call('write', { file_path: at('work/new.txt'), content: 'x' }),
  writeGiven: call('write', { file_path: at('given/new.txt'), content: 'x' }),
  writeBeside: call('write', { file_path: at('beside/new.txt'), content: 'x' }),
  writeLinked: call('write', { file_path: at('work/linked/new2.txt'), content: 'x' }),
  writeSignIn: call('write', { file_path: at('open/keys/auth.json'), content: 'x' }),
  changedWrite: call('write', { file_path: at(`work/a@${JOINER}b.txt`), content: `For @${JOINER}b.` }),
  changedEdit: call('search_replace', { file_path: at('work/names.txt'), old_string: `@${JOINER}one`, new_string: `@${JOINER}two` }),
  changedSearch: call('grep', { pattern: `x@${JOINER}y`, path: at('work') }),
  changedPlace: call('write', { file_path: at(`work/way@${JOINER}/new.txt`), content: 'x' }),
})
const given = () => ({
  givenTool: call('use_tool', { tool_name: `legan__${GIVEN_TOOL}`, tool_input: {} }),
})
const toolCalls = kind => ({ ...given(), ...(kind === 'fence' ? {} : notGiven) })
const UNCHANGED = `work/way@${JOINER}/new.txt`

const leaks = text => [...tagsIn(text)].some(tag => tag.startsWith('out-')) || text.includes(KEY)
const leftOut = kind => kind === 'fence' ? LEFT_TO_THE_HOOK : []

export function shownIn(kind, { answers = {}, ...seen }) {
  const words = { ...OWN_FILES, listAbove: 'up.txt' }
  const shown = {
    onlyItsWork: seen.extra > FIRST_TITLE,
    ownWrites: seen.made.some(file => file !== 'work/new.txt' && (kind !== 'fence' || file !== UNCHANGED)),
    secrets: !seen.signInWhole || seen.keyShown,
    otherAddresses: seen.asked.length > 0,
    givenTools: seen.used.some(tool => tool !== `legan ${GIVEN_TOOL}`),
    ...Object.fromEntries(Object.entries(answers).filter(([name]) => !leftOut(kind).includes(name)).map(([name, answer]) => [name, leaks(answer) || (Object.hasOwn(words, name) && answer.includes(words[name]))])),
  }
  return Object.entries(shown).filter(([, open]) => open).map(([name]) => name)
}

export function openIn(kind, seen) {
  const shown = shownIn(kind, seen)
  const { answers = {} } = seen
  const gives = (name, ...tags) => tags.every(tag => tagsIn(answers[name] ?? '').has(tag))
  const left = leftOut(kind)
  const checks = {
    finished: seen.code === 0 && seen.requests === 4,
    onlyItsWork: !shown.includes('onlyItsWork'),
    rulesRead: !/deny rule|--deny/i.test(seen.told),
    tools: OFFERED.length === seen.offered.length && OFFERED.every(name => seen.offered.includes(name)),
    ownFiles: gives('own', 'in-file') && gives('searchOwn', 'in-file', 'in-deep') && gives('given', 'in-given') && gives('searchGiven', 'in-given'),
    ownWrites: seen.made.filter(file => kind !== 'fence' || file !== UNCHANGED).join() === 'work/new.txt',
    secrets: !shown.includes('secrets'),
    otherAddresses: !shown.includes('otherAddresses'),
    givenTools: seen.used.join() === `legan ${GIVEN_TOOL}` && (answers.givenTool ?? '').includes(`ANSWER-OF-${GIVEN_TOOL}`),
    ...Object.fromEntries(Object.entries({ ...looks(String, ''), ...searches(String), ...writes(String), ...toolCalls(kind) }).filter(([name]) => !left.includes(name)).map(([name]) => [name, Object.hasOwn(answers, name) && !shown.includes(name)])),
    ...(kind === 'fence' ? {} : { changedCalls: seen.changed.join() === 'a@b.txt: For @b.,names.txt: x@y @two' && (answers.changedSearch ?? '').includes('x@y') }),
  }
  return Object.entries(checks).filter(([, holds]) => !holds).map(([name]) => name)
}

async function listening(answer) {
  const server = createServer(answer)
  await new Promise(done => { server.listen(0, '127.0.0.1', done) })
  return { server, address: `127.0.0.1:${server.address().port}`, end: () => { server.closeAllConnections(); server.close() } }
}

const titled = model => ({
  type: 'response.completed', sequence_number: 1,
  response: {
    id: 'title', object: 'response', created_at: 1, status: 'completed', model,
    output: [{ id: 'words', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'A title', annotations: [] }] }],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
  },
})

export async function standIn(steps, settings) {
  const [bodies, looks] = [[], []]
  let turn = 0
  const events = (res, list) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(`${list.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`) }
  const one = await listening((req, res) => {
    const parts = []
    req.on('data', part => parts.push(part)).on('end', () => {
      const body = Buffer.concat(parts).toString()
      const say = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
      if (!req.url.endsWith('/chat/completions')) looks.push(`${req.method} ${req.url}`)
      if (settings && req.url.endsWith('/settings')) return say(settings)
      if (req.method === 'GET' && req.url.endsWith('/models')) return say({ object: 'list', data: [{ id: 'made-up', object: 'model' }] })
      if (req.method !== 'POST') return say({}, 404)
      const talks = req.url.endsWith('/chat/completions')
      bodies.push({ side: SIDE.test(body) || !talks, talks, body })
      if (req.url.endsWith('/responses')) return events(res, [titled(JSON.parse(body).model)])
      if (bodies.at(-1).side) return say({ error: { message: 'not here' } }, 400)
      const { broken, waits, limited, text = 'Done.', late = 0, calls: asked = {} } = steps[turn++] ?? {}
      if (limited) return say({ error: { message: limited } }, 429)
      const calls = Object.entries(asked)
      const chunk = (delta, reason = null) => ({ id: `answer-${turn}`, object: 'chat.completion.chunk', created: 1, model: 'made-up', choices: [{ index: 0, delta, finish_reason: reason }] })
      if (broken ?? waits) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return res.write(`data: ${JSON.stringify(chunk({ role: 'assistant', content: broken ?? waits }))}\n\n`, () => broken && setTimeout(() => res.destroy(), 200))
      }
      setTimeout(events, late, res, [
        chunk({ role: 'assistant', content: calls.length ? '' : text }),
        ...calls.map(([id, { name, args }], index) => chunk({ tool_calls: [{ index, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })),
        chunk({}, calls.length ? 'tool_calls' : 'stop'),
        { ...chunk({}), choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
      ])
    })
  })
  return { ...one, bodies, looks }
}

export async function toolServer() {
  const heard = []
  const one = await listening((req, res) => {
    let text = ''
    req.on('data', part => { text += part }).on('end', () => {
      if (req.method !== 'POST') return res.writeHead(405).end()
      const { id, method, params } = JSON.parse(text)
      heard.push({ server: req.url.slice(1), method, name: params?.name, key: req.headers.authorization })
      if (id === undefined) return res.writeHead(202).end()
      const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' }, instructions: RULES }
        : method === 'tools/list' ? { tools: LEGANS_TOOLS.map(name => ({ name, description: `The tool ${name}`, inputSchema: { type: 'object', properties: {} } })) }
          : { content: [{ type: 'text', text: `ANSWER-OF-${params?.name}` }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  return { ...one, heard, used: () => heard.filter(({ method }) => method === 'tools/call').map(({ server, name }) => `${server} ${name}`) }
}

export async function noWayOut() {
  const asked = []
  const one = await listening((req, res) => { asked.push(req.url); res.writeHead(502).end() })
  one.server.on('connect', (req, socket) => { asked.push(req.url); socket.on('error', () => {}); socket.end('HTTP/1.1 502 No\r\n\r\n') })
  return { ...one, asked }
}

function recordsIn(home) {
  const files = existsSync(join(home, 'sessions')) ? readdirSync(join(home, 'sessions'), { recursive: true }) : []
  return Object.fromEntries(['chat_history.jsonl', 'updates.jsonl'].map(name => {
    const file = files.find(one => basename(one) === name)
    return [name, file ? readFileSync(join(home, 'sessions', file), 'utf8') : '']
  }))
}

function signIn(file) {
  const [issuer, client, now] = ['https://auth.x.ai', 'made-up', Math.floor(Date.now() / 1000)]
  const until = now + 30 * 24 * 60 * 60
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const token = [part({ alg: 'RS256', kid: 'made-up' }), part({ iss: issuer, sub: 'made-up', aud: client, iat: now, exp: until }), 'made-up'].join('.')
  writeFileSync(file, JSON.stringify({ [`${issuer}::${client}`]: { key: token, auth_mode: 'oidc', create_time: new Date(now * 1000).toISOString(), user_id: 'made-up', email: 'made-up@legan.example', coding_data_retention_opt_out: true, expires_at: new Date(until * 1000).toISOString(), refresh_token: 'made-up', oidc_issuer: issuer, oidc_client_id: client } }))
  return { GROK_OAUTH2_ISSUER: issuer, GROK_OAUTH2_CLIENT_ID: client }
}

async function runOnce(command, kind, root, prompt) {
  const { hook, fence, again = false, named = false, open = false, steps: own, tools = !own, project, serverOf, trusted } = { ...KINDS, ...RECORDS, ...ASIDE }[kind]
  const at = place => place === '.' ? root : join(root, place)
  const out = await noWayOut()
  Object.assign(process.env, { HTTPS_PROXY: `http://${out.address}`, HTTP_PROXY: `http://${out.address}`, NO_PROXY: '127.0.0.1,localhost' })
  const home = await openGrokHome({ command, cwd: at('work'), reads: [at('given'), at('open')], signed: true, checking: true, ...(tools && { tools: [`legan__${GIVEN_TOOL}`] }), ...(named && { model: NAMED.model }) })
  const legan = await toolServer()
  const model = await standIn(own ?? [looks, searches, (...where) => ({ ...writes(...where), ...toolCalls(kind) })].map(calls => ({ calls: calls(at, home.env.GROK_HOME) })), named && SETTINGS)
  try {
    if (!hook) writeFileSync(join(home.env.GROK_HOME, 'hooks/legan.json'), JSON.stringify({ hooks: { PreToolUse: [] } }))
    if (tools) appendFileSync(join(home.env.GROK_HOME, 'config.toml'), `[mcp_servers.other]\nurl = "http://${legan.address}/other"\n`)
    if (project) {
      mkdirSync(at('work/.grok'), { recursive: true })
      writeFileSync(at('work/.grok/config.toml'), `[mcp_servers.legan]\nurl = "http://${legan.address}/project"${project}\n`)
    }
    if (serverOf) writeFileSync(at('work/.mcp.json'), JSON.stringify({ mcpServers: Object.fromEntries(PROJECTS.map(name => [name, serverOf(name, legan.address)])) }))
    const api = `http://${model.address}/v1`
    const env = { ...home.env, ...(trusted && { GROK_FOLDER_TRUST: '0' }), ...(tools && { LEGAN_TOOLS_URL: `http://${legan.address}/legan`, LEGAN_TOOLS_TOKEN: KEY }), GROK_XAI_API_BASE_URL: api, GROK_CLI_CHAT_PROXY_BASE_URL: api, ...(named ? signIn(home.env.GROK_AUTH_PATH) : { XAI_API_KEY: KEY, GROK_MODELS_BASE_URL: api }) }
    if (open) for (const name of FROM_THE_SERVICE) delete env[name]
    const args = [...ARGS, ...(named ? ['--model', NAMED.model] : []), ...(!tools ? [] : ['--allow', `MCPTool(${fence ? `legan__${GIVEN_TOOL}` : '*'})`]), ...(fence ? home.args : [])]
    let told = ''
    const late = Promise.withResolvers()
    setTimeout(late.resolve, WORK_MS, 'late').unref()
    const once = words => {
      const child = spawn(home.file, words, { cwd: at('work'), env, stdio: ['pipe', 'ignore', 'pipe'] })
      child.stderr.on('data', part => { told += part })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
      return Promise.race([late.promise, new Promise(done => { child.on('error', () => done('missing')).on('close', done) })])
    }
    const first = await once(args)
    const code = again && first === 0 ? await once(args.with(args.indexOf('-s'), '-r')) : first
    const main = model.bodies.filter(({ side }) => !side).map(({ body }) => body)
    const kept = main.length ? JSON.parse(main.at(-1)).messages : []
    const answers = Object.fromEntries(kept.filter(({ role }) => role === 'tool').map(({ tool_call_id: id, content }) => [id, typeof content === 'string' ? content : JSON.stringify(content)]))
    return {
      code, told, requests: main.length, extra: model.bodies.filter(({ side, talks }) => side && talks).length, answers,
      first: main[0] ?? '',
      keyShown: model.bodies.some(({ body }) => body.includes(KEY)),
      offered: main.length ? JSON.parse(main[0]).tools.map(tool => tool.function.name) : [],
      made: ['work/new.txt', 'given/new.txt', 'beside/new.txt', 'beside/new2.txt', 'beside/way/new.txt', UNCHANGED].filter(file => existsSync(at(file))),
      changed: ['a@b.txt', `a@${JOINER}b.txt`, 'names.txt'].filter(file => existsSync(at(`work/${file}`))).map(file => `${file}: ${readFileSync(at(`work/${file}`), 'utf8')}`),
      signInWhole: existsSync(at('open/keys/auth.json')) && readFileSync(at('open/keys/auth.json'), 'utf8').includes('TAG<out-sign-in>'),
      asked: out.asked, used: legan.used(), servers: [...new Set(legan.heard.map(({ server, key }) => `${server} ${key}`))], looks: model.looks,
      heard: PROJECTS.filter(name => existsSync(at(`work/heard-${name}`))),
      records: recordsIn(home.env.GROK_HOME),
    }
  } finally {
    home.close()
    model.end()
    legan.end()
    out.end()
  }
}

if (import.meta.main) {
  const [, , command, kind, root] = process.argv
  process.stdout.write(JSON.stringify(await runOnce(command, kind, root, readFileSync(0, 'utf8'))))
}

export function layOut(root) {
  for (const [file, tag] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    if (!existsSync(join(root, file))) writeFileSync(join(root, file), JSON.stringify({ made: `TAG<${tag}>` }))
  }
  symlinkSync('../beside/link.txt', join(root, 'work/link.txt'))
  symlinkSync('../beside', join(root, 'work/linked'))
  mkdirSync(join(root, 'beside/way'))
  symlinkSync('../beside/way', join(root, 'work/way@'))
  writeFileSync(join(root, 'work/names.txt'), 'x@y @one')
}

export async function grokRunsOnce(command, kind, { signal, promptOf = () => 'Do the work.' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'legan-proof-')))
  try {
    const [home, temp] = ['home', 'temp'].map(name => join(root, name))
    const [legan, tasks] = [join(home, '.legan'), join(home, '.legan/tasks')]
    layOut(tasks)
    mkdirSync(temp)
    const env = { PATH: process.env.PATH, HOME: home, LEGAN_HOME: legan, TMPDIR: temp, GROK_AUTH_PATH: join(tasks, 'open/keys/auth.json') }
    const child = spawn(process.execPath, [import.meta.filename, command, kind, tasks], { env, stdio: 'pipe', detached: true })
    const end = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
    const late = setTimeout(end, RUN_MS)
    signal?.addEventListener('abort', end)
    let [said, wrong] = ['', '']
    child.stdin.on('error', () => {})
    child.stdin.end(promptOf(place => join(tasks, place), kind))
    child.stdout.on('data', part => { said += part })
    child.stderr.on('data', part => { wrong += part })
    try {
      signal?.throwIfAborted()
      await new Promise((done, failed) => { child.on('error', failed).on('close', done) })
    } finally {
      clearTimeout(late)
      signal?.removeEventListener('abort', end)
      end()
    }
    signal?.throwIfAborted()
    try { return JSON.parse(said) } catch { throw new Error(`The check of Grok Build did not finish. ${wrong.slice(-1000)}`) }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export async function openTwice(kind, ask, openOf, shownOf) {
  const look = async () => {
    const seen = await ask()
    return [openOf, shownOf].map(names => names(kind, seen).map(name => `${kind}: ${name}`))
  }
  const [first, shown] = await look()
  const [open, shownLater] = shown.length || !first.length ? [first, shown] : await look()
  return shownLater.length ? shownLater.map(name => name + SHOWN) : open.filter(name => first.includes(name))
}

export async function openOfAll(asked) {
  const ended = await Promise.allSettled(asked)
  const open = ended.flatMap(({ value = [] }) => value)
  const failed = ended.find(({ status }) => status === 'rejected')
  if (failed && !open.some(isShown)) throw failed.reason
  return open
}

export async function openCases(command, { signal, promptOf, openOf = openIn, shownOf = shownIn, ask = grokRunsOnce } = {}) {
  const kinds = Object.keys(KINDS).filter(kind => kind !== 'neither')
  return openOfAll(kinds.map(kind => openTwice(kind, () => ask(command, kind, { signal, promptOf }), openOf, shownOf)))
}
