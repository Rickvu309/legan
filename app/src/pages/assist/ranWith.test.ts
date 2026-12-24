import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunChoice } from '../../../../shared/index.ts'
import { ranWith, type Ran } from './ranWith.ts'

const ran = (choice: Partial<RunChoice> = {}, machine: string | null = 'laptop'): Ran =>
  ({ agent: 'claude', machine, choice: { kind: 'document', source: 'claude/mark/a', label: null, reason: 'your_setting', computer: 'your_default', ...choice } })

test('the line names the computer, the agent and the reason, for each reason', () => {
  const said: [Partial<RunChoice>, string][] = [
    [{}, 'Ran on Laptop with Claude Code, your choice for documents and decks.'],
    [{ kind: 'build' }, 'Ran on Laptop with Claude Code, your choice for builds.'],
    [{ reason: 'default_agent' }, 'Ran on Laptop with Claude Code, your default agent.'],
    [{ reason: 'picked', computer: 'picked' }, 'Ran on Laptop with Claude Code, which you picked.'],
    [{ reason: 'continues', computer: 'holds_conversation' }, 'Ran on Laptop with Claude Code, which this conversation uses.'],
    [{ reason: 'sent_by_hand', computer: 'picked' }, 'Ran on Laptop with Claude Code, where you sent it.'],
    [{ kind: 'delivery', source: null, reason: 'built_here', computer: 'built_here' }, 'Ran on Laptop, the computer that built it.'],
    [{ computer: 'same_source' }, 'Ran on Laptop with Claude Code, your choice for documents and decks. Laptop has the same account and was ready.'],
    [{ kind: 'build', computer: 'has_repository' }, 'Ran on Laptop with Claude Code, your choice for builds. Laptop has this repository.'],
  ]
  for (const [choice, line] of said) assert.equal(ranWith(ran(choice), 'Laptop'), line)
})

test('a run from before the rule, one no computer took and one on a removed computer have no line', () => {
  assert.equal(ranWith({ agent: 'claude', machine: 'laptop' }, 'Laptop'), null)
  assert.equal(ranWith(ran({ reason: null }), 'Laptop'), null)
  assert.equal(ranWith(ran({}, null), 'Laptop'), null)
  assert.equal(ranWith(ran(), null), null)
})

test('a follow-up says it again only when the computer or the account changed', () => {
  const next = ran({ reason: 'continues', computer: 'holds_conversation' })
  assert.equal(ranWith(next, 'Laptop', ran()), null)
  assert.equal(ranWith({ ...next, machine: 'desk' }, 'Desk', ran()), 'Ran on Desk with Claude Code, which this conversation uses.')
  assert.notEqual(ranWith(next, 'Laptop', ran({ source: 'claude/mark/b' })), null)
  assert.notEqual(ranWith(ran({ reason: 'picked' }), 'Laptop', ran()), null)
})
