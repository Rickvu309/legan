import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../cli.mjs'
import { legan } from '../home.mjs'
import { bornAt } from '../hub-service.mjs'
import { hubUse } from '../hub-join.mjs'
import { hubStore } from '../hub-store.mjs'
import { sendHubUsage } from '../hub-usage-send.mjs'
import { hubCount, hubUsed, pairing, pollReport, repository, unnamed } from '../report.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { eventually, setup, withEnv } from './harness.mjs'
import { REPORT } from './whole-report.mjs'

const UNIX = { skip: process.platform === 'win32' && 'stand-in agents and sources with a key are for Linux and macOS' }
const STORED = 'qzqz-made-up-value'
const MARK = '[redacted]'
const LIKE_A_KEY = 'sk-learn-extension-tools-two'
const unstored = value => assert.doesNotMatch(JSON.stringify(value), /qzqz/i)

const COUNT = { ledger: 'ledger-one', names: { c1: 'Desk' }, days: [{ day: '2027-01-02', totals: [{ caller: 'c1', account: 'a1', model: 'big-model', kind: 'chat', fresh: 1, cached: 2, written: 3, output: 4, requests: 5, notCounted: 0 }] }] }

const { caller: _caller, account: _account, ...OWN_TOTAL } = COUNT.days[0].totals[0]
const USED = { mark: 'guest_2', name: 'Mira', ledger: 'ledger-one', days: [{ day: '2027-01-02', totals: [OWN_TOTAL] }] }

const leaves = (value, path = []) => value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => leaves(item, [...path, key])) : [[path, value]]
const swapped = (value, [key, ...rest], put) => Object.assign(Array.isArray(value) ? [...value] : { ...value }, { [key]: rest.length ? swapped(value[key], rest, put) : put(value[key]) })
const at = (value, path) => path.reduce((inner, key) => inner?.[key], value)

test('no field of a report holds a stored value', () => {
  for (const [form, whole] of [[pollReport, REPORT], [pairing, { name: 'Desk', os: 'Linux' }], [hubCount, COUNT], [hubUsed, USED]]) {
    assert.deepEqual(form(whole, [STORED]), whole)
    const texts = leaves(whole).filter(([, value]) => typeof value === 'string')
    for (const [path] of texts) for (const put of [() => STORED, value => `${value}${STORED}`, value => `${STORED}${value}`, value => `${value} ${STORED} ${value}`]) unstored(form(swapped(whole, path, put), [STORED]) ?? null)
    unstored(hubCount({ ...COUNT, names: { [STORED]: 'Desk' } }, [STORED]))
    for (const [path, value] of leaves(whole)) for (const put of [{ [STORED]: STORED }, [STORED]]) unstored(form(swapped(whole, path, () => put), [STORED]) ?? null, value)
  }
})

test('a limit that doesn’t fit is left out, so it never looks like no limit', () => {
  const guest = ['hub', 'state', 'guests', 0]
  const sent = (path, value) => at(pollReport(swapped(REPORT, [...guest, ...path], () => value), []), guest)
  for (const [path, value] of [[['limit', 'tokens', 'max'], 'many'], [['limit', 'tokens'], 'many'], [['limit', 'requests'], '2'], [['limit'], 'none']]) assert.equal('limit' in sent(path, value), false, path.join('.'))
  assert.equal(sent(['limit'], null).limit, null)
  assert.equal('used' in sent(['used', 'tokens'], '7'), false)
})

test('a report names at most five earlier marks of a teammate, each in its own form', () => {
  const before = given => pollReport(swapped(REPORT, ['hub', 'state', 'guests', 0, 'before'], () => given), []).hub.state.guests[0].before
  const marks = Array.from({ length: 7 }, (_, i) => `guest_${i}`)
  assert.deepEqual(before(marks), marks.slice(0, 5))
  assert.deepEqual(before(['made-up', 7, null, 'guest_', 'guest_a b', `guest_${'a'.repeat(65)}`, marks[0]]), [marks[0]])
  assert.equal(before('guest_1'), undefined)
})

