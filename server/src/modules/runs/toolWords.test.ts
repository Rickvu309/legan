import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { reportCheckRules } from './reportCheck.ts'
import { promptOf } from './store.ts'
import { picturesRule, toolsNamedFor } from './toolWords.ts'

const RULES = 'If you have the tools whose names start with mcp__legan__airdesign, use them.\nThe deck is open in the tools whose names start with mcp__legan__airdesign.'

test('an agent that knows Legan’s tools by other names reads those names, and every other word is the same', () => {
  assert.equal(toolsNamedFor(RULES, 'legan__'), RULES.replaceAll('mcp__legan__', 'legan__'))
})

test('an agent whose names the rules are written in reads them letter for letter', () => {
  assert.equal(toolsNamedFor(RULES, 'mcp__legan__'), RULES)
})

test('an agent that sees only some pictures of an answer is told how many, and one that sees all of them is told nothing', () => {
  assert.equal(picturesRule(null), null)
  assert.match(picturesRule(5) ?? '', /at most 5 slides in one call.*only the first 5 pictures/)
})

const ASKED = `Explain ${RULES}\n\n---\n\nWhat does mcp__legan__airdesign_execute do?`
const ROW = { prompt: `${RULES}\n\n---\n\n${ASKED}`, check_rules: 'Check it.', slides_check: 'Look at each slide.', read: null, tool: null }
const CHECK = reportCheckRules('reply')
const CHECKED = `${RULES}\n${CHECK}\n\n---\n\n${ASKED}`
const deck = { path: '/tools', token: 'token', allow: ['mcp__legan__airdesign_execute'] }
const other = { path: '/tools', token: 'token', allow: ['mcp__legan__find_work'] }
const given = (agent: AgentId, tools: typeof deck | null) => promptOf({ ...ROW, agent }, LATEST_RUNNER_VERSION, tools)

test('only Legan’s own rules get the names an agent knows, and the person’s words stay as they wrote them', t => {
  const [toolPrefix, picturesAtOnce] = [AGENTS.codex.toolPrefix, AGENTS.codex.picturesAtOnce]
  assert.equal(given('codex', deck), CHECKED)
  t.after(() => {
    Object.assign(AGENTS.codex, { toolPrefix, picturesAtOnce })
    Object.assign(AGENTS.codex.can, { slideTools: false })
  })
  Object.assign(AGENTS.codex, { toolPrefix: 'legan__', picturesAtOnce: 5 })
  Object.assign(AGENTS.codex.can, { slideTools: true })
  const named = RULES.replaceAll('mcp__legan__', 'legan__')
  assert.equal(given('codex', deck), `${named}\nCheck it.\nLook at each slide.\n${picturesRule(5)}\n\n---\n\n${ASKED}`)
  assert.equal(given('codex', other), `${named}\nCheck it.\nLook at each slide.\n\n---\n\n${ASKED}`)
  assert.equal(given('codex', null), `${named}\nCheck it.\n\n---\n\n${ASKED}`)
  assert.equal(given('claude', deck), `${RULES}\nCheck it.\nLook at each slide.\n\n---\n\n${ASKED}`)
})
