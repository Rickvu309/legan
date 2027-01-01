import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { keepsDefault, MODEL, pickOf, seenIn, type Ways } from '../runs/testing/defaultModel.ts'
import { setupBuilds } from './testing/builds.ts'
import { setupPresses } from './testing/presses.ts'

const DEEPSEEK = { id: 'src-one', agent: 'claude', name: 'DeepSeek', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }

const WAYS: Ways = {
  'builds that wait in a press': async isChosen => {
    const s = await setupPresses()
    s.platform.config.router = true
    const first = await s.add()
    const second = await s.add([first])
    const { usualModel, model } = pickOf(isChosen)
    assert.equal((await s.pressAll([first, second], { pick: { ...s.pick, model, ...(usualModel && { usualModel }) } })).status, 200)
    const [row] = await s.pressRows()
    return seenIn((row?.waiting as { pick?: SourcePick }[] | undefined)?.[0]?.pick)
  },
  ...Object.fromEntries([undefined, true, false].map(says => [`a build that is moved with the model it has, when the page says ${says === undefined ? 'nothing' : says ? 'only the default' : 'chosen'}`, async (isChosen: boolean) => {
    const s = await setupBuilds()
    s.platform.config.router = true
    const laptop = await s.computer(s.person, 'Laptop')
    const { usualModel, model } = pickOf(isChosen)
    const on = ({ account, machineId: machine }: typeof laptop) => ({ source: `${account}/1`, machine, model })
    assert.equal((await s.call(s.person, 'POST', `/factory/work-orders/${s.id}/attempts`, { requestId: 'one', pick: { ...on(s.desk), ...(usualModel && { usualModel }) } })).status, 200)
    const moved = await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', pick: { ...on(laptop), ...(says !== undefined && { usualModel: says }) } }))
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    const { run } = await s.attempt(2)
    const view = await s.runs.get(s.person.accountId, run as RunId)
    return { model: view?.requestedModel ?? null, chosen: !!view?.choice?.modelChosen }
  }])),
}

for (const [way, seen] of Object.entries(WAYS)) test(`${way}: a model counts as chosen only when the person chose it, and a default stays a default`, () => keepsDefault(seen))

for (const [usualModel, model] of [[undefined, MODEL], [true, DEEPSEEK.model]] as const) test(`the record of a build at an own address names the model that runs: ${model}`, async () => {
  const s = await setupBuilds()
  Object.assign(s.platform.config, { router: true, ownSourcesFor: { mode: 'on', accounts: new Set() } })
  await s.desk.claim([], { sources: [DEEPSEEK] })
  const { records } = await s.records.snapshot(s.person.accountId)
  const source = records.find(({ collection }) => collection === 'aiSources')?.data?.['source'] as string
  const pick: SourcePick = { source, machine: s.desk.machineId, model: MODEL, ...(usualModel && { usualModel }) }
  const sent = await s.call(s.person, 'POST', `/factory/work-orders/${s.id}/attempts`, { requestId: 'one', pick })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  const { target, run } = await s.attempt(1)
  assert.deepEqual([target.model, (await s.runs.get(s.person.accountId, run as RunId))?.requestedModel], [model, model])
})
