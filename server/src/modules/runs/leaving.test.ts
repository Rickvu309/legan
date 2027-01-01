import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LUNA, modelBench, ONE } from './testing/models.ts'
import { DEEPSEEK } from './testing/order.ts'

type LeavingCase = { name: string; lists: string[][]; chosen: boolean; usual?: string; to: 'account' | 'address' | 'plain address'; gives: string | null; off?: true }

const LEAVING = JSON.parse(readFileSync(new URL('./testing/leavingCases.json', import.meta.url), 'utf8')) as LeavingCase[]

const NAMES = { from: 'First address', address: 'Second address', 'plain address': 'Third address' }
const address = (id: string, name: string, model: string | null) => ({ ...DEEPSEEK, id, name, agent: 'codex', model })
const SOURCES = [address('src-one', NAMES.from, LUNA), address('src-two', NAMES.address, 'big-model'), address('src-three', NAMES['plain address'], null)]

for (const { name, lists: [laptop = [], desktop = []], chosen, usual, to, gives, off } of LEAVING) test(`a job that leaves an own address goes on with the model that the page named: ${name}`, async () => {
  const s = await modelBench({ laptop, desktop }, { same: true, sources: SOURCES })
  const sourceOf = async (label: string) => (await s.candidates()).find(one => one.label === label)?.source ?? ''
  await s.set({ agent: 'codex', models: usual ? { codex: usual } : {} })
  if (off) {
    s.platform.clock.advance(30 * 60_000)
    for (let i = 0; i < 2; i++) await s.codexBeat(s.laptop)
  }
  const first = await s.write({ source: await sourceOf(NAMES.from), model: LUNA, pickedAccount: true, ...(!chosen && { usualModel: true }) })
  assert.equal(!!first.choice?.modelChosen, chosen)
  const { body } = await s.post(`/api/runs/${first.id}/rerun`, { pick: { source: to === 'account' ? ONE : await sourceOf(NAMES[to]), pickedAccount: true }, ifWaiting: true })
  assert.ok(body.run, JSON.stringify(body))
  await s.settled()
  const next = await s.run(body.run.id)
  const keeps = chosen && gives === LUNA
  assert.equal(!!next.choice?.modelChosen, keeps)
  if (off) return assert.equal(next.queuedReason, '“Desktop” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.')
  const given = await s.jobOf(next.id)
  assert.ok(given)
  if (gives) assert.equal(given.job.model, gives)
})
