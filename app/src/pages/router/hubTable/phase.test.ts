import assert from 'node:assert/strict'
import test from 'node:test'
import { goesTo, hubsFirst, phaseOf, type PhaseAsk } from './phase.ts'

const ask = (more: Partial<PhaseAsk> = {}): PhaseAsk => ({ id: undefined, known: more.id !== undefined, hubs: [], plan: undefined, chosen: { chooses: false, leaves: false }, ...more })
const CHOOSES = { chooses: true, leaves: false }
const LEAVES = { chooses: false, leaves: true }

test('the page shows what is there: a hub, its setup or the choice', () => {
  const cases: [string, PhaseAsk, string | undefined, string][] = [
    ['nothing yet', ask(), undefined, 'choose'],
    ['a setup goes on', ask({ plan: 'desktop' }), 'desktop', 'choose'],
    ['its page', ask({ id: 'desktop', plan: 'desktop' }), undefined, 'sign_in'],
    ['its hub is there', ask({ id: 'desktop', plan: 'desktop', hubs: ['desktop'] }), undefined, 'hub'],
    ['another computer’s page while a setup goes on', ask({ id: 'laptop', plan: 'desktop' }), 'desktop', 'choose'],
    ['another hub while a setup goes on', ask({ id: 'studio', plan: 'desktop', hubs: ['studio'] }), undefined, 'hub'],
    ['another computer for this hub', ask({ id: 'desktop', hubs: ['desktop'], picks: true }), undefined, 'pick'],
    ['another computer for what is no hub', ask({ id: 'laptop', hubs: ['desktop'], picks: true }), undefined, 'not_found'],
    ['a hub and no setup', ask({ hubs: ['studio'] }), 'studio', 'not_found'],
    ['a computer that is no hub', ask({ id: 'laptop', hubs: ['studio'] }), undefined, 'not_found'],
    ['a computer that is gone', ask({ id: 'gone', known: false, plan: 'gone', hubs: ['studio'] }), undefined, 'not_found'],
    ['choosing while a hub comes on', ask({ id: 'desktop', plan: 'desktop', hubs: ['desktop'], chosen: CHOOSES }), undefined, 'choose'],
    ['choosing while a setup goes on', ask({ plan: 'desktop', chosen: CHOOSES }), undefined, 'choose'],
    ['going back, not yet answered', ask({ id: 'desktop', plan: 'desktop', hubs: ['desktop'], chosen: LEAVES }), undefined, 'sign_in'],
    ['going back, the setup has ended', ask({ id: 'desktop', hubs: ['desktop'], chosen: LEAVES }), undefined, 'leaves'],
  ]
  for (const [name, one, goes, is] of cases) assert.deepEqual([goesTo(one), phaseOf(one)], [goes, is], name)
})

test('the hub that a move leads to comes first, then one that is on and online', () => {
  const [old, own, third] = [{ machine: 'desktop', on: true }, { machine: 'studio', on: true }, { machine: 'mini', on: false }]
  const online = new Set(['studio', 'mini'])
  assert.deepEqual(hubsFirst([old, own, third], online, undefined), ['studio', 'desktop', 'mini'])
  assert.deepEqual(hubsFirst([old, own, third], online, 'mini'), ['mini', 'studio', 'desktop'])
  assert.deepEqual(hubsFirst([third, old, own], new Set(), 'studio'), ['studio', 'mini', 'desktop'])
})
