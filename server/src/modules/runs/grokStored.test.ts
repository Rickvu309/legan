import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/router.ts'
import { GROK } from './testing/grok.ts'

test('a stored run can belong to Grok Build, and earlier runs keep their agent', async () => {
  const s = await bench({ grokBuild: 'open' })
  const [claude, codex, next] = [await s.start(), await s.start({ pick: { agent: 'codex' } }), await s.start()]
  await assert.doesNotReject(s.platform.db.query('update runs_runs set agent = $2 where id = $1', [next.id, GROK]))
  const { rows } = await s.platform.db.query<{ id: string; agent: string }>('select id, agent from runs_runs order by n')
  assert.deepEqual(rows, [{ id: claude.id, agent: 'claude' }, { id: codex.id, agent: 'codex' }, { id: next.id, agent: GROK }])
})

test('a run can’t be stored for an agent that Legan doesn’t know', async () => {
  const s = await bench({ grokBuild: 'open' })
  const run = await s.start()
  await assert.rejects(s.platform.db.query('update runs_runs set agent = $2 where id = $1', [run.id, 'somebody']), { code: '23514' })
})
