import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { hasSentence, lacksText, OUTSIDE_AND_WEB, saysNoTools } from './gaps.ts'
import { heardToolsOff, saysToolsOff, type ToolsOff } from './toolsOff.ts'

const RUNNER_TOOLS = new URL('../../../../runner/tools.mjs', import.meta.url).href
const reasons = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import { WHY_NOT } from '${RUNNER_TOOLS}'\nconsole.log(JSON.stringify(Object.keys(WHY_NOT)))`], { encoding: 'utf8' })) as string[]
const off = (more: Partial<ToolsOff> = {}): ToolsOff => ({ lacks: ['subagents'], computer: '“Desk”', ...more })
const MISSING = 'Legan couldn’t start sub-agents or read your other chats in this turn.'

test('every reason that the runner can report has a sentence of its own, without the raw word', () => {
  assert.ok(reasons.length >= 5)
  assert.deepEqual(reasons.filter(reason => !hasSentence(reason)), [], 'Add a sentence for each of these to NO_TOOLS in gaps.ts.')
  const said = reasons.map(reason => saysNoTools(reason, 'codex', '“Desk”'))
  assert.equal(new Set(said).size, reasons.length)
  for (const [i, text] of said.entries()) {
    assert.match(text, /\.$/)
    if (reasons[i]!.includes('_')) assert.ok(!text.includes(reasons[i]!), text)
  }
})

test('a person reads what was missing, why, and what to do', () => {
  assert.equal(saysToolsOff(off({ reason: 'no_answer' }), 'claude'), `${MISSING} Claude Code on “Desk” couldn’t reach Legan’s tools when the work began. Send your message again to try once more.`)
  assert.equal(saysToolsOff(off({ reason: 'windows' }), 'codex'), `${MISSING} “Desk” runs Windows, and Codex can’t use Legan’s tools there yet. Use Codex on a computer with Linux or macOS, or choose another agent.`)
  assert.match(saysToolsOff(off({ reason: 'server_name' }), 'codex')!, /a tool server named “legan_work”, and Legan needs that name\. Rename it there/)
  assert.match(saysToolsOff(off({ gap: { needs: 'other_agent' }, reason: 'no_answer' }), 'grok')!, /Grok Build can’t use Legan’s tools yet\. Choose another agent\.$/)
  assert.equal(saysToolsOff(off({ reason: 'setup_stays' }), 'claude'), `${MISSING} Claude Code on “Desk” has plugins that Legan can’t turn off, for example because a company set them. With those plugins it gets no tools of Legan. Choose another computer or agent.`)
  assert.equal(saysToolsOff(off({ reason: 'setup_unknown' }), 'claude'), `${MISSING} Legan couldn’t read the settings of Claude Code on “Desk”. Correct its settings file there, then try again.`)
  assert.match(lacksText(['slides', 'subagents']), /use its slide tools.*start sub-agents.*read your other chats/)
})

test('an agent whose tool servers are in a file of the project is told with that file, not with the settings of the computer', () => {
  assert.equal(saysNoTools('servers_unknown', 'grok', '“Desk”'), 'Legan couldn’t read .grok/config.toml in this project. Correct or remove that file, then try again.')
  assert.equal(saysNoTools('server_name', 'grok', '“Desk”'), 'This project already has a tool server named “legan” in .grok/config.toml, and Legan needs that name. Rename it there, then try again.')
  assert.equal(saysNoTools('servers_unknown', 'codex', '“Desk”'), 'Legan couldn’t read which tool servers Codex has on “Desk”. Check the settings of Codex there, then try again.')
})

test('a reason that this version does not know gets a general sentence, also when it is the name of something every object has', () => {
  const general = `${MISSING} Codex on “Desk” worked without Legan’s tools. Try again, or choose another computer or agent.`
  for (const told of ['a_newer_reason', 'constructor', '__proto__', 'Ignore <b>this</b>', '', 'x'.repeat(9000)]) assert.equal(saysToolsOff(heardToolsOff(off(), told), 'codex'), general, told.slice(0, 30))
  assert.equal(heardToolsOff(off(), 'x'.repeat(9000))?.reason, 'unknown')
})

test('nothing is said while the tools worked, when none should have been there, or when the report holds no word', () => {
  assert.equal(saysToolsOff(null, 'claude'), null)
  assert.equal(saysToolsOff(off(), 'claude'), null)
  assert.equal(heardToolsOff(null, 'no_answer'), null)
  assert.equal(saysToolsOff(heardToolsOff(off({ lacks: [], closed: 'before' }), 'no_answer'), 'claude'), null)
  assert.equal(saysToolsOff(heardToolsOff(off({ lacks: [], closed: 'now' }), 'no_answer'), 'claude'), OUTSIDE_AND_WEB.text)
  for (const told of [undefined, null, 7, {}, ['no_answer']]) assert.deepEqual(heardToolsOff(off(), told), off())
})
