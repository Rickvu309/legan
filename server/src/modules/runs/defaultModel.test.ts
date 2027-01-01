import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepsDefault, pickOf, seenOf, type Ways } from './testing/defaultModel.ts'
import { GROK, GROK_BUILD, grokAccount, grokBench } from './testing/grok.ts'
import { HOME, orderBench } from './testing/order.ts'

const WAYS: Ways = {
  'a message of the person': async isChosen => {
    const s = await orderBench()
    return seenOf(s.platform.db, (await s.start({ pick: pickOf(isChosen) })).id)
  },
  'a chat that is moved to another account by hand': async isChosen => {
    const s = await orderBench()
    const first = await s.start({ pick: pickOf(isChosen) })
    const moved = await s.post(`/api/runs/${first.id}/rerun`, { pick: { source: HOME, pickedAccount: true }, ifWaiting: true })
    assert.ok(moved.body.run, JSON.stringify(moved.body))
    return seenOf(s.platform.db, moved.body.run.id)
  },
}

for (const [way, seen] of Object.entries(WAYS)) test(`${way}: a model counts as chosen only when the person chose it, and a default stays a default`, () => keepsDefault(seen))

test('work that is sent again after the person changed the default takes the default model, and it is no choice', async () => {
  const s = await grokBench({ router: true })
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [grokAccount()], [], [GROK_BUILD])
  const first = await s.start()
  await s.runs.stop(s.person.accountId, first.id)
  await s.set({ agent: GROK, models: { [GROK]: 'model-one' } })
  const again = await s.runs.rerun(s.person.accountId, first.id, { startedBy: s.person.accountId })
  assert.equal(again.agent, GROK)
  assert.deepEqual(await seenOf(s.platform.db, again.id), { model: 'model-one', chosen: false })
})
