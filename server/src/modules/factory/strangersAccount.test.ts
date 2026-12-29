import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { REPO } from './testing/builds.ts'
import { BOTH, listSays } from './testing/otherAgent.ts'
import { setupPresses } from './testing/presses.ts'
import { at, NOTHING_TOLD, people } from './testing/secondPerson.ts'
import { somebodyElse } from './testing/twoPeople.ts'

const NOT_THEIRS = ['account_disconnected', 'The account chosen for this work is no longer in Legan. Choose another account.']

async function bench(router: boolean) {
  const s = await setupPresses()
  s.platform.config.router = router
  const theirs = await s.computer(s.person, 'Theirs', undefined, somebodyElse())
  await theirs.claim([], BOTH)
  await s.desk.claim([], BOTH)
  const accountOn = async (machine: string) => {
    const found = (await s.machines.signIns(s.platform.db, s.person.accountId)).find(one => one.machine === machine && one.agent === 'codex')
    assert.ok(found)
    return found.id
  }
  const opens = (isOpen: boolean) => {
    s.platform.config.openAgents = async () => agent => agent !== 'codex' || isOpen
  }
  return { s, theirs, opens, account: await accountOn(theirs.machineId) }
}

test('with ROUTER=off: a build with somebody else’s account hears the same whether its agent is open or not, and never which agent it is', async t => {
  listSays(t, 'codex', { byChoice: true })
  const { s, account, opens } = await bench(false)
  const pick = { source: `${account}/1`, machine: s.desk.machineId, model: null, chosen: true }
  const said = async (order: string) => (await s.pressAll([order], { pick })).body.press.refused.map(({ reason, text }) => [reason, text])
  const free = await s.add()
  for (const isOpen of [true, false]) {
    opens(isOpen)
    assert.deepEqual(await said(free), [NOT_THEIRS])
  }
})

for (const router of [true, false]) test(`with ROUTER=${router ? 'on' : 'off'}: before a build, somebody else’s account is answered like one that doesn’t exist, whether its agent is open, closed or not chosen`, async t => {
  listSays(t, 'codex', { byChoice: true })
  const { s, account, theirs, opens } = await bench(router)
  const pickOf = (id: string, clicked: boolean) => ({ source: `${id}/1`, machine: s.desk.machineId, model: null, ...(clicked && { chosen: true }) })
  const pressed = async (pick: object, blockedBy: string[]) => {
    const { started, waiting, refused } = (await s.pressAll([await s.add(blockedBy)], { pick })).body.press
    return { started: started.length, waiting: waiting.length, refused: refused.map(({ reason, text }) => [reason, text]) }
  }
  const preview = async (pick: object, kind: string) => (await s.call<object>(s.person, 'POST', '/runs/resolve', { kind, repository: REPO, pick })).body
  for (const isOpen of [true, false]) for (const clicked of [true, false]) {
    opens(isOpen)
    const [stranger, unknown] = [pickOf(account, clicked), pickOf('gone', clicked)]
    const now = `open: ${isOpen}, chosen: ${clicked}`
    for (const blockedBy of [[], [s.id]]) assert.deepEqual(await pressed(stranger, blockedBy), await pressed(unknown, blockedBy), now)
    assert.deepEqual(await preview(stranger, 'build'), await preview(unknown, 'build'), now)
    for (const machine of [s.desk.machineId, theirs.machineId]) {
      const said = JSON.stringify(await preview({ ...stranger, machine }, 'build'))
      for (const secret of [/codex/i, new RegExp(account), new RegExp(theirs.machineId), /Theirs/]) assert.doesNotMatch(said, secret, now)
    }
  }
})

for (const router of [true, false]) {
  for (const isOpen of [true, false]) {
    test(`${at(router, 'the turn of a work order in line')} says the same about an account of somebody else as about an unknown one, with its agent ${isOpen ? 'open' : 'closed'}`, async () => {
      const b = await people(router, { delivers: true })
      const line = async (id: string) => {
        const order = await b.s.add([b.s.id])
        assert.deepEqual((await b.s.pressAll([order], { pick: { source: `${id}/1`, machine: b.s.desk.machineId, model: null, chosen: true } })).body.press.waiting, [order])
        return order
      }
      const unknown = await line('gone')
      const inLine: [AgentId, string][] = []
      for (const agent of AGENT_IDS) {
        inLine.push([agent, await line(b.accountOf(b.theirs.machineId, agent))])
      }
      b.opens(() => isOpen)
      await b.merge()
      const expected = await b.s.why(unknown)
      assert.equal(expected?.kind, 'refused')
      const told: Record<string, string[]> = {}
      for (const [agent, order] of inLine) {
        const why = await b.s.why(order)
        told[agent] = isDeepStrictEqual(why, expected) ? [] : [`unlike an unknown account: ${JSON.stringify([why, expected])}`]
      }
      assert.deepEqual(told, NOTHING_TOLD)
    })
  }
}
