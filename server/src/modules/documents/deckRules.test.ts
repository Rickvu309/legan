import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { closedDeckRules, newDeckRules, openDeckRules, toolDeckRules } from './deckRules.ts'

const print = (text: string) => createHash('sha256').update(text).digest('hex')
const last = () => openDeckRules('Pilot').split('\n').at(-1) ?? ''
const rules = () => [newDeckRules('save deck.json.'), toolDeckRules('Write the deck.'), openDeckRules('Pilot')]

test('Claude Code reads the deck rules it has always read, letter for letter', () => {
  assert.deepEqual(rules().map(print), [
    '9a127c210e66e71a63fdc51e6ec78d26d24dcd7f5ee0cefe00b3e2aea8f6f8eb',
    'e6e672a766a56c7cc6ac0bbde3a61d3dfd1982edcea4b744db0b70cbb7504254',
    'a20aa55c75fdf4165a9b64e2774ef6092b146e26b5abcc9544612f6ad6ac059c',
  ])
})

test('each set of rules names the tools once, in the words the server puts another agent’s names into', () => {
  for (const text of rules()) assert.equal(text.split('the tools whose names start with mcp__legan__').length, 2)
})

test('each set of rules says once not to look for tools that were not given', () => {
  for (const text of rules()) assert.deepEqual([text.match(/not look for/gi)?.length, text.match(/do not have those tools/gi)?.length], [1, 1])
})

test('who has no deck tools is told every agent that can change the slides, and safe mode only beside the agent that has one', t => {
  assert.match(last(), /can be changed with Claude Code on a computer where Legan is up to date and Claude Code’s safe mode is off, and that/)
  t.after(() => Object.assign(AGENTS.grok.can, { slideTools: false }))
  Object.assign(AGENTS.grok.can, { slideTools: true })
  assert.match(last(), /Tell the person that these slides can be changed with Grok Build, or with Claude Code when its safe mode is off, on a computer where Legan is up to date, and that the computer’s page in Legan shows how to update Legan\./)
})

test('who has the deck open is told that Legan can’t change its name, and that a title on a slide is not the name', () => {
  const said = 'You can’t change the name “Pilot” from here. If the person asks for a new name, don’t change the slides for that and don’t say that it was renamed. Say that they can change it themselves, in the title above the slides in Legan. This is about the deck’s name only: a title that stands on a slide, also on the cover, is not the name, and a change to it is a change like any other on the slides.'
  for (const text of [openDeckRules('Pilot'), closedDeckRules('Pilot')]) {
    assert.equal(text.split(said).length, 2, text)
    assert.doesNotMatch(text, /deck\.json/)
  }
  assert.ok(!last().includes(said))
})
