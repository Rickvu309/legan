import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextModel, type LastTurn } from './nextModel.ts'

const HERE = 'claude/mark/1'
const SONNET = 'claude-sonnet-5-6'
const ran = (more: Partial<LastTurn> = {}): LastTurn => ({ source: HERE, asked: null, reported: SONNET, ...more })

const CASES: readonly (readonly [string, { source?: string | null; model?: string | null }, LastTurn | null, string | null])[] = [
  ['a named model counts, whatever ran before', { model: 'opus' }, ran(), 'opus'],
  ['nobody named one, and the last turn reported what it ran on', {}, ran(), SONNET],
  ['a new chat', {}, null, null],
  ['the last turn reported nothing', {}, ran({ reported: null }), null],
  ['somebody named the model of the last turn, and nobody names the next one', {}, ran({ asked: 'opus', reported: 'claude-opus-5-6' }), null],
  ['another account', { source: 'claude/mark/2' }, ran(), null],
  ['no account known', { source: null }, ran({ source: null }), null],
  ['a hub, which may take another account', { source: 'claude/hub/mach_01KDVDNA00P7GD7207CEM9VV23' }, ran({ source: 'claude/hub/mach_01KDVDNA00P7GD7207CEM9VV23' }), null],
  ['the own default of the program, by name', { model: 'default' }, ran(), null],
  ['the last turn got the own default of the program in place of its model', {}, ran({ reported: 'default' }), null],
]

for (const [name, { source = HERE, model = null }, last, expected] of CASES) test(`the model of the next turn: ${name}`, () => {
  assert.equal(nextModel({ source, model }, last), expected)
})
