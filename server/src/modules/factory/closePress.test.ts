import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, startModules } from '../../platform/index.ts'
import { testApp, testPlatform } from '../../platform/testing/index.ts'
import { withFactory } from './testing/bench.ts'

const tell = (note: string) => assert.fail(note)

test('closing an account twice keeps the first end of its press', async t => {
  const modules = withFactory()
  const { platform } = await testApp(modules)
  t.after(() => platform.close())
  const second = await testPlatform({ database: platform.database })
  t.after(() => second.close())
  const handles = startModules(modules, second)
  const close = handles[modules.findIndex(module => module.name === 'factory')]?.erase?.close
  assert.ok(close)
  const id = newId('acct')
  await platform.db.query(
    `insert into factory_presses (account_id, id, project, who, orders, waiting, created_at)
     values ($1, 'press', 'project', 'owner', '[]', '[]', $2)`,
    [id, second.clock.now()],
  )
  const ended = async () => (await platform.db.query<{ ended_at: Date | null }>('select ended_at from factory_presses where account_id = $1', [id])).rows[0]?.ended_at
  const first = second.clock.now()
  await close(id, tell)
  assert.deepEqual(await ended(), first)
  second.clock.advance(1000)
  await close(id, tell)
  assert.deepEqual(await ended(), first)
})
