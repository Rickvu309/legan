import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answersWhen } from './computers.ts'

const until = (guest?: true, state = 'hub_off') => answersWhen({ state, computer: 'Mira', ...(guest && { guest }) }, [], false)?.until

test('a turn that waits for a hub names its computer, or the person whose hub it is', () => {
  assert.equal(until(), 'the hub on Mira answers')
  assert.equal(until(true), 'Mira’s hub answers')
  assert.equal(until(true, 'hub_limit'), 'your limit on Mira’s hub starts again')
})

test('a turn that nothing of the person’s own can take offers another person’s hub', () => {
  assert.equal(answersWhen({ state: 'only_by_choice', computer: 'Mira', guest: true }, [], false)?.until, 'you sign in to Claude Code on one of your computers, or choose Mira’s hub for the conversation in Router')
})
