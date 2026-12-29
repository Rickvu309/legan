import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { HttpError, type AccountId } from '../../platform/index.ts'
import { REPO } from './testing/builds.ts'
import { BOTH, listSays } from './testing/otherAgent.ts'
import { setupPresses } from './testing/presses.ts'
import { somebodyElse } from './testing/twoPeople.ts'

const NOT_THEIRS = ['account_disconnected', 'The account chosen for this work is no longer in Legan. Choose another account.']

async function bench(router: boolean) {
  const s = await setupPresses()
  s.platform.config.router = router
  const colleague = somebodyElse()
  const theirs = await s.computer(s.person, 'Theirs', undefined, colleague)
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
  return { s, colleague, theirs, opens, account: await accountOn(theirs.machineId), own: await accountOn(s.desk.machineId) }
}

async function saidTo(work: Promise<unknown>): Promise<unknown> {
  try {
    await work
    return 'started'
  } catch (error) {
    assert.ok(error instanceof HttpError, String(error))
    return [error.status, error.code, error.message]
  }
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

for (const router of [true, false]) test(`with ROUTER=${router ? 'on' : 'off'}: a build asked for with an account and an agent together hears the same about somebody else’s account as about one that doesn’t exist`, async t => {
  listSays(t, 'codex', { byChoice: true })
  const { s, account, opens } = await bench(router)
  const said = (id: string, clicked: boolean) => s.inTx(tx => s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO, pick: { source: `${id}/1`, agent: 'codex', machine: s.desk.machineId, model: null, ...(clicked && { chosen: true }) } }, { tx, person: s.person.accountId }))
  for (const isOpen of [true, false]) for (const clicked of [true, false]) {
    opens(isOpen)
    const unknown = await said('gone', clicked)
    assert.deepEqual(await said(account, clicked), unknown, `open: ${isOpen}, chosen: ${clicked}`)
    if (!isOpen) assert.equal(unknown.refused?.reason, 'agent_not_open')
  }
})

test('with the rule on: a second person who names an account of the first one for a build hears the same as about one that doesn’t exist, whether its agent is open or closed', async t => {
  listSays(t, 'codex', { byChoice: true })
  const { s, colleague, theirs, opens, own } = await bench(true)
  const workspace: AccountId = s.person.accountId
  let n = 0
  const pickOf = (id: string) => ({ source: `${id}/1`, machine: theirs.machineId, model: null, chosen: true as const })
  const doors = {
    preview: (id: string) => s.inTx(tx => s.runs.resolve(workspace, { kind: 'build', repository: REPO, pick: pickOf(id) }, { tx, person: colleague })),
    'several builds': (id: string) => s.inTx(async tx => {
      const ask = { sessionId: 'second', repository: REPO, pick: pickOf(id) }
      return (await s.runs.holdBuilds(tx, workspace, colleague, ['second'], async () => [ask])).resolve(ask)
    }),
    build: (id: string) => saidTo(s.runs.start(workspace, {
      startedBy: colleague, sessionId: `second-${++n}`, requestId: `second-${n}`, message: 'Do it.', prompt: 'Build it.', machineId: theirs.machineId, pick: pickOf(id),
      work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } as WorkSpec,
    })),
  }
  for (const [name, ask] of Object.entries(doors)) {
    opens(true)
    const open = await ask(own)
    opens(false)
    assert.deepEqual(await ask(own), open, name)
    assert.notEqual(open, 'started', name)
    assert.doesNotMatch(JSON.stringify(open), /codex|Desk/i, name)
    assert.deepEqual(await ask('gone'), open, name)
    opens(true)
    assert.deepEqual(await ask('gone'), open, name)
  }
})
