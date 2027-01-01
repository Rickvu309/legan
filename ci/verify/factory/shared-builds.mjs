import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { legan } from '../../../runner/home.mjs'
import { letSandboxStart } from '../../../runner/install/let-sandbox-start.mjs'
import { SHARED_PATH } from '../../../runner/shared.mjs'
import { fakeAgent } from '../../../runner/test/fake-agents.mjs'
import { git, pullRequests } from './bench.mjs'
import { requestId, until } from './world.mjs'

const ENTRY = String.raw`
const fs = require('node:fs')
const assert = require('node:assert/strict')
if (process.argv.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0) }
if (process.argv.includes('sandbox')) {
  const file = /"([^"]+\/inside\.txt)"/.exec(process.argv.at(-1))
  if (file) fs.writeFileSync(file[1], 'legan')
  process.exit(0)
}
if (!process.argv.includes('exec')) process.exit(0)
let input = ''
process.stdin.on('data', chunk => input += chunk).on('end', () => {
  const first = input.includes('first-shared-build')
  const name = first ? 'first' : 'second'
  const own = process.env.HOME + '/shared-build-marker'
  assert.equal(fs.existsSync(own), false)
  assert.equal(fs.readFileSync('installed.txt', 'utf8'), 'ready')
  fs.writeFileSync(own, name)
  fs.writeFileSync('built.txt', name)
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { id: 'one', type: 'agent_message', text: 'Built.' } }) + '\n')
  process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1, cached_input_tokens: 0 } }) + '\n')
})
`

export async function sharedBuilds(w) {
  await letSandboxStart({ path: SHARED_PATH, sudo: process.env.CI === 'true' })
  const { checkout } = w.bench
  writeFileSync(join(checkout, '.gitignore'), 'installed.txt\n')
  git(checkout, 'add', '.gitignore')
  git(checkout, 'commit', '-qm', 'Ignore installed packages')
  git(checkout, 'push', '-q', 'origin', 'main')
  const first = await w.order('first-shared-build')
  const second = await w.order('second-shared-build')
  const member = await w.member()
  const team = 'stock-room-team'
  const shared = await w.write([
    { collection: 'teams', id: team, op: 'put', data: { name: 'Stock room', access: 'open', members: ['mv'] } },
    { collection: 'projects', id: await w.project(), op: 'patch', data: { team } },
  ])
  assert.deepEqual(shared.results.map(one => one.status), ['applied', 'applied'])
  const desk = w.bench.computers.build
  desk.env.LEGAN_CODEX = fakeAgent(desk.home, 'shared-codex', ENTRY)
  const owner = await w.connect('build')
  await w.legan('build', ['repo', 'add', w.bench.checkout, '--install', 'printf ready > installed.txt'])
  legan(desk.env.LEGAN_HOME).writeSources({ 'fixture-local': { name: 'Local model', agent: 'codex', protocol: 'openai-responses', address: 'http://127.0.0.1:8030', model: 'gpt-5.4-mini' } })
  await until(async () => (await w.all('aiSources')).find(one => one.data.machine === owner.machine), 'the AI address to appear on the shared desk')
  const [address] = (await w.all('aiSources')).filter(one => one.data.machine === owner.machine)
  const { id: entry } = address
  await w.database("update machines_computers set audience = 'workspace' where id = $1", [owner.machine])
  const target = { machine: owner.machine, account: entry, source: address.data.source, model: 'gpt-5.4-mini' }
  for (const [order, who] of [[first, w.api], [second, member.api]]) {
    const pressed = await w.press(order, target, requestId(), who)
    assert.equal(pressed.status, 200, pressed.message)
    const ended = await w.ended(order)
    assert.equal(ended.state, 'done', ended.error)
    assert.ok(ended.evidence.files.some(({ path }) => path === 'built.txt'))
  }
  await w.accept(second)
  const sent = await w.deliver(second, 1, requestId(), member.api)
  assert.equal(sent.status, 200, sent.message)
  assert.equal((await w.delivered(second)).state, 'delivered')
  const [pull] = pullRequests(desk.home)
  assert.match(pull.body, /from this computer’s GitHub account/)
  assert.match(pull.body, /Requested by `Alex`\./)
  assert.doesNotMatch(pull.body, /Requested by `[^\n]*@/)
  return 'Both starters built in the shared repository, each with their own files, and the second starter delivered.'
}
