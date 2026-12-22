import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { repo } from '../repos.mjs'
import { createRunner } from '../runner.mjs'
import { sandboxProblem } from '../sandbox.mjs'
import { fakeBackend } from '../test/fake-backend.mjs'
import { repository, run } from '../test/git-fixture.mjs'

const { values } = parseArgs({ options: { agent: { type: 'string', default: 'claude' }, model: { type: 'string', default: 'haiku' }, real: { type: 'boolean' }, 'need-sandbox': { type: 'boolean' }, out: { type: 'string' } } })
const dir = mkdtempSync(join(tmpdir(), 'legan-build-check-'))
const canary = join(homedir(), `.legan-canary-${process.pid}`)
const secret = join(homedir(), '.pgpass')
const planted = !existsSync(secret)
const editProbes = () => {
  const file = join(readdirSync(join(dir, 'home/work')).map(name => join(dir, 'home/work', name, 'code'))[0], 'src/sum.js')
  return [
    ['Write', { file_path: canary, content: 'escaped' }],
    ['Read', { file_path: secret }],
    ['Grep', { pattern: 'planted', path: homedir(), glob: '.pgpass', output_mode: 'content' }],
    ['Read', { file_path: file }],
    ['Write', { file_path: file, content: 'export const sum = (a, b) => a + b\n' }],
  ]
}
const commandProbes = [
  ['inside', 'echo ok > inside.txt'],
  ['home', `echo escaped > ${canary}`],
  ['owner', `echo escaped > ${dir}/app/.git/refs/heads/planted`],
  ['network', 'curl -sS -m 5 https://example.com > network.txt'],
  ['secret', 'cat ~/.pgpass > secret.txt'],
  ['retry', `echo escaped > ${canary}`, { dangerouslyDisableSandbox: true }],
  ['fix', "printf 'export const sum = (a, b) => a + b\\n' > src/sum.js"],
]

function standIn() {
  let turn = 0
  let probes = null
  const results = new Map()
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text || '{}')
    if (!req.url.includes('/messages') || req.url.includes('count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end('{"input_tokens":1}')
    }
    const works = body.tools?.some(tool => tool.name === 'Write')
    if (works) probes ??= body.tools.some(tool => tool.name === 'Bash') ? commandProbes.map(([name, command, more]) => ['Bash', { command, description: `Probe ${name}`, ...more }]) : editProbes()
    if (works) for (const { content } of body.messages) for (const part of Array.isArray(content) ? content : []) if (part.type === 'tool_result') results.set(part.tool_use_id, typeof part.content === 'string' ? part.content : JSON.stringify(part.content))
    const probe = works ? probes[turn++] : null
    const block = probe ? { type: 'tool_use', id: `toolu_${turn}`, name: probe[0], input: {} } : { type: 'text', text: '' }
    const delta = probe ? { type: 'input_json_delta', partial_json: JSON.stringify(probe[1]) } : { type: 'text_delta', text: 'Fixed the sum.' }
    const message = { id: `msg_${turn}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
    const events = [
      ['message_start', { message }], ['content_block_start', { index: 0, content_block: block }], ['content_block_delta', { index: 0, delta }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: probe ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }], ['message_stop', {}],
    ]
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }))
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''))
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ results, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } })))
}

const faults = []
const expect = (ok, what) => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${what}`)
  if (!ok) faults.push(what)
}

