import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const SLOW_MS = 5_000
const SIDE_BY_SIDE = 4
const FAMILY = '👨‍👩‍👧‍👦'
const TEXTS = {
  'half a character': 'Desk \ud83d',
  'a NUL': 'Desk\0top',
  'a megabyte': 'a'.repeat(1_000_000),
  'a megabyte of spaces inside': `a${' '.repeat(1_000_000)}a`,
  'ten thousand letters': 'Công văn '.repeat(1_111),
  'only spaces': ' \u00a0\u3000 ',
  'joined emoji': `${FAMILY}👩🏽‍💻🇻🇳`,
  'emoji past every limit': '🙏'.repeat(600),
  'emoji past every limit, one letter on': `x${'🙏'.repeat(600)}`,
  'the year zero': '0000-01-01T00:00:00Z',
  'a day that is not there': '2026-02-30T00:00:00Z',
  'Vietnamese in one form': 'Máy tính của Nguyễn Thị Ánh'.normalize('NFC'),
  'Vietnamese in the other form': 'Máy tính của Nguyễn Thị Ánh'.normalize('NFD'),
  'right-to-left marks': 'Desk \u200f\u200eשולחן',
  'a turned direction': 'Desk \u202egnp.exe',
}
type Kind = keyof typeof TEXTS
const KINDS = Object.keys(TEXTS) as Kind[]

type Paired = { token: string; machineId: MachineId }
type Send = (method: string, path: string, headers: Record<string, string>, body?: unknown) => Promise<{ status: number; code: string | undefined; message: string | undefined; body: unknown; took: number }>
const HUB_AT = '100.64.0.9:47820'
const HEX = 'a'.repeat(64)
const FINE = { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }], running: [], version: LATEST_RUNNER_VERSION, network: { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false } }
const ACCOUNT = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: HEX, mark: HEX, address: null, expiresAt: null }
const SOURCE = { id: 'src-one', agent: 'claude', name: 'Attic', kind: 'key', host: 'attic.example.net:8000', model: null, rev: 1, problem: null }
const REPO = { key: 'github.com/kestrel/catalogue', name: 'catalogue' }
const WINDOW = { agent: 'claude', window: 'five_hour', used: 1, resetsAt: null, agoMs: 0 }
const JOIN = `join_${'0'.repeat(26)}`

const GUEST = `guest_${randomUUID()}`

const guestOf = (over: object) => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [], guests: [{ id: GUEST, name: 'An', computer: null, lastUsedAt: null, by: 'code', limit: { tokens: { max: 5, per: 'day' }, requests: null }, used: { tokens: 1, until: '2027-01-02T00:00:00.000Z' }, reached: false, change: 'one', ...over }] } } })