test('a field that report.mjs does not name is not sent', () => {
  const more = value => value && typeof value === 'object' ? Array.isArray(value) ? value.map(more) : { ...Object.fromEntries(Object.entries(value).map(([key, item]) => [key, more(item)])), extra: 'words' } : value
  assert.deepEqual(pollReport(more(REPORT), []), REPORT)
  const [agent] = REPORT.agents
  const own = { ...REPORT, accounts: [{ agent: 'codex', method: 'own_provider' }] }
  assert.deepEqual(pollReport({ ...own, agents: [{ ...agent, windowsSandbox: 'elevated', noSandbox: true, ownProvider: true }] }, [STORED]), own)
})

const heardBy = (form, value, secrets = []) => {
  const heard = []
  form(value, secrets, path => heard.push(path))
  return heard
}

test('every form says where a field is that it does not name, and never what the field holds', () => {
  const extra = (value, path) => swapped(value, [...path, 'madeUp'], () => STORED)
  for (const [form, whole, path, said] of [
    [pollReport, REPORT, [], 'madeUp'], [pollReport, REPORT, ['agents', 0], 'agents[].madeUp'], [pollReport, REPORT, ['accounts', 0, 'address'], 'accounts[].address.madeUp'], [pollReport, REPORT, ['proxy'], 'proxy.madeUp'],
    [pollReport, REPORT, ['repos', 0, 'checks', 0], 'repos[].checks[].madeUp'], [pollReport, REPORT, ['hub', 'state', 'callers', 0], 'hub.state.callers[].madeUp'], [pollReport, REPORT, ['hub', 'state', 'guests', 0], 'hub.state.guests[].madeUp'], [pollReport, REPORT, ['hub', 'uses'], 'hub.uses.madeUp'],
    ...[['used'], ['limit'], ['limit', 'tokens']].map(inner => [pollReport, REPORT, ['hub', 'state', 'guests', 0, ...inner], `hub.state.guests[].${inner.join('.')}.madeUp`]), [pollReport, REPORT, ['hub', 'uses', 'limited'], 'hub.uses.limited.madeUp'],
    [repository, REPORT.repos[0], ['checks', 0], 'checks[].madeUp'], [pairing, { name: 'Desk', os: 'Linux' }, [], 'madeUp'], [hubCount, COUNT, ['days', 0, 'totals', 0], 'days[].totals[].madeUp'], [hubUsed, USED, ['days', 0, 'totals', 0], 'days[].totals[].madeUp'],
  ]) {
    assert.deepEqual(heardBy(form, whole), [])
    assert.deepEqual(heardBy(form, extra(whole, path)), [said])
    assert.deepEqual(form(extra(whole, path), [], () => { throw new Error('no') }), whole)
  }
  assert.deepEqual(heardBy(pollReport, { ...REPORT, madeUp: undefined, network: ['words'] }), [])
})

test('the name of a field that is not named is shown only when it is short, plain letters and no stored value', () => {
  for (const name of ['made-up', 'made up', 'madeUp1', 'x'.repeat(33), 'Xqzqzmadeupvalue']) assert.deepEqual(heardBy(pollReport, { agents: [{ [name]: 1 }] }, ['qzqzmadeupvalue']), ['agents[].a field'], name)
  assert.deepEqual(heardBy(hubCount, { ...COUNT, names: { madeUp: 'Desk', 'made up': 'Desk' } }), [])
})

test('a field that is not named is one line in the log of this computer, and in nothing that Legan gets', UNIX, async t => {
  const sent = []
  const { fetch } = globalThis
  t.mock.method(globalThis, 'fetch', (url, options) => { sent.push(String(url), String(options?.body)); return fetch(url, options) })
  const { backend, start } = await setup(t, { network: { address: async () => null, state: async () => ({ tailscale: 'missing', keyExpiresAt: null, blocksIncoming: null, network: null, onlyHere: STORED }) } })
  const { runner, lines } = start({ managed: () => null })
  await eventually(() => lines.some(line => line.includes('onlyHere')), 'the line')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'issue-7' })
  await backend.settled(run.id)
  await runner.close()
  assert.deepEqual(lines.filter(line => line.includes('onlyHere')), ["A report goes out without network.onlyHere, because report.mjs doesn't name it."])
  unstored(lines)
  assert.ok(sent.some(text => text.includes('"network"')) && backend.events(run.id).length)
  assert.doesNotMatch(sent.join('\n'), /onlyHere|report\.mjs|qzqz/)
  await assert.rejects(backend.close(), /network\.onlyHere/)
})

