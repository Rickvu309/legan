import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubAccount } from '../../../../shared/index.ts'
import type { StartInput } from './index.ts'
import { key, moveBench, report } from './testing/hubMove.ts'
import { PAID } from './testing/order.ts'

const FREE = key('old-1', 'Local model', 'local')
const BEFORE: Record<Before, HubAccount[]> = { free: [FREE], cost: [key('old-1', 'DeepSeek')], 'free, then a key': [FREE, key('old-9', 'Qwen')], 'a key, then free': [key('old-1', 'DeepSeek'), key('old-9', 'Local model', 'local')], unknown: [] }
type Before = 'free' | 'cost' | 'free, then a key' | 'a key, then free' | 'unknown'
const YES = ['pair', 'agent', 'none'] as const
type Yes = (typeof YES)[number]
type When = 'move' | 'late' | 'stay'
const NEEDS = ['hub', 'account', 'model'] as const

function comesAlong(need: (typeof NEEDS)[number], before: Before, when: When, yes: Yes): boolean {
  const cost = before === 'cost'
  if (need === 'account') return when === 'stay' ? cost || before === 'a key, then free' : yes === 'pair'
  return cost || yes === 'agent'
}

async function whoComesAlong(before: Before, when: When, yes: Yes) {
  const NEW = key('new-1', 'New')
  const s = await moveBench({ desktopHas: before === 'unknown' ? [FREE] : BEFORE[before], studioHas: when === 'move' ? [NEW] : when === 'stay' ? [key('new-1', 'New', 'local')] : [] })
  const model = 'opus'
  const order = { source: s.DESK, account: 'old-1', paid: { at: PAID } }
  await s.set({ order: { claude: [order] }, routes: { document: { agent: 'claude', source: s.DESK, model: null }, chat: { agent: 'claude', source: s.DESK, model } } })
  s.sleeps('desktop')
  const picks = [{ source: s.DESK }, { source: s.DESK, account: 'old-1' }, { source: s.DESK, model }] as StartInput['pick'][]
  const jobs: string[] = []
  for (const [i, pick] of picks.entries()) jobs.push((await s.start({ documentId: `doc-${i}`, pick })).id)
  if (before === 'unknown') {
    delete s.on.desktop.asleep
    s.on.desktop.report = report([])
    await s.beat('desktop')
    s.sleeps('desktop')
  }
  const said = (to: string, pair: string) => (yes === 'none' ? {} : { [yes === 'agent' ? 'claude' : pair]: { to, paid: true } })
  const places = async () => {
    const { order: { claude }, routes } = await s.stored() as { order: { claude: { source: string }[] }; routes: Record<'document' | 'chat', { source: string }> }
    const waiting = await Promise.all(jobs.map(async id => (await s.bound(id))?.source))
    return NEEDS.map((need, i) => [need, [routes.document.source, claude[0]?.source, routes.chat.source][i], waiting[i]])
  }
  const now = async () => s.ask('POST', `/hub-plan/${await s.planId()}/now`)
  const expected = (stays: string, goes: string) => NEEDS.map(need => (comesAlong(need, before, when, yes) ? [need, goes, goes] : [need, stays, stays]))
  if (when === 'stay') {
    const mini = await s.pair(s.person.accountId, 'Mini')
    await s.move({ computers: [s.laptop.machineId, mini.machineId], accounts: { 'old-1': { to: 'new-1' } } })
    for (let i = 0; i < 9 && (await s.bound(jobs[0]!))?.source !== s.STUDIO; i++) {
      if (i) assert.deepEqual(await s.beat('laptop'), [])
      await s.beat('studio')
      s.platform.clock.advance(1000)
    }
    assert.deepEqual(await places(), NEEDS.map(need => [need, s.STUDIO, s.STUDIO]))
    s.sleeps('studio')
    const KEY = BEFORE[before][0]?.kind === 'key' ? 'old-1' : 'old-8'
    s.on.desktop.report = report([key(KEY, 'Key')])
    delete s.on.desktop.asleep
    await s.beat('desktop')
    await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
    if (yes !== 'none') await s.ask('PUT', '/hub-plan', { plan: await s.planId(), hub: s.desktop.machineId, computers: [s.laptop.machineId], from: s.studio.machineId, accounts: said(KEY, 'new-1') })
    await s.go(8)
    return [await places(), expected(s.STUDIO, s.DESK)]
  }
  if (when === 'move') {
    await s.move({ accounts: said('new-1', 'old-1') })
    await now()
    await s.go(8)
    return [await places(), expected(s.DESK, s.STUDIO)]
  }
  await s.move()
  await now()
  await s.go(6)
  assert.ok((await s.plan())?.from?.endedAt)
  assert.deepEqual(await places(), NEEDS.map(need => [need, s.DESK, s.DESK]))
  s.on.studio.report = report([NEW])
  await s.go(1)
  if (yes !== 'none') await s.ask('PUT', '/hub-plan', { plan: await s.planId(), hub: s.studio.machineId, computers: [s.laptop.machineId], from: s.desktop.machineId, accounts: said('new-1', 'old-1') })
  await s.go(3)
  return [await places(), expected(s.DESK, s.STUDIO)]
}

for (const when of ['move', 'stay', 'late'] as const) for (const before of Object.keys(BEFORE) as Before[])
  test(`${when}: work begins to cost only with a yes for that work (at the old hub: ${before})`, async () => {
    await Promise.all(YES.map(async yes => {
      const [seen, expected] = await whoComesAlong(before, when, yes)
      assert.deepEqual(seen, expected, `yes: ${yes}`)
    }))
  })
