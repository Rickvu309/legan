import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunnerCommand } from '../machines/index.ts'
import type { StartInput } from '../runs/index.ts'
import { BODY, REPORT, setup } from './testing/documents.ts'

const EACH = [['Claude Code', 'claude'], ['Grok Build', 'grok']] as const
const { outsideText } = AGENTS.grok.can
before(() => { Object.assign(AGENTS.grok.can, { outsideText: true }) })
after(() => { Object.assign(AGENTS.grok.can, { outsideText }) })

async function begin(agent: (typeof EACH)[number][1]) {
  const s = await setup({ grokBuild: 'open' })
  const browser = await testSignIn(s.app, s.platform)
  const { accountId } = browser
  const token = await s.pair(accountId)
  const { finish, input } = s.runner(token)
  const { name: label, oldest, modesFrom, planSignIn } = AGENTS[agent]
  const agents = [{ id: agent, name: label, version: oldest, model: null }]
  const accounts = [{ agent, method: planSignIn.method, fingerprint: 'b'.repeat(64), mark: null, plan: null, label: null, address: null, expiresAt: null }]
  const beat = async () => {
    const res = await s.app.request('/api/runner/poll', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ agents, accounts, running: [], version: modesFrom }),
    })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  await beat()
  let n = 0
  const given = async (more: Partial<StartInput>) => {
    const { id } = await s.runs.start(accountId, { startedBy: accountId, sessionId: `ses-${++n}`, message: 'Write a memo', pick: { agent, chosen: true }, ...more })
    const run = await s.runs.get(accountId, id)
    assert.deepEqual([run?.state, run?.error], ['queued', null], 'the work waits for a computer')
    const [spec] = await beat()
    assert.deepEqual([spec?.id, spec?.agent], [id, agent], 'the computer gets the work for the program the person chose')
    return spec!
  }
  const issue = async (id: string, more: Record<string, unknown>) =>
    assert.equal((await s.sync(browser, [{ mutationId: `m-${id}`, collection: 'issues', id, op: 'put', data: { title: `Work ${id}`, description: 'x', ...more } }]))[0]?.status, 'applied')
  const markOf = async (id: string) => (await s.doc(accountId, id)).data['outside']
  return { ...s, browser, accountId, issue, markOf, given, finish, input }
}

for (const [name, agent] of EACH) {
  test(`${name}: a document that work with text from someone else makes carries the mark, and so does the work that reads it`, async () => {
    const s = await begin(agent)
    await s.issue('MKT-1', { outside: true })
    const spec = await s.given({ issueId: 'MKT-1' })
    await s.finish(spec, REPORT)
    const made = `doc-${spec.id}`
    assert.equal(await s.markOf(made), true)
    const { mode, web } = await s.given({ message: 'Shorten it', sources: [made] })
    assert.deepEqual([mode, web], ['outside', false])
  })

  test(`${name}: work with text from someone else marks the document it was asked to write in`, async () => {
    const s = await begin(agent)
    await s.issue('MKT-1', { outside: true })
    await s.newDocument(s.browser, 'doc-own', { title: 'Mine', body: BODY })
    const spec = await s.given({ issueId: 'MKT-1', documentId: 'doc-own' })
    await s.finish(spec, REPORT)
    assert.equal(await s.markOf('doc-own'), true)
  })

  test(`${name}: work with text from someone else changes no document that came with it, and keeps its text as a version`, async () => {
    const s = await begin(agent)
    await s.issue('MKT-1', { outside: true })
    await s.newDocument(s.browser, 'doc-rules', { title: 'Shop rules', body: BODY })
    const spec = await s.given({ issueId: 'MKT-1', sources: ['doc-rules'], chosen: ['doc-rules'] })
    const path = 'documents/Shop rules.md'
    await s.finish(spec, { [path]: (await s.input(spec, path)).replace('Đoạn mở đầu.', 'Their words.') })
    assert.deepEqual((await s.doc(s.accountId, 'doc-rules')).data['body'], BODY)
    const [version] = await s.versions(s.browser, 'doc-rules')
    assert.deepEqual([version?.reason, version?.why], ['agent_not_applied', 'Legan does not change “Shop rules” in work that holds text from someone else, so this version was not applied.'])
  })
}
