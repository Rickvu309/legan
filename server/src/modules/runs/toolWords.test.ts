import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { readRules } from './read.ts'
import { reportCheckRules } from './reportCheck.ts'
import { promptOf, searchOf } from './store.ts'
import { chatsRule, namedToolsRule, picturesRule, searchRule, toolsNamedFor } from './toolWords.ts'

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

test('an agent that finds its tools through a search is told once what to search for, under the names it knows', () => {
  assert.equal(searchRule({ searchesTools: false, toolPrefix: 'legan__' }), null)
  assert.equal(searchRule({ searchesTools: true, toolPrefix: 'legan__' }), 'You find the tools whose names start with legan__airdesign through your tool search. Search for legan__airdesign once before you decide that you do not have them.')
  assert.equal(searchRule({ searchesTools: true, toolPrefix: null }), searchRule({ searchesTools: true, toolPrefix: 'mcp__legan__' }))
})

test('rules that name tools one by one tell an agent that searches for them how their names start, with an example', () => {
  assert.equal(namedToolsRule({ searchesTools: false, toolPrefix: 'legan__' }, 'read_record'), null)
  assert.equal(namedToolsRule({ searchesTools: true, toolPrefix: 'legan__' }, 'read_record'), 'You find the tools named here through your tool search. There their names start with legan__, such as legan__read_record. Search for legan__ once before you decide that you don’t have them.')
  assert.equal(namedToolsRule({ searchesTools: true, toolPrefix: null }, 'read_record'), namedToolsRule({ searchesTools: true, toolPrefix: 'mcp__legan__' }, 'read_record'))
})

const ASKED = `Explain ${RULES}\n\n---\n\nWhat does mcp__legan__airdesign_execute do?`
const ROW = { prompt: `${RULES}\n\n---\n\n${ASKED}`, check_rules: 'Check it.', slides_check: 'Look at each slide.', read: null, tool: null }
const CHECK = reportCheckRules('reply')
const CHECKED = `${RULES}\n${CHECK}\n\n---\n\n${ASKED}`
const deck = { path: '/tools', token: 'token', allow: ['mcp__legan__airdesign_execute'] }
const other = { path: '/tools', token: 'token', allow: ['mcp__legan__find_work'] }
const given = (agent: AgentId, tools: typeof deck | null) => promptOf({ ...ROW, agent }, LATEST_RUNNER_VERSION, tools)

test('only Legan’s own rules get the names an agent knows, and the person’s words stay as they wrote them', t => {
  assert.equal(given('grok', deck), CHECKED)
  t.after(() => Object.assign(AGENTS.grok.can, { slideTools: false }))
  Object.assign(AGENTS.grok.can, { slideTools: true })
  const named = RULES.replaceAll('mcp__legan__', 'legan__')
  assert.equal(given('grok', deck), `${named}\nCheck it.\nLook at each slide.\n${searchRule(AGENTS.grok)}\n${picturesRule(5)}\n\n---\n\n${ASKED}`)
  assert.equal(given('grok', other), `${named}\nCheck it.\nLook at each slide.\n\n---\n\n${ASKED}`)
  assert.equal(given('grok', null), `${named}\nCheck it.\n\n---\n\n${ASKED}`)
  assert.equal(given('claude', deck), `${RULES}\nCheck it.\nLook at each slide.\n\n---\n\n${ASKED}`)
  assert.equal(given('codex', deck), CHECKED)
})

test('an agent that was given tools it has to search for reads no order not to look, and keeps that order when it was given none', t => {
  t.after(() => Object.assign(AGENTS.grok.can, { slideTools: false }))
  Object.assign(AGENTS.grok.can, { slideTools: true })
  const orders = 'If you do not have those tools, do not look for them: save it.\nIf you do not have those tools, do not look for them. Write it.\nIf you do not have those tools, change nothing. Say so. Do not look for the tools.'
  const asked = `\n\n---\n\n${orders}`
  const read = (agent: AgentId, tools: typeof deck | null) => promptOf({ agent, prompt: orders + asked, check_rules: null, slides_check: null, read: null, tool: null }, LATEST_RUNNER_VERSION, tools)
  const searched = 'If one search does not find those tools, do without them: save it.\nIf one search does not find those tools, do without them. Write it.\nIf one search does not find those tools, change nothing. Say so.'
  assert.equal(read('grok', deck), `${searched}\n${searchRule(AGENTS.grok)}\n${picturesRule(5)}${asked}`)
  for (const tools of [other, null]) assert.equal(read('grok', tools), orders + asked)
  for (const agent of ['claude', 'codex'] as const) assert.equal(read(agent, deck), orders + asked)
})

