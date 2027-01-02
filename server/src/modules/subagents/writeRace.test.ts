import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { bench } from './testing/bench.ts'
import { clear, firstThen, settle, sideBySide, writesTurn } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

const code = (error: unknown): string => {
  if (error instanceof HttpError) return error.code
  throw error
}

test('a message of the person against the wake-up on two servers: one turn works, the results are told in it once, and no error before a computer has the wake-up', async t => {
  await sideBySide(t, ['the wake-up came first', 'the message came first'], async (s, other, want) => {
    const { main, session, specs, turns } = await family(s, 1)
    await s.done(main)
    await s.done(specs[0]!, { text: 'The answer.' })
    const send = (server: Pick<typeof other, 'runs'>) => server.runs.start(s.me, { sessionId: session, requestId: `own-${session}`, message: 'And now?', startedBy: s.me })
    const writes = await writesTurn(s, session)
    const own = want === 'the message came first'
      ? (await firstThen(other, writes, () => send(other), s.drain))[0]
      : (await firstThen(other, writes, () => other.platform.outbox.drain(), () => send(s)))[1]
    await settle(s, other)
    const all = await turns()
    const live = all.filter(turn => turn.state === 'queued')
    assert.deepEqual(live.map(turn => turn.id), [own.id])
    assert.equal(count(live[0]!.prompt, 'The answer.'), 1)
    const withdrawn = all.filter(turn => turn.reason === 'withdrawn').length
    assert.equal(all.length, 2 + withdrawn)
    await clear(s, session)
    return withdrawn ? 'the wake-up came first' : 'the message came first'
  })
})

test('a message that comes after a computer took the wake-up is refused as for any chat that works', async () => {
  const s = await bench()
  const { main, specs, wakes, write } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!)
  await s.drain()
  const wake = await s.works((await wakes())[0]!.id)
  assert.equal(await write().then(() => 'sent', code), 'session_busy')
  await s.done(wake)
  await write()
})
