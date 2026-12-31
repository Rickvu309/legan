import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AgentRun, Computer, ThisComputer } from '../../../../shared/index.ts'
import { newAgent, type Entry, type Facts } from './newAgent.ts'

const QUILL = 'quill' as AgentId
const ENTRY: Entry = { label: 'Quill', maker: 'Inkwell', byChoice: true }
const QUESTION = { title: 'Use Quill?', body: 'Under your own account, Quill sends Inkwell what you write, the conversation so far, the text that Legan adds, such as documents, issues and project notes, and the files it reads, with their names and pictures. It also sends details about the computer and the conversation, such as the operating system and the path of the work’s folder.', confirm: 'Use Quill' }
const computer = (more: Partial<ThisComputer> = {}): ThisComputer => ({ status: 'online', name: 'Laptop', os: null, worker: null, agent: 'claude', agents: {}, enabled: {}, models: {}, ...more })
const ACCOUNT = { id: 'one', machine: 'laptop', agent: QUILL, source: 'quill/mark/one' } as AgentAccount
const run = (more: Partial<AgentRun>) => ({ id: 'run', agent: QUILL, machine: 'laptop', ...more }) as AgentRun
const NOTHING: Facts = { computer: computer(), computers: [{ id: 'laptop', name: 'Laptop' } as Computer], agentRuns: [], agentAccounts: [ACCOUNT], workView: { collapseRunning: false, tip: false, ordering: 'activity', autoArchive: 'never', doneOpen: false } }
const asks = (more: Partial<Facts> = {}, source?: string) => newAgent({ ...NOTHING, ...more }, { agent: QUILL, source }, ENTRY)

test('the question comes before the first choice of an agent that only a person may choose', () => {
  assert.deepEqual([asks(), asks({}, ACCOUNT.source)], [QUESTION, QUESTION])
  assert.equal(newAgent(NOTHING, { agent: QUILL }, { ...ENTRY, byChoice: false }), null)
  assert.equal(newAgent(NOTHING, { agent: 'claude' }), null)
  assert.equal(newAgent(NOTHING, { agent: QUILL }), null)
})

test('the question is gone once the person’s default, a saved route, a choice for the next work or work on their own computer names the agent', () => {
  assert.equal(asks({ computer: computer({ agent: QUILL }) }), null)
  assert.equal(asks({ computer: computer({ routes: { document: { agent: QUILL, source: ACCOUNT.source!, model: null } } }) }), null)
  assert.equal(asks({ computer: computer({ subagents: { on: true, agent: QUILL, source: ACCOUNT.source! } }) }), null)
  assert.deepEqual(asks({ computer: computer({ subagents: { on: true, not: [] } }) }), QUESTION)
  assert.equal(asks({ workView: { runWith: { agent: QUILL } } as Facts['workView'] }), null)
  assert.equal(asks({ agentRuns: [run({})] }), null)
})

test('work of a teammate and work with another agent leave the question', () => {
  assert.deepEqual(asks({ agentRuns: [run({ machine: 'a-teammates-computer' })] }), QUESTION)
  assert.deepEqual(asks({ agentRuns: [run({ machine: null })] }), QUESTION)
  assert.deepEqual(asks({ agentRuns: [run({ agent: 'claude' })] }), QUESTION)
})

test('no question names the maker for a hub, for an address, or for an account that answers at another address', () => {
  const at = (custom: boolean) => asks({ agentAccounts: [{ ...ACCOUNT, address: { host: 'gateway.example.net', custom } }] }, ACCOUNT.source)
  assert.deepEqual([asks({}, 'claude/hub/guest_an'), asks({}, 'asrc_one/1'), at(true)], [null, null, null])
  assert.deepEqual(at(false), QUESTION)
})

test('the first choice of Grok Build explains which work needs Claude Code before the account notice', () => {
  const notice = QUESTION.body.replace('Quill sends Inkwell', 'Grok Build sends xAI')
  assert.equal(newAgent(NOTHING, { agent: 'grok' })?.body, 'Grok Build writes documents and works in chats. Work with an attached file or text from someone else needs Claude Code. ' + notice)
})
