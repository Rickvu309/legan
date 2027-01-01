import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { migrate } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { bench } from './testing/router.ts'

const ADDED = 'grok'

const storedAs = (s: Awaited<ReturnType<typeof bench>>, id: string, agent: string) => s.platform.db.query('update runs_runs set agent = $2 where id = $1', [id, agent])

test('a run is stored for each agent on the list and for Grok Build, and for no other name', async () => {
  const s = await bench()
  const run = await s.start()
  for (const agent of new Set([...AGENT_IDS, ADDED])) await assert.doesNotReject(storedAs(s, run.id, agent), agent)
  for (const agent of ['somebody', 'Grok', '']) await assert.rejects(storedAs(s, run.id, agent), { code: '23514' })
})

test('the runs that are there stay as they are when the check gets a third agent', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-runs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('_third_agent.sql') })
  await migrate(db, [{ name: 'runs', migrations: pathToFileURL(`${dir}/`) }])
  const store = (id: string, agent: string) => db.query("insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at) values ($1, 'acc_1', 'ses-1', $2, 'Open at nine', 'Open at nine', '[]', 'ses-1', 'done', now())", [id, agent])
  await store('run_claude', 'claude')
  await store('run_codex', 'codex')
  await assert.rejects(store('run_grok', ADDED), { code: '23514' })
  const stored = async () => (await db.query("select to_jsonb(r) as run, r.xmin::text as unit, pg_relation_filenode('runs_runs') as file from runs_runs r order by id")).rows
  const before = await stored()

  const applied = await migrate(db, [{ name: 'runs', migrations: all }])
  assert.equal(applied.length, 1)
  assert.match(applied[0] ?? '', /^runs\/\d{3}_third_agent\.sql$/)
  assert.equal(before.length, 2)
  assert.deepEqual(await stored(), before)
  await store('run_grok', ADDED)
})

test('a finished run of Grok Build is in every list, with its events, after the server starts again', async () => {
  const before = await bench()
  const laptop = await before.computer('laptop')
  const run = await before.start()
  const [spec] = await before.claim(laptop)
  assert.ok(spec)
  await before.finish(laptop, run.id, spec.leaseToken)
  await storedAs(before, run.id, ADDED)

  const s = await bench({ database: before.platform.database })
  await s.settled()
  const read = async (path: string) => {
    const answer = await s.request('GET', path, { headers: { ...before.person.headers, 'x-legan-agents': AGENT_IDS.join() } })
    assert.equal(answer.status, 200)
    return answer.json()
  }
  const { run: shown } = (await read(`/api/runs/${run.id}`)) as { run: { agent: string; state: string } }
  assert.deepEqual([shown.agent, shown.state], [ADDED, 'done'])
  const { events } = (await read(`/api/runs/${run.id}/events`)) as { events: { type: string }[] }
  assert.ok(events.some(({ type }) => type === 'done'))
  const { records } = (await read('/api/sync/snapshot')) as { records: { collection: string; id: string }[] }
  assert.ok(records.some(({ collection, id }) => collection === 'agentRuns' && id === run.id))
})