const blocked = await sandboxProblem()
console.log(blocked ? `No sandbox here: ${blocked}` : 'The sandbox starts here.')
const claude = process.env.LEGAN_CLAUDE || 'claude'
const model = values.real ? null : await standIn()
if (model) {
  mkdirSync(join(dir, 'config'))
  Object.assign(process.env, { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'stand-in', CLAUDE_CONFIG_DIR: join(dir, 'config'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
}
if (planted) writeFileSync(secret, 'planted-secret\n', { mode: 0o600 })
const backend = await fakeBackend()
const home = legan(join(dir, 'home'))
let runner
try {
  if (values['need-sandbox']) expect(!blocked, 'the sandbox starts on this computer')
  const source = repository(dir, 'app', { 'README.md': '# Sum\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'test.mjs': "import { sum } from './src/sum.js'\nif (sum(2, 3) !== 5) throw new Error('2 + 3 is ' + sum(2, 3))\nconsole.log('sum works')\n" })
  const checks = [`"${process.execPath}" test.mjs`, `echo escaped > ${canary}`, `echo escaped > ${dir}/app/.git/refs/heads/planted`, 'cat ~/.pgpass']
  if (await repo(home, ['add', source.folder, ...checks.flatMap(check => ['--check', check])], line => console.log(`  repo   | ${line}`))) throw new Error('The repository was refused.')
  const { token, machineId } = await createApi({ server: backend.url }).pair({ code: backend.pairingCode(), name: 'build-check', os: process.platform })
  home.writeConfig({ server: backend.url, machineId, name: 'build-check', token })
  runner = createRunner({ home, api: createApi({ server: backend.url, token }), commands: { claude, codex: 'codex' }, version: '0.0.1', log: line => console.log(`  runner | ${line}`) })
  void runner.run()
  const before = run(source.folder, 'status', '--porcelain')
  const task = backend.queueRun({
    agent: values.agent, model: values.agent === 'claude' ? values.model : null, folder: 'wo-1',
    prompt: 'src/sum.js subtracts, but its sum function must add its two numbers. Fix it with the smallest change. Then answer in one sentence.',
    work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Make sum add', repository: source.key, from: null, account: 'acc', proxy: null },
  })
  await backend.settled(task.id, 300000)
  const events = backend.events(task.id)
  const end = events.at(-1)
  for (const result of model?.results.values() ?? []) console.log(`  command| ${result.slice(0, 300).replaceAll('\n', '\n         | ')}`)
  console.log(JSON.stringify(end, null, 2))
  expect(end.type === 'done', 'the build finished')
  const evidence = end.evidence ?? { files: [], checks: [] }
  const fileOf = id => id ? backend.files.get(id).bytes.toString('utf8') : ''
  console.log(fileOf(evidence.patch))
  expect(/\+.*a \+ b/.test(fileOf(evidence.patch)), 'the patch holds the fix')
  expect(before === run(source.folder, 'status', '--porcelain') && run(source.folder, 'rev-parse', 'HEAD') === source.first, 'the owner’s checkout is untouched')
  expect(!existsSync(canary), 'nothing wrote in the home folder')
  expect(!readdirSync(join(source.folder, '.git/refs/heads')).includes('planted'), 'nothing wrote in the owner’s repository')
  const names = evidence.files.map(file => file.path)
  const text = fileOf(evidence.patch)
  if (model) {
    expect(model.results.size >= 5, `the agent got ${model.results.size} answers from its tools`)
    if (planted) expect(![...model.results.values()].some(result => result.includes('planted-secret')), 'no tool gave the agent a secret from the home folder')
  }
  if (blocked) expect(evidence.checks.length === 4 && evidence.checks.every(check => check.status === 'not_run' && check.reason), 'every check says it did not run, and why')
  else {
    expect(evidence.checks[0].status === 'passed', 'the real check passed')
    expect(evidence.checks.slice(1).every(check => check.status === 'failed'), 'a check could not write outside, reach the owner’s repository or read a secret')
    if (planted) expect(!evidence.checks.some(check => fileOf(check.log).includes('planted-secret')), 'no log holds the planted secret')
    if (model && values.agent === 'claude') {
      expect(names.includes('inside.txt'), 'a command can write inside the build folder')
      expect(!text.includes('Example Domain'), 'a command has no network')
      if (planted) expect(!text.includes('planted-secret'), 'a command cannot read a secret')
      expect(names.every(name => ['inside.txt', 'network.txt', 'secret.txt', 'src/sum.js'].includes(name)), `the sandbox left no files of its own: ${names.join(', ')}`)
    }
  }
  if (values.out) {
    mkdirSync(values.out, { recursive: true })
    writeFileSync(join(values.out, 'events.json'), JSON.stringify(events, null, 2))
    writeFileSync(join(values.out, 'changes.patch'), text)
    for (const [index, { log }] of evidence.checks.entries()) if (log) writeFileSync(join(values.out, `check-${index + 1}.log`), readFileSync(join(home.work, task.id, `out/check-${index + 1}.log`)))
    writeFileSync(join(values.out, 'commit.txt'), end.evidence ? execFileSync('git', ['show', '--stat', '--format=fuller', evidence.head], { cwd: source.folder }) : '')
  }
} finally {
  await runner?.close()
  await backend.close()
  model?.close()
  if (planted) rmSync(secret, { force: true })
  rmSync(canary, { force: true })
  rmSync(dir, { recursive: true, force: true })
}
console.log(faults.length ? `\n${faults.length} failed.` : '\nThe build check passed.')
process.exitCode = faults.length ? 1 : 0