const REPORTS: Record<string, (v: string) => object> = {
  'agents.id': v => ({ agents: [{ ...FINE.agents[0], id: v }] }),
  'agents.name': v => ({ agents: [{ ...FINE.agents[0], name: v }] }),
  'agents.version': v => ({ agents: [{ ...FINE.agents[0], version: v }] }),
  'agents.model': v => ({ agents: [{ ...FINE.agents[0], model: v }] }),
  'agents.problem': v => ({ agents: [{ ...FINE.agents[0], problem: v }] }),
  'agents.settings': v => ({ agents: [{ ...FINE.agents[0], settings: v }] }),
  'agents.models': v => ({ agents: [{ ...FINE.agents[0], models: [v] }] }),
  running: v => ({ running: [v] }),
  version: v => ({ version: v }),
  'notTaken.version': v => ({ version: '0.0.1', notTaken: { version: v, why: 'went_back' } }),
  'notTaken.why': v => ({ version: '0.0.1', notTaken: { version: LATEST_RUNNER_VERSION, why: v } }),
  checking: v => ({ sources: [SOURCE], checking: [v] }),
  github: v => ({ github: { host: 'github.com', state: v } }),
  'repos.key': v => ({ repos: [{ ...REPO, key: `github.com/kestrel/${v}` }] }),
  'repos.name': v => ({ repos: [{ ...REPO, name: v }] }),
  'repos.defaultBranch': v => ({ repos: [{ ...REPO, defaultBranch: v }] }),
  'repos.host': v => ({ repos: [{ ...REPO, host: v }] }),
  'repos.install': v => ({ repos: [{ ...REPO, install: v }] }),
  'repos.tests': v => ({ repos: [{ ...REPO, tests: [v] }] }),
  'repos.env': v => ({ repos: [{ ...REPO, env: [v] }] }),
  'repos.problem': v => ({ repos: [{ ...REPO, problem: v }] }),
  'repos.checks.name': v => ({ repos: [{ ...REPO, checks: [{ name: v, command: 'npm test' }] }] }),
  'repos.checks.command': v => ({ repos: [{ ...REPO, checks: [{ name: 'test', command: v }] }] }),
  'proxy.address': v => ({ proxy: { address: v, name: null } }),
  'proxy.name': v => ({ proxy: { address: HUB_AT, name: v } }),
  'accounts.method': v => ({ accounts: [{ ...ACCOUNT, method: v }] }),
  'accounts.plan': v => ({ accounts: [{ ...ACCOUNT, plan: v }] }),
  'accounts.label': v => ({ accounts: [{ ...ACCOUNT, label: v }] }),
  'accounts.fingerprint': v => ({ accounts: [{ ...ACCOUNT, fingerprint: v }] }),
  'accounts.mark': v => ({ accounts: [{ ...ACCOUNT, mark: v }] }),
  'accounts.address': v => ({ accounts: [{ ...ACCOUNT, address: { host: v, custom: true } }] }),
  'accounts.expiresAt': v => ({ accounts: [{ ...ACCOUNT, expiresAt: v }] }),
  'sources.id': v => ({ sources: [{ ...SOURCE, id: v }] }),
  'sources.name': v => ({ sources: [{ ...SOURCE, name: v }] }),
  'sources.host': v => ({ sources: [{ ...SOURCE, host: v }] }),
  'sources.model': v => ({ sources: [{ ...SOURCE, model: v }] }),
  'sources.problem': v => ({ sources: [{ ...SOURCE, problem: v }] }),
  'left.window': v => ({ accounts: [ACCOUNT], left: [{ ...WINDOW, window: v }] }),
  'left.resetsAt': v => ({ accounts: [ACCOUNT], left: [{ ...WINDOW, resetsAt: v }] }),
  'network.keyExpiresAt': v => ({ network: { ...FINE.network, keyExpiresAt: v } }),
  'network.mark': v => ({ network: { ...FINE.network, mark: v } }),
  'staysOn.why': v => ({ staysOn: { sleep: { state: 'no', why: v, fix: v }, restart: { state: v, why: null, fix: null }, power: { state: 'yes', why: null, fix: null }, battery: null } }),
  'network.addresses': v => ({ network: { ...FINE.network, addresses: [{ id: v, rev: 1, on: 'this', open: null }] } }),
  'hub.rev': v => ({ hub: { rev: v, state: null } }),
  'hub.address': v => ({ hub: { rev: null, state: { address: v, version: null, accounts: [], callers: [] } } }),
  'hub.version': v => ({ hub: { rev: null, state: { address: HUB_AT, version: v, accounts: [], callers: [] } } }),
  'hub.accounts': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [{ id: 'acc', label: v, kind: 'key', form: 'anthropic', on: true }], callers: [] } } }),
  'hub.accounts.id': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [{ id: v, label: 'Key', kind: 'key', form: 'anthropic', on: true }], callers: [] } } }),
  'hub.allowed': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [], allowed: [{ id: 'c1', name: v }] } } }),
  'hub.allowed.id': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [], allowed: [{ id: v, name: 'mini' }] } } }),
  'hub.guests': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [], guests: [{ id: GUEST, name: v, computer: v, lastUsedAt: v }] } } }),
  'hub.guests.id': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [], guests: [{ id: v, name: 'An', computer: 'Laptop', lastUsedAt: null }] } } }),
  'hub.guests.by': v => guestOf({ by: v }),
  'hub.guests.limit': v => guestOf({ limit: { tokens: { max: 5, per: v }, requests: null } }),
  'hub.guests.used': v => guestOf({ used: { tokens: 1, until: v } }),
  'hub.guests.change': v => guestOf({ change: v }),
  'hub.uses.limited': v => ({ hub: { rev: null, state: null, uses: { mark: GUEST, name: 'Mira', state: 'answers', forms: [], limited: { until: v } } } }),
  'hub.uses.name': v => ({ hub: { rev: null, state: null, uses: { mark: GUEST, name: v, state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] } } }),
  'hub.uses.mark': v => ({ hub: { rev: null, state: null, uses: { mark: v, name: 'Mira', state: 'answers', forms: [] } } }),
  'hub.uses.state': v => ({ hub: { rev: null, state: null, uses: { mark: GUEST, name: 'Mira', state: v, forms: [] } } }),
  'hub.uses.forms': v => ({ hub: { rev: null, state: null, uses: { mark: GUEST, name: 'Mira', state: 'answers', forms: [{ form: v, kind: v }] } } }),
  'hub.callers': v => ({ hub: { rev: null, state: { address: HUB_AT, version: null, accounts: [], callers: [{ join: v, lastUsedAt: v, refused: null }] } } }),
}

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })

