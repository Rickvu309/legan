import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStore } from './store.ts'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

test('what a sub-agent finds while the person’s message is being prepared goes with it, and the same for one that is deleted', async () => {
  const s = await bench()
  const { main, session, subs, specs, turns } = await family(s, 2)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Deleted words.' })
  let checks = 0
  await s.runs.start(s.me, { sessionId: session, requestId: 'own-1', message: 'And now?', startedBy: s.me }, {
    still: async () => {
      if (++checks !== 2) return
      await s.done(specs[1]!, { text: 'Came just now.' })
      await s.platform.db.tx(tx => createStore(s.platform).forget(tx, s.me, session, subs[0]!.session))
    },
  })
  const own = (await turns()).at(-1)!
  assert.ok(checks > 2, 'it was prepared again')
  assert.match(own.prompt, /Came just now\./)
  assert.doesNotMatch(own.prompt, /Deleted words/)
})

test('nothing about the sub-agents changes between the last look and the start: a stop or a deletion waits', async () => {
  const s = await bench()
  const { main, session, specs } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!)
  const isFree = async () => {
    const { rows } = await s.platform.db.query<{ free: boolean }>("select pg_try_advisory_xact_lock(hashtextextended('subagents:' || $1 || ':' || $2, 0)) as free", [s.me, session])
    return rows[0]!.free
  }
  let during: boolean | null = null
  await s.runs.start(s.me, { sessionId: session, requestId: 'own-1', message: 'And now?', startedBy: s.me }, { also: async () => { during = await isFree() } })
  assert.deepEqual([during, await isFree()], [false, true])
})
