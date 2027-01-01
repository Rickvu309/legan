import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { keepsDefault, MODEL, pickOf, seenIn, seenOf, type Ways } from '../runs/testing/defaultModel.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { againId } from './goesOn.ts'
import { answer, asker, office, oldChat } from './testing/asks.ts'
import { PRICES, TO } from './testing/work.ts'

async function subagent(isChosen: boolean) {
  const s = await office()
  await s.settings({ agent: 'claude', model: isChosen ? 'haiku' : MODEL })
  const main = await s.main({ message: isChosen ? 'Compare them with Opus' : 'Compare them' })
  const { session, run } = await s.started(main.id, isChosen ? { pick: { agent: 'claude', model: MODEL } } : {})
  return { s, main: main.id, session, run }
}

const WAYS: Ways = {
  'the next message of a chat': async isChosen => {
    const s = await office()
    await oldChat(s, TO, undefined, { pick: pickOf(isChosen) })
    return seenOf(s.platform.db, (await s.main({ sessionId: TO, pick: null })).id)
  },
  'a message that is taken back and sent again': async isChosen => {
    const s = await office()
    const { sessionId } = await s.main({ pick: pickOf(isChosen) })
    return seenIn((await s.runs.chats.progress(s.platform.db, s.me, [sessionId]))[0]?.moved)
  },
  'a sub-agent': async isChosen => {
    const { s, run } = await subagent(isChosen)
    return seenOf(s.platform.db, run)
  },
  'the next message to a sub-agent': async isChosen => {
    const { s, main, session, run } = await subagent(isChosen)
    await s.done(await s.works(run))
    s.platform.clock.advance(1)
    return seenOf(s.platform.db, (await s.started(main, { to: session, task: 'And the other one' })).run)
  },
  'a sub-agent that goes on after its computer restarted': async isChosen => {
    const { s, session, run } = await subagent(isChosen)
    await s.report(await s.works(run), [{ type: 'failed', error: 'Raw words', reason: 'runner_restarted' }])
    await s.drain()
    const again = (await turnsIn(s.platform.db, s.me, session)).find(({ request }) => request === againId(run as RunId))
    assert.ok(again)
    return seenOf(s.platform.db, again.id)
  },
  'a question to another chat': async isChosen => {
    const s = await office()
    await oldChat(s, TO, undefined, { pick: pickOf(isChosen) })
    const { copy } = await answer(s, await asker(s), PRICES, 'How much is it?', 'It costs 700.')
    return seenOf(s.platform.db, copy.id)
  },
}

for (const [way, seen] of Object.entries(WAYS)) test(`${way}: a model counts as chosen only when the person chose it, and a default stays a default`, () => keepsDefault(seen))