async function setup(t: TestContext) {
  const opened: { machines?: MachinesHandle; records?: WorkspaceHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      opened.machines = use(machines)
      opened.records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' } })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  const send: Send = async (method, path, headers, body) => {
    const from = performance.now()
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    const read: unknown = text ? JSON.parse(text) : null
    const error = (read as { error?: { code: string; message: string } } | null)?.error
    return { status: res.status, code: error?.code, message: error?.message, body: read, took: performance.now() - from }
  }
  const person = await testSignIn(app, platform)
  const code = async () => (await opened.machines!.createPairingCode(person.accountId)).code
  const pair = async (name: string) => (await send('POST', '/runner/pair', {}, { code: await code(), name, os: 'Linux' })).body as Paired
  const [desk, laptop] = [await pair('Desk'), await pair('Laptop')]
  const today = platform.clock.now().toISOString().slice(0, 10)
  const usage = (over: object, more: object = {}) => ({ ledger: 'ledger-one', days: [{ day: today, totals: [{ caller: 'hand', account: 'acc', model: 'm', kind: null, fresh: 1, cached: 1, written: 1, output: 1, requests: 1, notCounted: 0, ...over }] }], ...more })
  const used = (over: object, more: object = {}) => ({ mark: GUEST, name: 'Mira', ledger: 'ledger-one', days: [{ day: today, totals: [{ model: 'm', kind: null, fresh: 1, cached: 1, written: 1, output: 1, requests: 1, notCounted: 0, ...over }] }], ...more })
  const path = encodeURIComponent
  const well = (v: string) => path(v.toWellFormed().slice(0, 2_000).toWellFormed())
  const redeem = (over: object) => send('POST', '/runner/grants/redeem', by(desk), { grant: `lgg_${'a'.repeat(43)}`, session: randomUUID(), address: '100.64.0.7', signedIn: [], ...over })
  const steady = async () => {
    const got = await send('POST', '/runner/poll', by(desk), { ...FINE, repos: [REPO], accounts: [ACCOUNT], sources: [SOURCE], hub: { rev: null, state: { address: HUB_AT, version: '0.2.40', accounts: [], callers: [], guests: [] } }, network: { ...FINE.network, addresses: [{ id: 'src-one', rev: 1, on: 'device', open: null }] } })
    assert.equal(got.status, 200, JSON.stringify(got.body))
    await send('POST', '/runner/poll', by(laptop), FINE)
  }
  const stored = async () => {
    const { rows: tables } = await platform.db.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' and (tablename like 'machines%' or tablename like 'workspace%')")
    const found: string[] = []
    for (const { name } of tables) {
      const { rows } = await platform.db.query<{ row: string }>(`select to_jsonb(r)::text as row from ${name} r`)
      if (rows.some(({ row }) => row.includes('\ufffd') || !row.isWellFormed())) found.push(name)
    }
    return found
  }
  const paths: Record<string, (v: string) => Promise<Awaited<ReturnType<Send>>>> = {
    ...Object.fromEntries(Object.entries(REPORTS).map(([field, over]) => [`poll ${field}`, (v: string) => send('POST', '/runner/poll', by(desk), { ...FINE, ...over(v) })])),
    'pair name': async v => send('POST', '/runner/pair', {}, { code: await code(), name: v, os: 'Linux' }),
    'pair os': async v => send('POST', '/runner/pair', {}, { code: await code(), name: 'Desk', os: v }),
    'pair code': v => send('POST', '/runner/pair', {}, { code: v, name: 'Desk', os: 'Linux' }),
    'pair previousToken': async v => send('POST', '/runner/pair', {}, { code: await code(), name: 'Desk', os: 'Linux', previousToken: v }),
    'usage ledger': v => send('POST', '/runner/hub/usage', by(desk), usage({}, { ledger: v })),
    'usage caller': v => send('POST', '/runner/hub/usage', by(desk), usage({ caller: v })),
    'usage account': v => send('POST', '/runner/hub/usage', by(desk), usage({ account: v })),
    'usage model': v => send('POST', '/runner/hub/usage', by(desk), usage({ model: v })),
    'usage kind': v => send('POST', '/runner/hub/usage', by(desk), usage({ kind: v })),
    'usage names': v => send('POST', '/runner/hub/usage', by(desk), usage({}, { names: { hand: v } })),
    'usage name keys': v => send('POST', '/runner/hub/usage', by(desk), usage({}, { names: { [v]: 'Hand' } })),
    'used mark': v => send('POST', '/runner/hub/used', by(laptop), used({}, { mark: v })),
    'used name': v => send('POST', '/runner/hub/used', by(laptop), used({}, { name: v })),
    'used ledger': v => send('POST', '/runner/hub/used', by(laptop), used({}, { ledger: v })),
    'used model': v => send('POST', '/runner/hub/used', by(laptop), used({ model: v })),
    'used kind': v => send('POST', '/runner/hub/used', by(laptop), used({ kind: v })),
    'read used': v => send('GET', `/machines/${well(v)}/hub/used?from=${today}`, person.headers),
    'read used from': v => send('GET', `/machines/${laptop.machineId}/hub/used?from=${well(v)}`, person.headers),
    'remove guest': v => send('DELETE', `/machines/${desk.machineId}/hub/guests/${well(v)}`, person.headers),
    'remove guest hub': v => send('DELETE', `/machines/${well(v)}/hub/guests/${GUEST}`, person.headers),
    'limit guest': v => send('PUT', `/machines/${desk.machineId}/hub/guests/${well(v)}/limit`, person.headers, { limit: null }),
    'limit guest hub': v => send('PUT', `/machines/${well(v)}/hub/guests/${GUEST}/limit`, person.headers, { limit: null }),
    'offer join': v => send('POST', '/runner/hub/offer', by(laptop), { join: v, hash: HEX, address: '100.64.0.7' }),
    'offer hash': v => send('POST', '/runner/hub/offer', by(laptop), { join: JOIN, hash: v, address: '100.64.0.7' }),
    'offer address': v => send('POST', '/runner/hub/offer', by(laptop), { join: JOIN, hash: HEX, address: v }),
    'answer join': v => send('POST', '/runner/hub/answer', by(desk), { join: v, joined: true }),
    'answer refused': v => send('POST', '/runner/hub/answer', by(desk), { join: v, refused: 'tagged' }),
    'choose hub': v => send('PUT', `/machines/${laptop.machineId}/hub`, person.headers, { hub: v }),
    'choose caller': v => send('PUT', `/machines/${well(v)}/hub`, person.headers, { hub: desk.machineId }),
    'stop caller': v => send('DELETE', `/machines/${well(v)}/hub`, person.headers),
    'read usage': v => send('GET', `/machines/${well(v)}/hub/usage?from=${today}`, person.headers),
    'read usage from': v => send('GET', `/machines/${desk.machineId}/hub/usage?from=${well(v)}`, person.headers),
    'read stays on': v => send('GET', `/machines/${well(v)}/stays-on`, person.headers),
    'read others': v => send('GET', `/machines/${well(v)}/others`, person.headers),
    'read addresses': v => send('GET', `/machines/${well(v)}/addresses`, person.headers),
    'read targets': v => send('GET', `/machines/targets?repository=${well(v)}`, person.headers),
    'turn source': v => send('PUT', `/machines/${desk.machineId}/sources/${well(v)}`, person.headers, { on: true }),
    'turn source machine': v => send('PUT', `/machines/${well(v)}/sources/asrc_1`, person.headers, { on: true }),
    'check source': v => send('POST', `/machines/${desk.machineId}/sources/${well(v)}/check`, person.headers),
    'check answer': v => send('POST', '/runner/checks', by(desk), { check: v, result: 'answers' }),
    'hub request machine': v => send('POST', `/machines/${well(v)}/hub/requests`, person.headers, { action: 'hub_on' }),
    'hub request action': v => send('POST', `/machines/${desk.machineId}/hub/requests`, person.headers, { action: v }),
    'read hub requests': v => send('GET', `/machines/${well(v)}/hub/requests`, person.headers),
    'hub request start': v => send('POST', '/runner/hub/requests/start', by(desk), { request: v }),
    'hub request answer': v => send('POST', '/runner/hub/requests/answer', by(desk), { request: v, done: true }),
    'hub request reason': v => send('POST', '/runner/hub/requests/answer', by(desk), { request: `hrq_${randomUUID()}`, failed: v }),
    'tailscale machine': v => send('GET', `/machines/${well(v)}/tailscale`, person.headers),
    'tailscale hub': v => send('GET', `/machines/${desk.machineId}/tailscale?hub=${well(v)}`, person.headers),
    'tailscale sign-in machine': v => send('POST', `/machines/${well(v)}/tailscale/sign-in`, person.headers),
    'tailscale link machine': v => send('POST', `/machines/${well(v)}/tailscale/link`, person.headers),
    'tailscale told request': v => send('POST', '/runner/hub/tailscale', by(desk), { request: v, step: 'joined' }),
    'tailscale told step': v => send('POST', '/runner/hub/tailscale', by(desk), { request: `hrq_${randomUUID()}`, step: v }),
    'tailscale told link': v => send('POST', '/runner/hub/tailscale', by(desk), { request: `hrq_${randomUUID()}`, step: 'link', link: v }),
    'tailscale told reason': v => send('POST', '/runner/hub/tailscale', by(desk), { request: `hrq_${randomUUID()}`, step: 'failed', reason: v }),
    'plan before': v => send('GET', `/machines/${well(v)}/hub/plan`, person.headers),
    'plan hub': v => send('PUT', '/hub-plan', person.headers, { hub: v, computers: [] }),
    'plan computer': v => send('PUT', '/hub-plan', person.headers, { hub: desk.machineId, computers: [v] }),
    'plan again': v => send('POST', `/hub-plan/${well(v)}/again`, person.headers, {}),
    'plan again computer': v => send('POST', `/hub-plan/hpl_${randomUUID()}/again`, person.headers, { machine: v }),
    'plan cancel': v => send('DELETE', `/hub-plan/${well(v)}`, person.headers),
    'connection caller': v => send('POST', `/machines/${well(v)}/connections/${desk.machineId}/check`, person.headers, { way: 'accounts' }),
    'connection holder': v => send('POST', `/machines/${laptop.machineId}/connections/${well(v)}/check`, person.headers, { way: 'accounts' }),
    'connection way': v => send('POST', `/machines/${laptop.machineId}/connections/${desk.machineId}/check`, person.headers, { way: v }),
    'connection start': v => send('POST', '/runner/connections/start', by(laptop), { check: v }),
    'connection redeem ticket': v => send('POST', '/runner/connections/redeem', by(desk), { ticket: v, mark: HEX }),
    'connection redeem mark': v => send('POST', '/runner/connections/redeem', by(desk), { ticket: `lgc_${'a'.repeat(43)}`, mark: v }),
    'connection answer': v => send('POST', '/runner/connections/answer', by(laptop), { check: v, result: 'refused' }),
    'connection answer proved': v => send('POST', '/runner/connections/answer', by(laptop), { check: v, result: 'answered', word: 'w'.repeat(43), mark: HEX }),
    'connection answer result': v => send('POST', '/runner/connections/answer', by(laptop), { check: `con_${randomUUID()}`, result: v }),
    'connection answer word': v => send('POST', '/runner/connections/answer', by(laptop), { check: `con_${randomUUID()}`, result: 'answered', word: v, mark: HEX }),
    'connection answer mark': v => send('POST', '/runner/connections/answer', by(laptop), { check: `con_${randomUUID()}`, result: 'answered', word: 'w'.repeat(43), mark: v }),
    'connect label': v => send('POST', `/machines/${desk.machineId}/accounts`, person.headers, { agent: 'claude', method: 'claude.ai', label: v, person: null }),
    'connect person': v => send('POST', `/machines/${desk.machineId}/accounts`, person.headers, { agent: 'claude', method: v, label: 'x', person: v }),
    'disconnect': v => send('DELETE', `/machines/${desk.machineId}/accounts/${well(v)}`, person.headers),
    'runner disconnect': v => send('DELETE', `/runner/accounts/${well(v)}`, by(desk)),
    'grant open': v => send('POST', '/runner/grants/open', by(desk), { grant: v, address: null }),
    'grant redeem grant': v => redeem({ grant: v }),
    'grant redeem session': v => redeem({ session: v }),
    'grant redeem address': v => redeem({ address: v }),
    'grant redeem method': v => redeem({ signedIn: [{ agent: 'claude', method: v, fingerprint: HEX, expiresAt: null }] }),
    'grant redeem fingerprint': v => redeem({ signedIn: [{ agent: 'claude', method: 'claude.ai', fingerprint: v, expiresAt: null }] }),
    'grant redeem expiresAt': v => redeem({ signedIn: [{ agent: 'claude', method: 'claude.ai', fingerprint: HEX, expiresAt: v }] }),
    'grant handover': v => send('POST', '/runner/grants/handover', by(desk), { session: v }),
    'grant beat': v => send('POST', '/runner/grants/beat', by(desk), { session: v }),
    'remove': v => send('DELETE', `/machines/${well(v)}`, person.headers),
    'pause': v => send('PUT', `/machines/${well(v)}/paused`, person.headers, { paused: false }),
  }
  return { pair, steady, stored, platform, records: opened.records!, person, desk, laptop, send, paths }
}

