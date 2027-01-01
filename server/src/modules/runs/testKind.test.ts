import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubReport, SourcePick } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO } from './testing/router.ts'

const HUB: HubReport = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))

async function world({ signedIn = true, lends = false } = {}) {
  const open = new Set<string>()
  const s = await bench({ hub: { mode: 'list', accounts: open } })
  open.add(s.person.accountId)
  const [builder, helper] = [await s.pair(s.person.accountId, 'Builder'), await s.pair(s.person.accountId, 'Helper')]
  const beat = async () => {
    await s.poll(builder, signedIn ? [account('claude', MARK), account('codex', null)] : [], [], signedIn ? AGENTS : OUT, { sources: [KEY], hub: { rev: null, state: null } })
    await s.poll(helper, [account('claude', OTHER)], [], AGENTS, { hub: { rev: null, state: HUB }, proxy: lends ? { address: '100.64.0.9:47810', name: null } : null })
  }
  await beat()
  const joinHub = async () => {
    const ok = async (method: string, path: string, init: object) => {
      const res = await s.request(method, path, init)
      assert.ok(res.ok, `${path} ${res.status}`)
      return res.status === 204 ? null : res.json()
    }
    const { join: { id } } = await ok('PUT', `/api/machines/${builder.machineId}/hub`, { headers: s.person.headers, body: { hub: helper.machineId } }) as { join: { id: string } }
    await ok('POST', '/api/runner/hub/offer', { token: builder.token, body: { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' } })
    await ok('POST', '/api/runner/hub/answer', { token: helper.token, body: { join: id, joined: true } })
    return `claude/hub/${helper.machineId}`
  }
  const ownAddress = async () => {
    const row = (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'aiSources' && r.data)
    assert.ok(row?.data)
    return { id: row.id, source: String(row.data['source']) }
  }
  let n = 0
  const start = (pick: SourcePick | null, used: string, sessionId = `test-run-${++n}`) => s.runs.start(s.person.accountId, {
    startedBy: s.person.accountId, sessionId, requestId: `test-${++n}`, message: 'Test attempt 1', prompt: 'Choose commands.', pick, machineId: builder.machineId,
    work: { action: 'test', order: 'wo-1', key: 'WO-1', attempt: 1, testRun: `run-${n}`, repository: REPO, commit: 'b'.repeat(40), cases: ['case-1'], account: used, proxy: null },
  })
  const placedOn = async (id: string) => (await s.platform.db.query<{ machine_id: string }>('select machine_id from runs_runs where id = $1', [id])).rows[0]?.machine_id
  const both = async (pick: SourcePick | null, used: string, sessionId: string | null = null) => {
    const said = await s.runs.resolve(s.person.accountId, { kind: 'test', sessionId, pick, repository: REPO, machine: builder.machineId }, { person: s.person.accountId })
    const started = await start(pick, used, sessionId ?? undefined).then(run => ({ run }), (error: unknown) => ({ error }))
    if ('error' in started) assert.ok(started.error instanceof HttpError, String(started.error))
    return {
      asked: said.refused ? [said.refused.reason, said.refused.text] : [said.chosen?.source, said.chosen?.machine],
      started: 'error' in started ? [(started.error as HttpError).code, (started.error as HttpError).message] : [started.run.choice?.source, await placedOn(started.run.id)],
    }
  }
  return { ...s, builder, helper, joinHub, start, ownAddress, both }
}

const ITS_OWN = ['only_its_own_account', 'An agent tests only with the Claude Code account of the computer that built the attempt. Sign in to it there, then try again.']
const NOT_CODEX = ['needs_claude', 'Only Claude Code can test an attempt for now. Codex can’t yet.']

type World = Awaited<ReturnType<typeof world>>

const CASES: Record<string, { given?: Parameters<typeof world>[0]; ask: (s: World) => Promise<[SourcePick | null, string]>; gives: (s: World) => unknown[] }> = {
  'its own account': {
    ask: async s => { const own = await s.keyOf(s.builder, 'claude'); return [{ source: own.source, machine: s.builder.machineId }, own.id] },
    gives: s => [`claude/mark/${MARK}`, s.builder.machineId],
  },
  'a hub that was picked': {
    ask: async s => { const hub = await s.joinHub(); return [{ source: hub, machine: s.builder.machineId }, hub] },
    gives: () => ITS_OWN,
  },
  'a hub in the settings': {
    ask: async s => { const hub = await s.joinHub(); await s.set({ routes: { build: { agent: 'claude', source: hub, model: null } } }); return [null, hub] },
    gives: () => ITS_OWN,
  },
  'a hub because there is no sign-in': {
    given: { signedIn: false },
    ask: async s => { const hub = await s.joinHub(); return [null, hub] },
    gives: () => ITS_OWN,
  },
  'an address of the person’s own': {
    ask: async s => { const own = await s.ownAddress(); return [{ source: own.source, machine: s.builder.machineId }, own.id] },
    gives: () => ITS_OWN,
  },
  'an account another computer lends': {
    given: { signedIn: false, lends: true },
    ask: async s => { const lent = await s.keyOf(s.helper, 'claude'); return [{ source: lent.source, machine: s.builder.machineId }, lent.id] },
    gives: () => ITS_OWN,
  },
  'Codex': {
    ask: async s => { const codex = await s.keyOf(s.builder, 'codex'); return [{ source: codex.source, machine: s.builder.machineId }, codex.id] },
    gives: () => NOT_CODEX,
  },
}

for (const [name, { given, ask, gives }] of Object.entries(CASES)) {
  test(`asking where a test would run and starting it give one answer: ${name}`, async () => {
    const s = await world(given)
    const { asked, started } = await s.both(...await ask(s))
    assert.deepEqual({ asked, started }, { asked: gives(s), started: gives(s) })
  })
}

test('another agent that can test, set for builds with a hub, is told to test with its own account', async t => {
  const { can } = LIST.codex
  t.after(() => void Object.assign(LIST.codex, { can }))
  Object.assign(LIST.codex, { can: { ...can, agentTests: true } })
  const s = await world()
  const source = (await s.joinHub()).replace('claude', 'codex')
  await s.set({ routes: { build: { agent: 'codex', source, model: null } } })
  const { asked, started } = await s.both(null, source)
  const told = ITS_OWN.map(text => text.replace('Claude Code', 'Codex'))
  assert.deepEqual({ asked, started }, { asked: told, started: told })
})

test('a second test of the same run looks at what is set now, not at what the first one ran on, asked or started', async () => {
  const s = await world()
  await s.set({ routes: { build: { agent: 'claude', source: `claude/mark/${MARK}`, model: 'opus' } } })
  const own = await s.keyOf(s.builder, 'claude')
  const first = await s.start({ source: own.source, machine: s.builder.machineId, model: 'haiku' }, own.id, 'test-again')
  await s.runs.stop(s.person.accountId, first.id)
  const said = await s.runs.resolve(s.person.accountId, { kind: 'test', sessionId: 'test-again', pick: null, repository: REPO, machine: s.builder.machineId }, { person: s.person.accountId })
  const second = await s.start(null, own.id, 'test-again')
  assert.deepEqual([said.chosen?.model, said.chosen?.reason, said.chosen?.source], ['opus', 'your_setting', `claude/mark/${MARK}`])
  assert.deepEqual([second.model, second.choice?.reason, second.choice?.source], ['opus', 'your_setting', `claude/mark/${MARK}`])
})

test('a test that would run on something else than was asked for says so in its own words', async () => {
  const s = await world()
  await assert.rejects(s.start(null, 'another-account'), { code: 'target_changed', message: 'What this test runs on has changed. Look at it again, then try again.' })
})