test('a field that was dropped before there was a log is still told once there is one', async () => {
  const backend = await fakeBackend()
  const lines = []
  for (const log of [undefined, line => lines.push(line), line => lines.push(line)]) unnamed(log)('early.madeUp')
  assert.equal(lines.length, 1)
  await assert.rejects(backend.close(), /early\.madeUp/)
})

test('a field with a strict form goes out exactly, or is left out', () => {
  const left = (path, value) => at(pollReport(swapped(REPORT, path, () => value), [STORED]), path)
  for (const [path, otherwise] of [
    [['agents', 0, 'model'], null], [['agents', 0, 'problem']], [['agents', 0, 'settings']], [['agents', 0, 'models', 1]],
    [['accounts', 0, 'plan'], null], [['accounts', 0, 'label']], [['accounts', 0, 'fingerprint'], null], [['accounts', 0, 'mark'], null], [['accounts', 0, 'address', 'host']], [['accounts', 0, 'expiresAt'], null], [['accounts', 0, 'whose']],
    [['sources', 0, 'model'], null], [['sources', 0, 'problem'], null], [['repos', 0, 'defaultBranch'], null], [['repos', 0, 'host']], [['repos', 0, 'tests', 0]], [['repos', 0, 'env', 0]],
    [['hub', 'rev'], null], [['hub', 'state', 'version'], null], [['hub', 'state', 'callers', 0, 'lastUsedAt'], null], [['hub', 'state', 'callers', 0, 'refused'], null], [['hub', 'state', 'guests', 0, 'lastUsedAt'], null], [['hub', 'uses', 'forms', 0]], [['network', 'keyExpiresAt'], null], [['network', 'mark'], null], [['version']], [['running', 0]], [['left', 0, 'resetsAt'], null],
  ]) for (const value of [STORED, `x${STORED.toUpperCase()}`, 'two words\n']) assert.equal(left(path, value), otherwise, `${path.join('.')} with ${value}`)
  for (const path of [['agents', 0, 'id'], ['agents', 0, 'version'], ['accounts', 0, 'agent'], ['sources', 0, 'id'], ['sources', 0, 'host'], ['repos', 0, 'key'], ['hub', 'state', 'accounts', 0, 'id'], ['hub', 'state', 'callers', 0, 'join'], ['hub', 'state', 'guests', 0, 'id'], ['left', 0, 'agent'], ['left', 0, 'window']]) {
    assert.deepEqual(at(pollReport(swapped(REPORT, path, () => STORED), [STORED]), path.slice(0, -2)), [], path.join('.'))
  }
  assert.equal(left(['proxy', 'address'], STORED), undefined)
  for (const name of ['mark', 'state']) assert.equal(Object.hasOwn(pollReport(swapped(REPORT, ['hub', 'uses', name], () => STORED), [STORED]).hub, 'uses'), false)
  assert.equal(pollReport({ ...REPORT, hub: { rev: 'r1', uses: null } }, []).hub.uses, null)
  for (const field of ['version', 'why']) for (const value of [STORED, 'two words\n', null]) assert.equal(pollReport(swapped(REPORT, ['notTaken', field], () => value), [STORED]).notTaken, undefined, `notTaken.${field} with ${value}`)
  assert.equal(pollReport(swapped(REPORT, ['network', 'tailscale'], () => STORED), [STORED]).network, undefined)
  const unknown = { tailscale: 'missing', keyExpiresAt: null, blocksIncoming: null, mark: null, sharing: false }
  assert.deepEqual(pollReport({ ...REPORT, network: unknown }, [STORED]).network, unknown)
  assert.equal(left(['repos', 0, 'env', 0], `ghp_${'a1B2'.repeat(9)}`), undefined)
  assert.equal(pollReport({ ...REPORT, accounts: null }, []).accounts, null)
})

test('each report says anew which newer version this computer does not take', async t => {
  let now = null
  const ctx = await setup(t, { version: '1.0.0', notTaken: () => now })
  ctx.start()
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  await eventually(() => machine().polls > 0, 'the first report')
  assert.equal(machine().notTaken, undefined)
  now = { version: '1.1.0', why: 'not_started' }
  await eventually(() => machine().notTaken, 'the report that says it')
  assert.deepEqual(machine().notTaken, now)
  now = null
  await eventually(() => !machine().notTaken, 'the report that no longer says it')
})

