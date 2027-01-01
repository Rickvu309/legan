import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceComputer, SourcePick, SourcePlace } from '../../../../shared/index.ts'
import { SHARED_FROM } from '../machines/testing/install.ts'
import { answerFor, type Known } from './choose.ts'
import { REPO } from './testing/router.ts'

const LUNA = 'gpt-6-luna'

const noHubs = { left: new Map<string, string>(), guests: () => false, ended: () => false }
const free = (machine: string): SourcePlace => ({ source: 'plan', own: 'plan', agent: 'codex', label: 'Plan', machine, machineName: machine, owner: 'me', state: 'ready', on: true, shares: false, costs: false, models: ['other'] })
const KEY: SourcePlace = { ...free('Desk'), source: 'asrc_key/1', own: 'asrc_key/1', label: 'Work key', costs: true, models: [], rev: 1, buildState: 'ready', custom: { kind: 'key', model: LUNA }, audience: { kind: 'workspace', workspace: 'mine', team: null, roles: { me: 'Owner' } } }
const DESK: SourceComputer & Record<string, unknown> = { id: 'Desk', name: 'Desk', owner: 'me', audience: KEY.audience!, state: 'ready', repositories: [REPO], os: 'Ubuntu 24.04', commands: true, runnerVersion: SHARED_FROM, sharedLinux: true, sharedAgentVersions: { codex: '0.180.0' } }

function known(desk: object, order: Known['order']): Known {
  return {
    places: [free('Laptop'), KEY], settings: { agent: 'codex', machine: 'Laptop' }, blocked: new Map(), knowModes: new Set(), holds: () => false, gaps: new Map(), limits: new Map(), builders: new Set(), ...noHubs, forComputers: () => noHubs, held: () => null,
    computers: [{ id: 'Laptop', name: 'Laptop', owner: 'me', state: 'ready', repositories: [REPO] }, { ...DESK, ...desk }], sharedAddresses: true, orderOf: 'me', ...(order && { order }),
  }
}

test('no text names an account on a shared computer that the work may not use there', () => {
  const unpaid: Known['order'] = { codex: [{ source: 'plan' }, { source: KEY.source }] }
  const yes: Known['order'] = { codex: [{ source: 'plan' }, { source: KEY.source, paid: { at: '2026-12-01T00:00:00.000Z', rev: 1 } }] }
  const pick = { agent: 'codex' as const, model: LUNA }
  const says = (kind: 'chat' | 'build', order: Known['order'], desk: object = {}, by: SourcePick = pick) => {
    const { chosen, waiting, refused } = answerFor({ kind, starter: 'me', pick: by, repository: kind === 'build' ? REPO : null }, known(desk, order))
    return { at: waiting || refused ? null : chosen?.source, text: waiting?.text ?? refused?.text ?? '' }
  }
  for (const order of [undefined, unpaid, yes]) {
    const { at, text } = says('chat', order)
    assert.equal(at, null)
    assert.match(text, /doesn’t have GPT-6 Luna/)
    assert.doesNotMatch(text, /Work key|cost/)
    const old = says('build', order, { runnerVersion: '0.2.1' })
    assert.equal(old.at, null)
    assert.doesNotMatch(old.text, /Work key|cost/)
  }
  for (const order of [undefined, unpaid]) assert.match(says('build', order).text, /Work key/)
  assert.equal(says('build', undefined, {}, { source: KEY.source, model: LUNA, pickedAccount: true }).at, KEY.source)
  assert.equal(says('build', yes).at, KEY.source)
})
