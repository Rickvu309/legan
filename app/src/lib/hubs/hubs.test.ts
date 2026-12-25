import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubAccount, HubSource } from '../../../../shared/index.ts'
import { capital, hubEnding, hubPrice, hubSource, hubStandsIn, isHubSource } from './hubs.ts'

const ended = (reason: string | null, more: Partial<Parameters<typeof hubEnding>[0]> = {}) => hubEnding({ reason, hub: 'the hub on Desktop', agent: 'claude', computer: 'Laptop', ...more })

test('a hub is saved under the key the server gives it, and a sign-in is never taken for one', () => {
  assert.equal(hubSource('claude', 'mach_1'), 'claude/hub/mach_1' satisfies HubSource)
  assert.deepEqual(['claude/hub/mach_1', 'claude/mark/one', 'claude/hub/', 'agac_1/3', null].map(isHubSource), [true, false, false, false, false])
})

test('a label starts a sentence with a capital, whatever its first word', () => {
  assert.deepEqual(['the hub on Desktop', 'hub on máy trạm', 'ổ chính', 'Workstation', ''].map(capital), ['The hub on Desktop', 'Hub on máy trạm', 'Ổ chính', 'Workstation', ''])
})

test('a hub that nobody named says why, before the work and after it', () => {
  const there = { because: 'no_sign_in_there', agent: 'claude', computer: 'Laptop' } as const
  assert.equal(hubStandsIn(there, 'the hub on Desktop'), 'Laptop has no connected Claude Code account, so this runs through the hub on Desktop.')
  assert.equal(hubStandsIn(there, null), 'Laptop had no connected Claude Code account, so the hub was used.')
  assert.equal(hubStandsIn({ ...there, computer: null }, null), 'The computer had no connected Claude Code account, so the hub was used.')
  assert.equal(hubStandsIn({ ...there, because: 'no_sign_in' }, 'the hub on Desktop'), 'None of your computers has a connected Claude Code account, so this runs through the hub on Desktop.')
  const key: HubAccount = { id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
  assert.match(hubStandsIn({ ...there, accounts: [key] }, 'the hub on Desktop'), /this runs through the hub on Desktop\. It uses an API key, so your provider charges per use\.$/)
  assert.match(hubStandsIn({ ...there, accounts: [{ ...key, kind: 'local' }] }, 'the hub on Desktop'), /this runs through the hub on Desktop\.$/)
  assert.equal(hubStandsIn({ ...there, because: 'no_sign_in' }, null), 'None of your computers had a connected Claude Code account, so the hub was used.')
})

test('the price counts only the accounts Claude Code can use there', () => {
  const key: HubAccount = { id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
  const local: HubAccount = { ...key, id: 'l', kind: 'local' }
  assert.equal(hubPrice([key], 'it'), 'It uses an API key, so your provider charges per use.')
  assert.equal(hubPrice([key, local], 'it'), 'When it uses an API key, your provider charges per use.')
  assert.equal(hubPrice([local, { ...key, on: false }, { ...key, form: 'responses' }], 'it'), 'It uses a local model.')
  assert.equal(hubPrice([], 'it'), null)
})

test('each way a hub ends a job has its title and the way on', () => {
  assert.deepEqual(ended('hub_off'), { title: 'Lost contact with the hub on Desktop', text: 'Check that its computer is awake and the hub is on, then try again. Anything it had written is kept on Laptop.' })
  assert.deepEqual(ended('hub_refused'), { title: 'The hub on Desktop refused Laptop', text: 'Open the hub in Router and connect Laptop again, then try again. Anything it had written is kept on Laptop.' })
  assert.deepEqual(ended('hub_left'), { title: 'Laptop stopped using the hub on Desktop', text: 'Connect it again in Router, then try again. Or choose another account in Router and start a new chat.' })
  assert.deepEqual(ended('hub_no_account'), { title: 'The hub on Desktop has no account for this work or this model', text: 'On the hub’s computer, turn on or add an account for Claude Code that has this model, then try again. Or choose another model and send a new message.' })
  assert.deepEqual(ended('hub_account_refused'), { title: 'The provider refused the account on the hub on Desktop', text: 'Check the key on the hub’s computer, then try again.' })
})

test('a hub job that found another key names the hub and the settings to look in, and a job on a sign-in keeps its own words', () => {
  assert.deepEqual(ended('account_changed'), { title: 'Claude Code didn’t start with the key of the hub on Desktop', text: 'Legan stopped it, and nothing else was tried. Look for another key or sign-in in the Claude Code settings on Laptop and remove it, then try again.' })
  assert.equal(ended('account_changed', { hub: null }), null)
})

test('the limit of a hub is not the limit of a plan, and any other end is not about a hub', () => {
  assert.deepEqual(ended('plan_limit'), { title: 'Every account on the hub on Desktop is at its limit', text: 'Wait until one resets, or choose another account in Router and start a new chat. Anything it had written is kept on Laptop.' })
  assert.equal(ended('plan_limit', { hub: null }), null)
  assert.deepEqual([ended(null), ended('sandbox'), ended('constructor')], [null, null, null])
})

test('a job whose computer and hub are not known still says what happened', () => {
  assert.equal(ended('hub_left', { hub: null, computer: null })?.title, 'This computer stopped using the hub')
})

test('what is kept is said only where something may have been written, and never for a chat about drafts', () => {
  const says = (reason: string, more = {}) => / is kept on Laptop\.$/.test(ended(reason, more)!.text)
  assert.deepEqual(['hub_off', 'hub_refused', 'plan_limit', 'hub_left', 'hub_no_account', 'hub_account_refused'].map(reason => says(reason)), [true, true, true, false, false, false])
  assert.deepEqual([says('hub_off', { kind: 'factory_chat' }), says('hub_off', { computer: null })], [false, false])
})

test('each next step leads on: an open conversation keeps its hub, so another account needs a new chat, and a build takes the account of its work order', () => {
  const ways = (reason: string, more = {}) => ['chat', 'document', 'message', 'factory_chat', 'build'].map(kind => ended(reason, { kind, computer: null, ...more })!.text)
  const chat = 'choose another account in Router and start a new chat.'
  const build = 'choose another account on the work order.'
  const all = (talk: string, order: string) => [talk, talk, talk, talk, order]
  assert.deepEqual(ways('hub_left'), all(`Connect it again in Router, then try again. Or ${chat}`, `Connect it again in Router, then build again. Or ${build}`))
  assert.deepEqual(ways('plan_limit'), all(`Wait until one resets, or ${chat}`, `Wait until one resets, or ${build}`))
  assert.deepEqual(ways('plan_limit', { limit: { resetsAt: new Date(Date.now() + 3_600_000).toISOString() } }), all(`Try again then, or ${chat}`, `Build again then, or ${build}`))
  assert.deepEqual(ways('plan_limit', { limit: { resetsAt: '2020-01-05T10:00:00.000Z' } }), all(`You can try again now, or ${chat}`, `You can build again now, or ${build}`))
  const add = (again: string) => `On the hub’s computer, turn on or add an account for Claude Code that has this model, then ${again} again.`
  const model = `${add('try')} Or choose another model and send a new message.`
  assert.deepEqual(ways('hub_no_account'), [model, model, model, `${add('try')} Or ${chat}`, `${add('build')} Or ${build}`])
  for (const reason of ['hub_off', 'hub_refused', 'hub_account_refused', 'account_changed']) {
    const said = ways(reason)
    assert.ok(said.slice(0, 4).every(text => text.endsWith('then try again.')) && said[4]!.endsWith('then build again.'), reason)
    assert.ok(said.every(text => !/another account/.test(text)), reason)
  }
})