test('a pattern for test files goes out as the server takes it', () => {
  const patterns = ['checks/\u200d**', '\u{1f469}\u200d\u{1f4bb}/**', 'a\u00ad/**', '\ue000/**']
  const shown = tests => pollReport(swapped(REPORT, ['repos', 0, 'tests'], () => tests), [STORED]).repos[0].tests
  assert.deepEqual(shown(patterns), patterns)
  assert.deepEqual(shown(['a\u202eb', 'a\nb', '\ud800', '', ' ', 'x'.repeat(201), ` ${'x'.repeat(200)} `]), [` ${'x'.repeat(200)} `])
})

test('a word that looks like a key takes no agent, model, account or repository out of a report', () => {
  const alike = [['agents', 0, 'model'], ['agents', 0, 'models', 0], ['accounts', 0, 'address', 'host'], ['sources', 0, 'host'], ['sources', 0, 'model'], ['repos', 0, 'defaultBranch'], ['repos', 0, 'tests', 0]]
    .reduce((report, path) => swapped(report, path, () => LIKE_A_KEY), swapped(REPORT, ['repos', 0, 'key'], () => `github.com/acme/${LIKE_A_KEY}`))
  assert.deepEqual(pollReport(alike, [STORED]), alike)
  const named = [['agents', 0, 'name'], ['sources', 0, 'name'], ['repos', 0, 'name'], ['hub', 'state', 'accounts', 0, 'label']].reduce((report, path) => swapped(report, path, () => LIKE_A_KEY), REPORT)
  const shown = pollReport(named, [STORED])
  assert.deepEqual([shown.agents[0].name, shown.sources[0].name, shown.repos[0].name, shown.hub.state.accounts[0].label], [MARK, MARK, MARK, MARK])
})

test('a report goes out without a field that cannot be read', () => {
  const { left: _left, ...rest } = REPORT
  for (const value of [undefined, null, 'words', 7, {}]) assert.deepEqual(pollReport({ ...REPORT, left: value }, [STORED]), rest)
  for (const value of [null, 'words', 7, {}, { agent: 'codex' }]) assert.deepEqual(pollReport({ ...REPORT, left: [value, ...REPORT.left] }, [STORED]), REPORT)
})

test('a hidden name still fits the length that Legan takes', () => {
  const secrets = ['12345678']
  const [{ name, install, checks }] = pollReport({ repos: [{ key: 'git.example.com/a/b', name: `${'x'.repeat(92)}12345678`, install: `${'x'.repeat(492)}12345678`, checks: [{ name: `${'x'.repeat(72)}12345678`, command: 'npm test' }] }] }, secrets).repos
  assert.deepEqual([name.length, install.length, checks[0].name.length], [100, 500, 80])
})