test('the Factory’s tools bring the search rule to an agent that searches, whether or not it makes slides, and every other text stays the same', t => {
  const factory = { path: '/tools', token: 'token', allow: ['mcp__legan__read_record', 'mcp__legan__suggest_record'] }
  const rule = namedToolsRule(AGENTS.grok, 'read_record')
  assert.ok(rule)
  const [head] = ROW.prompt.split('\n\n---\n\n')
  assert.equal(given('grok', factory), `${head}\n${CHECK}\n${rule}\n\n---\n\n${ASKED}`)
  for (const tools of [null, other, deck]) assert.equal(given('grok', tools), CHECKED)
  const read = { repository: 'acme/portal' }
  assert.equal(promptOf({ ...ROW, agent: 'grok', read }, LATEST_RUNNER_VERSION, factory), `${head}\n${CHECK}\n${rule}\n${readRules(read, 'grok')}\n\n---\n\n${ASKED}`)
  assert.equal(given('codex', factory), `${head}\n${CHECK}\n${namedToolsRule(AGENTS.codex, 'read_record')}\n\n---\n\n${ASKED}`)
  assert.equal(given('claude', factory), given('claude', other))
  t.after(() => Object.assign(AGENTS.grok.can, { slideTools: false }))
  Object.assign(AGENTS.grok.can, { slideTools: true })
  assert.equal(given('grok', factory).split(rule).length, 2)
})

const BOT_RULE = 'You find the tools named here through your tool search. There their names start with legan__, such as legan__find_work. Search for legan__ once with limit set to 20 before you decide that you don’t have them.'
const bot = { ...other, path: '/api/bot/tools' }

test('the Bot’s words for Claude Code stay the same with either grant', () => {
  for (const allow of [bot.allow, ['mcp__legan__start_work']]) {
    const prompt = 'Find the work.\n\n---\n\n' + BOT_RULE
    assert.equal(promptOf({ ...ROW, check_rules: null, slides_check: null, agent: 'claude', prompt }, LATEST_RUNNER_VERSION, { ...bot, allow }), prompt)
  }
})

test('the sentence that asks for a search is known by itself, and taking it out leaves the text without it', t => {
  t.after(() => Object.assign(AGENTS.grok.can, { slideTools: false }))
  const factory = { path: '/tools', token: 'token', allow: ['mcp__legan__suggest_record'] }
  const plain = { ...ROW, check_rules: null, slides_check: null }
  for (const agent of ['codex', 'grok'] as const) for (const [tools, prompt] of [[bot, 'Find the work.'], [factory, ROW.prompt]] as const) {
    const row = { ...plain, agent, prompt }
    const search = searchOf(row, tools)
    assert.ok(search, agent)
    assert.equal(promptOf(row, null, tools).replace(`${search}\n`, ''), promptOf(row, null, null), agent)
  }
  Object.assign(AGENTS.grok.can, { slideTools: true })
  assert.equal(searchOf({ ...plain, agent: 'grok' }, deck), searchRule(AGENTS.grok))
  for (const tools of [bot, factory, deck]) assert.equal(searchOf({ ...plain, agent: 'claude' }, tools), null)
  for (const tools of [other, null]) assert.equal(searchOf({ ...plain, agent: 'codex' }, tools), null)
})

test('an agent that searches is told that it can look into other chats, with the names it knows, and only when it was given the tools', () => {
  const chats = { path: '/tools', token: 'token', allow: ['mcp__legan__find_chats', 'mcp__legan__read_chat'] }
  const plain = { ...ROW, check_rules: null, slides_check: null }
  const [head, ...asked] = ROW.prompt.split('\n\n---\n\n')
  for (const [agent, prefix] of [['codex', 'mcp__legan_work__'], ['grok', 'legan__']] as const) {
    const row = { ...plain, agent }
    const rule = `You can look into the person’s other chats with the tools find_chats and read_chat. You find the tools named here through your tool search. There their names start with ${prefix}, such as ${prefix}find_chats. Search for ${prefix} once before you decide that you don’t have them.`
    assert.equal(chatsRule(AGENTS[agent]), rule)
    assert.equal(searchOf(row, chats), rule)
    assert.equal(promptOf(row, null, chats), [`${head}\n${rule}`, ...asked].join('\n\n---\n\n'))
    assert.equal(promptOf(row, null, null), ROW.prompt)
  }
  assert.equal(promptOf({ ...plain, agent: 'claude' }, null, chats), ROW.prompt)
})

test('Codex reads the Bot’s search rule with the names it knows', () => {
  const row = { ...ROW, check_rules: null, slides_check: null, agent: 'codex' as const, prompt: 'Find the work.' }
  assert.equal(promptOf(row, null, bot), `${BOT_RULE.replaceAll('legan__', 'mcp__legan_work__')}\nFind the work.`)
})

test('the Bot gives the search rule before the whole conversation, even when a message contains the rule or a separator', () => {
  for (const prompt of ['Find the work.', `What does this mean?\n\n---\n\n${BOT_RULE}`]) {
    const row = { ...ROW, check_rules: null, slides_check: null, agent: 'grok' as const, prompt }
    assert.equal(promptOf(row, null, bot), `${BOT_RULE}\n${prompt}`)
    assert.equal(promptOf(row, null, { ...bot, allow: [] }), prompt)
    assert.equal(promptOf(row, null, other), prompt)
  }
})