const REFUSES_THE_REPORT = new Set(['agents.id', 'agents.name', 'agents.version', 'agents.problem', 'running', 'version', 'checking'].map(field => `poll ${field}`))

test('no text breaks a write path, is stored in pieces, is refused without a reason or takes long', async t => {
  const wrong: string[] = []
  const servers = await Promise.all(Array.from({ length: SIDE_BY_SIDE }, () => setup(t)))
  await Promise.all(servers.map(async ({ paths, steady, stored }, own) => {
    for (const [path, run] of Object.entries(paths).filter((_, i) => i % SIDE_BY_SIDE === own)) {
      await steady()
      for (const kind of KINDS) {
        const { status, code, message, took } = await run(TEXTS[kind])
        const at = `${path}, ${kind}: ${status}`
        if (status >= 500) wrong.push(at)
        if (status >= 400 && !(code && message)) wrong.push(`${at} without a reason`)
        if (status !== 200 && path.startsWith('poll ') && !REFUSES_THE_REPORT.has(path)) wrong.push(`${at} costs the whole report`)
        if (took > SLOW_MS) wrong.push(`${at} after ${Math.round(took)} ms`)
      }
      for (const table of await stored()) wrong.push(`${path} left half a character in ${table}`)
    }
  }))
  assert.deepEqual(wrong, [])
  assert.deepEqual(servers.flatMap(({ platform }) => platform.logs.filter(line => line['event'] === 'machines.asks_failed')), [])
})

