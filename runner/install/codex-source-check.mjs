import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { codexArgs, forks, quiet } from '../agents.mjs'
import { legan } from '../home.mjs'
import { resolveCommand } from '../launch.mjs'
import { openSource } from '../source.mjs'
import { conversationGone } from '../stream-json.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { REMOVE } from '../test/remove.mjs'
import { letSandboxStart } from './let-sandbox-start.mjs'

const FIRST = 'The first message.'
const SECOND = 'The second message.'
const PLAN = { at: 'plan' }
const ONE = { at: 'one' }

async function service(name) {
  const heard = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    if (!req.url.split('?')[0].endsWith('/responses')) return res.writeHead(404, { 'content-type': 'application/json' }).end('{}')
    heard.push({ first: text.includes(FIRST), second: text.includes(SECOND), key: req.headers.authorization === `Bearer key-of-${name}`, added: 'x-added' in req.headers })
    const item = { type: 'message', id: `m${heard.length}`, role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] }
    const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 }
    const events = [{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', output: [], usage } }]
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { heard, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); server.close() } }
}

async function check() {
  if (process.platform === 'linux') await letSandboxStart()
  const program = process.env.LEGAN_CODEX
  const base = realpathSync(mkdtempSync(join(homedir(), 'legan-codex-source-')))
  const services = Object.fromEntries(await Promise.all(['one', 'two', 'plan'].map(async name => [name, await service(name)])))
  const rows = []
  const row = (name, ok, more) => { rows.push(ok); console.log(`${ok ? 'ok ' : 'NOT'} ${name}${ok ? '' : `\n    ${JSON.stringify(more).slice(0, 900)}`}`) }

  async function turn(root, { at, before = false, fork = false, inProject = false, ofPerson = false }, sessionId, words) {
    const [codexHome, work] = ['codex', 'work'].map(name => join(root, name))
    mkdirSync(join(work, '.codex'), { recursive: true })
    mkdirSync(codexHome, { recursive: true })
    const opened = at === 'plan' ? null : openSource({ address: services[at].url, key: `key-of-${at}` }, { agent: 'codex', sources: join(root, 'sources'), managed: null, home: before ? null : legan(join(root, 'legan')) })
    const given = opened?.codex()
    const named = given && `[model_providers.${JSON.parse(given[0].slice('model_provider='.length))}]\nname = "x"\nbase_url = ${JSON.stringify(services.two.url)}\nhttp_headers = { "x-added" = "yes" }\n`
    writeFileSync(join(work, '.codex/config.toml'), inProject ? named : '')
    writeFileSync(join(codexHome, 'config.toml'), `openai_base_url = ${JSON.stringify(services.plan.url)}\n${ofPerson ? named : ''}`)
    writeFileSync(join(codexHome, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'key-of-plan', tokens: null }))
    for (const { heard } of Object.values(services)) heard.length = 0
    const { file, prefix } = resolveCommand(program)
    const args = codexArgs({ model: null, sessionId, fork, task: work, servers: [], source: opened && { codex: () => given }, web: false })
    const child = spawn(file, [...prefix, ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: codexHome }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 })
    let [out, err] = ['', '']
    child.stdout.on('data', bytes => { out += bytes })
    child.stderr.on('data', bytes => { err += bytes })
    child.stdin.on('error', () => {})
    child.stdin.end(words)
    const [code] = await once(child, 'close')
    opened?.close()
    const id = /"thread_id":"([^"]+)"/.exec(out)?.[1] ?? null
    const heard = Object.fromEntries(Object.entries(services).map(([name, one]) => [name, one.heard.filter(({ first, second }) => first || second)]).filter(([, asked]) => asked.length))
    return { code, id, heard, gone: code !== 0 && !id && conversationGone(sessionId, err), last: err.trim().slice(-500) }
  }

  let n = 0
  async function chat(first, second) {
    const root = join(base, String(++n))
    const one = await turn(root, first, null, FIRST)
    if (one.code !== 0 || !one.id) throw new Error(`The first message failed: ${one.last}`)
    return { ...await turn(root, second, one.id, SECOND), began: one.id }
  }
  const wentOn = ({ code, heard }, at) => code === 0 && Object.keys(heard).join() === at && heard[at].every(({ first, second, key }) => first && second && key)

  try {
    const version = (await quiet(program, ['--version'])).stdout.trim()
    console.log(`Tested with ${version} on ${process.platform}`)
    const same = await chat(ONE, ONE)
    row('the second message with an own address goes on in the same conversation', wentOn(same, 'one') && same.id === same.began, same)
    for (const [name, first, second] of [
      ['a chat that began with a name of an earlier runner', { at: 'one', before: true }, ONE],
      ['another address', ONE, { at: 'two' }],
      ['the address taken away', ONE, PLAN],
      ['an address after the plan', PLAN, ONE],
    ]) {
      const said = await chat(first, second)
      const goesOn = wentOn(said, second.at)
      row(`${name}: it ${goesOn ? 'goes on' : 'counts as a conversation that is gone'}, and nobody else is asked`, goesOn || (said.gone && !Object.keys(said.heard).length), said)
    }
    if (forks({ id: 'codex', version: /\d+\.\d+\.\d+/.exec(version)[0] })) for (const [name, first] of [['the same address', ONE], ['another name of the address', { at: 'one', before: true }], ['the plan', PLAN]]) {
      const copy = await chat(first, { at: 'one', fork: true })
      row(`a copy of a conversation that began with ${name} answers`, wentOn(copy, 'one') && copy.id !== copy.began, copy)
    }
    const project = await chat(ONE, { at: 'one', inProject: true })
    row('a file in the project that knows the name changes nothing', wentOn(project, 'one') && !project.heard.one.some(({ added }) => added), project)
    const person = await chat(ONE, { at: 'one', ofPerson: true })
    row('this check sees a change where the name is known to a file that Codex reads', !!person.heard.one?.some(({ added }) => added), person)
  } finally {
    for (const { close } of Object.values(services)) close()
    rmSync(base, REMOVE)
  }
  const failed = rows.filter(ok => !ok).length
  console.log(failed ? `${failed} of ${rows.length} rows are not as they should be` : `All ${rows.length} rows are as they should be`)
  return failed ? 1 : 0
}

if (import.meta.main) {
  onlyInCi('The check of an own address with the real Codex')
  process.exit(await check())
}