test('a runner reports no stored value, from its agents, accounts, sources, repositories and hub', UNIX, async t => {
  withEnv(t, { ANTHROPIC_BASE_URL: `https://${STORED}.example.com/${STORED}` })
  const { backend, commands, config, dir, home, start } = await setup(t, { backend: { me: { sources: true } } })
  commands.claude = fakeAgent(dir, 'own-claude', `
if (process.argv.includes('--version')) { console.log('2.1.400 (Claude Code) ${STORED}'); process.exit(0) }
if (process.argv[2] === 'auth') console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'a@b.org', orgId: '${STORED}', subscriptionType: '${STORED}', loginExpiresAt: '${STORED}' }))`)
  commands.codex = fakeAgent(dir, 'own-codex', `
if (process.argv.includes('--version')) { console.log('codex-cli 0.150.0'); process.exit(0) }
if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT ${STORED}'); process.exit(0) }
if (process.argv[2] === 'debug') { console.log(JSON.stringify({ models: [{ slug: '${STORED}', visibility: 'list' }, { slug: 'gpt-made-up', visibility: 'list' }] })); process.exit(0) }`)
  home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: `made ${STORED}`, address: 'https://ai.example.net/v1', key: STORED, model: STORED, rev: 1 } })
  mkdirSync(join(dir, 'empty'))
  home.writeRepos([{ key: 'git.example.com/a/one', path: join(dir, 'empty'), name: `name ${STORED}`, defaultBranch: STORED, host: 'other', install: `npm ci ${STORED}`, checks: [{ name: STORED, command: `npm test ${STORED}`, online: false }], tests: [`${STORED}/**`] }])
  const store = hubStore(home)
  store.saveAccounts([{ id: 'a1', kind: 'key', label: `label ${STORED}`, form: 'anthropic', address: 'https://provider.example', key: 'made-up-provider-key', models: null, on: true }])
  store.saveJoined([{ id: 'join_1', name: `caller ${STORED}`, hash: 'c'.repeat(64), device: { id: 'n3', user: '7' } }])
  store.saveGuests([{ id: 'guest_1', name: `guest ${STORED}`, computer: STORED, hash: 'd'.repeat(64), device: { id: 'n4', user: '8' }, invite: 'invite_1' }])
  hubUse(home).save({ join: 'guest_2', by: 'code', name: `owner ${STORED}`, address: '127.0.0.1:9', device: { id: 'n5', user: '9' }, key: 'made-up-key-of-a-guest' })
  store.setLive({ pid: process.pid, started: await bornAt(process.pid), address: '127.0.0.1:5000' })
  const { lines } = start({ managed: () => null })
  const machine = () => backend.machines.get(config.machineId)
  await eventually(() => machine().accounts && machine().repos?.[0].problem && machine().hub?.state && machine().hub.uses && machine().sources && machine().looked && machine().agents.some(({ models }) => models), 'a full report')
  const { agents, accounts, repos, hub, sources, running, version, github, proxy } = machine()
  unstored({ agents, accounts, repos, hub, sources, running, version, github, proxy, lines })
  assert.deepEqual([hub.state.guests, hub.uses], [[{ id: 'guest_1', name: `guest ${MARK}`, computer: MARK, lastUsedAt: null, by: 'code', limit: null, used: null, reached: false, change: null }], { mark: 'guest_2', name: `owner ${MARK}`, state: 'silent' }])
  assert.deepEqual(agents.find(({ id }) => id === 'codex').models, ['gpt-made-up'])
  assert.deepEqual([repos[0].name, repos[0].defaultBranch, hub.state.accounts[0].label, sources[0].name, sources[0].model], [`name ${MARK}`, null, `label ${MARK}`, `made ${MARK}`, null])
})

test('the name of a computer that is connected holds no stored value', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-report-'))
  const backend = await fakeBackend()
  t.after(async () => { await backend.close(); rmSync(dir, { recursive: true, force: true }) })
  const home = legan(dir)
  home.writeSources({ own: { address: 'https://models.example', key: STORED } })
  const said = []
  t.mock.method(console, 'log', (...words) => said.push(words.join(' ')))
  assert.equal(await main(['pair', backend.pairingCode(), '--server', backend.url, '--name', `Desk ${STORED}`], home), 0)
  assert.deepEqual([[...backend.machines.values()].map(({ name }) => name), home.readConfig().name], [[`Desk ${MARK}`], `Desk ${MARK}`])
  unstored(said)
})

test('a model whose name holds a stored value is counted without its name, together with the others', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-report-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  home.writeConfig({ server: 'http://127.0.0.1:1', machineId: 'mach_1', name: 'Desk', token: STORED })
  mkdirSync(join(dir, 'hub'))
  writeFileSync(join(dir, 'hub', 'accounts.json'), '{"accounts":[]}')
  const [{ totals: [total] }] = COUNT.days
  const day = new Date().toISOString().slice(0, 10)
  const sent = []
  const ending = new AbortController()
  t.after(() => ending.abort())
  await sendHubUsage({
    home, api: { me: async () => ({ hub: true }), hub: { usage: async body => sent.push(body) } }, log: () => {}, signal: ending.signal,
    read: async () => ({ ledger: 'ledger-one', days: { [day]: [total, { ...total, model: 'other' }, { ...total, model: `a-${STORED}` }, { ...total, model: STORED.toUpperCase() }] } }),
  })
  assert.deepEqual(sent, [{ ledger: 'ledger-one', names: {}, days: [{ day, totals: [total, { ...total, model: 'other', fresh: 3, cached: 6, written: 9, output: 12, requests: 15, notCounted: 0 }] }] }])
})