const ID_PATHS: Record<string, string> = {
  'offer join': 'join', 'answer join': 'join', 'answer refused': 'join', 'choose hub': 'mach', 'choose caller': 'mach', 'stop caller': 'mach', 'read usage': 'mach', 'read used': 'mach', 'remove guest hub': 'mach', 'remove guest': 'guest', 'limit guest hub': 'mach', 'limit guest': 'guest', 'read others': 'mach',
  'read addresses': 'mach', 'turn source': 'asrc', 'turn source machine': 'mach', 'check source': 'asrc', disconnect: 'agac', remove: 'mach', pause: 'mach',
  'connection caller': 'mach', 'connection holder': 'mach',
}

const CHECK_IDS: Record<string, { prefix: string; status: number }> = {
  'check answer': { prefix: 'chk', status: 204 },
  'connection start': { prefix: 'con', status: 403 },
  'connection answer': { prefix: 'con', status: 204 },
  'connection answer proved': { prefix: 'con', status: 204 },
}

const ID_IN_THE_BODY = new Set(['offer join', 'answer join', 'answer refused', 'choose hub'])
const TOO_LARGE = { status: 413, code: 'too_large', message: 'This is too large to send. Make it smaller, then try again.', body: null }
const isTooLarge = (kind: Kind) => Buffer.byteLength(TEXTS[kind]) > 256 * 1024
const NO_SUCH_ADDRESS = { status: 404, code: 'not_found', message: 'Nothing is here.', body: null }

