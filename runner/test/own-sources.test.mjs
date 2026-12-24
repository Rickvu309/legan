import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { reportSources, sourceCommand } from '../own-sources.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const KEY = 'made-up-key-of-a-person'
const ADDRESS = 'https://ai.example.net/v1'
const managed = () => null

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-own-sources-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  const lines = []
  let seconds = 1_800_000_000
  const say = (args, answers = [], over = {}) => sourceCommand(home, args, { print: line => lines.push(line), managed, now: () => seconds * 1000, terminal: () => ({ ask: async () => answers.shift() ?? '', close() {} }), ...over })
  return { dir, home, lines, say, later: () => { seconds += 60 }, report: () => reportSources(home, { managed }) }
}

test('a source is added by its name, address, key and model, and the report has only the host of it', UNIX, async t => {
  const { home, lines, say, report } = setup(t)
  assert.equal(await say(['add'], ['My gateway', ADDRESS, KEY, 'big-model']), 0)
  const [{ id, rev, ...rest }] = report()
  assert.match(id, /^src-[0-9a-f]{16}$/)
  assert.equal(rev, 1_800_000_000)
  assert.deepEqual(rest, { agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', problem: null })
  assert.equal(statSync(join(home.sources, 'list.json')).mode & 0o777, 0o600)
  await say(['list'])
  assert.ok(lines.includes('My gateway  ai.example.net  big-model'))
  assert.ok(lines.some(line => /costs money per use/.test(line)) && lines.some(line => /can read what the work sends/.test(line)))
  assert.ok(!lines.join('\n').includes(KEY))
})

test('the same name keeps its id and gets a higher number, also after it was removed', UNIX, async t => {
  const { say, later, report, lines } = setup(t)
  await say(['add'], ['My gateway', ADDRESS, KEY])
  const [first] = report()
  await say(['add'], ['my gateway', ADDRESS, `${KEY}-two`])
  const [second] = report()
  assert.deepEqual([second.id, second.rev > first.rev], [first.id, true])
  assert.equal(await say(['remove', 'My', 'gateway']), 0)
  assert.deepEqual(report(), [])
  later()
  await say(['add'], ['My gateway', ADDRESS, KEY])
  assert.deepEqual([report()[0].id, report()[0].rev > second.rev], [first.id, true])
  assert.equal(await say(['remove', 'another']), 1)
  assert.match(lines.at(-1), /No AI source here has that name/)
})

test('a model on this computer needs no key, and one with a key counts as paid', UNIX, async t => {
  const { say, report } = setup(t)
  await say(['add'], ['Local', 'http://127.0.0.1:11434', ''])
  await say(['add'], ['Local with a key', 'http://localhost:4000', KEY])
  assert.deepEqual(report().map(({ name, kind }) => [name, kind]), [['Local', 'local'], ['Local with a key', 'key']])
})

test('a key in a command, a name, a model or an address is refused and never repeated', UNIX, async t => {
  const { say, report, lines } = setup(t)
  for (const args of [['add', KEY], ['add', '--key', KEY], ['add', `--key=${KEY}`]]) assert.equal(await say(args), 64)
  for (const answers of [[`${KEY} gateway`, ADDRESS, KEY], ['sk-made-up', ADDRESS, KEY], ['Gateway', `https://${KEY}.example.net`, KEY], ['Gateway', ADDRESS, KEY, KEY], ['Gateway', `https://person:${KEY}@ai.example.net`, KEY], ['Gateway', `${ADDRESS}?key=${KEY}`, KEY], ['Gateway', ADDRESS, '']]) assert.equal(await say(['add'], answers), 1, answers[0])
  assert.deepEqual(report(), [])
  assert.ok(!lines.join('\n').includes(KEY))
})

test('company settings are reported with the source, and said when it is added', UNIX, async t => {
  const { home, say, lines } = setup(t)
  await say(['add'], ['My gateway', ADDRESS, KEY], { managed: () => '/etc/company.json' })
  assert.match(lines.at(-1), /Company settings on this computer/)
  assert.equal(reportSources(home, { managed: () => '/etc/company.json' })[0].problem, 'company_settings')
})

test('the real command reads the key from its input and prints it nowhere', UNIX, t => {
  const { dir } = setup(t)
  const run = spawnSync(process.execPath, [join(import.meta.dirname, '../cli.mjs'), 'source', 'add', '--name', 'My gateway'], { input: `${ADDRESS}\n${KEY}\n\n`, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_SETUP: '1' } })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.ok(!(run.stdout + run.stderr).includes(KEY))
  assert.ok(readFileSync(join(dir, 'home/sources/list.json'), 'utf8').includes(KEY))
})