test('an id that is not one gets the answer of an id nobody has, and a NUL in the address the answer of no such address', async t => {
  const { paths, steady } = await setup(t)
  await steady()
  const answers = async (path: string, id: string) => {
    const { status, code, message, body } = await paths[path]!(id)
    return { status, code, message, body: status === 200 ? body : null }
  }
  for (const [path, prefix] of Object.entries(ID_PATHS)) {
    const unknown = await answers(path, `${prefix}_${'0'.repeat(26)}`)
    for (const kind of KINDS) {
      const inTheBody = ID_IN_THE_BODY.has(path)
      const wanted = inTheBody && isTooLarge(kind) ? TOO_LARGE : TEXTS[kind].includes('\0') && !inTheBody ? NO_SUCH_ADDRESS : unknown
      assert.deepEqual(await answers(path, TEXTS[kind]), wanted, `${path}, ${kind}`)
    }
  }
  for (const [path, { prefix, status }] of Object.entries(CHECK_IDS)) {
    const unknown = await answers(path, `${prefix}_${randomUUID()}`)
    assert.equal(unknown.status, status, path)
    for (const kind of KINDS) assert.deepEqual(await answers(path, TEXTS[kind]), isTooLarge(kind) ? TOO_LARGE : unknown, `${path}, ${kind}`)
  }
})

test('a name with joined emoji, either Vietnamese form or right-to-left marks is kept as it was sent', async t => {
  const { records, person, desk, send, pair } = await setup(t)
  for (const kind of ['joined emoji', 'Vietnamese in one form', 'Vietnamese in the other form', 'right-to-left marks'] as const) {
    const name = TEXTS[kind]
    const { machineId } = await pair(name)
    const sent = await send('POST', '/runner/poll', by(desk), { ...FINE, repos: [{ ...REPO, name }], sources: [{ ...SOURCE, name }] })
    assert.equal(sent.status, 200)
    const all = (await records.snapshot(person.accountId)).records
    assert.equal(all.find(r => r.id === machineId)?.data?.['name'], name, kind)
    assert.equal(all.find(r => r.collection === 'aiSources')?.data?.['name'], name, kind)
    assert.deepEqual((all.find(r => r.id === desk.machineId)?.data?.['repos'] as { name: string }[] | undefined)?.map(repo => repo.name), [name], kind)
  }
})

test('one odd text costs its own fact and leaves the rest of the report', async t => {
  const { platform, desk, send } = await setup(t)
  const [half, zero] = [TEXTS['half a character'], TEXTS['the year zero']]
  const { status } = await send('POST', '/runner/poll', by(desk), {
    ...FINE,
    agents: [{ ...FINE.agents[0], model: half }],
    repos: [{ ...REPO, install: half }, { ...REPO, key: 'github.com/kestrel/other', name: half }],
    accounts: [ACCOUNT],
    left: [{ ...WINDOW, resetsAt: zero }],
    sources: [SOURCE, { ...SOURCE, id: 'src-two', name: half }],
  })
  assert.equal(status, 200)
  const { rows: [kept] } = await platform.db.query(
    `select (select json_agg(window_name || ' ' || used || ' ' || coalesce(resets_at::text, 'none')) from machines_plan_windows) as left,
       (select json_agg(local_id) from machines_sources) as sources, (select count(*)::int from machines_accounts where detected is not null) as accounts,
       (select agents->0->'model' from machines_computers where id = $1) as model, (select repos from machines_computers where id = $1) as repos`,
    [desk.machineId],
  )
  assert.deepEqual({ ...kept, repos: (kept?.['repos'] as { name: string; install?: string }[] | undefined)?.map(({ name, install }) => ({ name, install })) }, { left: ['five_hour 1 none'], sources: ['src-one'], accounts: 1, model: null, repos: [{ name: 'catalogue', install: undefined }] })
})

test('a sign-in that ends in the year zero does not take the page of other computers down', async t => {
  const { steady, platform, person, desk, laptop, send } = await setup(t)
  await steady()
  await platform.db.query("update machines_accounts set choice = 'on'")
  assert.equal((await send('POST', '/runner/poll', by(desk), { ...FINE, accounts: [{ ...ACCOUNT, expiresAt: TEXTS['the year zero'] }] })).status, 200)
  assert.equal((await send('GET', `/machines/${laptop.machineId}/others`, person.headers)).status, 200)
})
