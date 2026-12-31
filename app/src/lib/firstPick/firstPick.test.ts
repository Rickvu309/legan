import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'

const seen = { titles: [] as string[], agrees: true }
Object.assign(globalThis, { firstPickSeen: seen })

const DESIGN_SYSTEM = `
  const seen = globalThis.firstPickSeen
  export const confirmDialog = async ({ title }) => {
    seen.titles.push(title)
    return seen.agrees
  }`
const AGENTS = `data:text/javascript,${encodeURIComponent("export const AGENTS = { quill: { label: 'Quill', maker: 'Inkwell', byChoice: true } }, anyAgent = () => AGENTS.quill.label")}`

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    context.parentURL?.endsWith('/newAgent.ts') && specifier.endsWith('/agent/computer.ts') ? { url: AGENTS, format: 'module', shortCircuit: true } : nextResolve(specifier, context),
  load: (url, context, nextLoad) =>
    url.endsWith('/design-system/index.ts') ? { format: 'module', shortCircuit: true, source: DESIGN_SYSTEM } : nextLoad(url, context),
})

const { update } = await import('../store.ts')
const { beforePick } = await import('./firstPick.ts')

const QUILL = 'quill' as AgentId
const guest = (mark: string) => ({ source: `claude/hub/guest_${mark}` as const, agent: 'claude' as const, label: `${mark}’s hub`, guest: true })

async function picked(...[hub, choice]: [Parameters<typeof beforePick>[0], Parameters<typeof beforePick>[2]?]): Promise<number> {
  let picks = 0
  beforePick(hub, () => { picks += 1 }, choice)
  await new Promise(resolve => setTimeout(resolve, 0))
  return picks
}

beforeEach(() => {
  seen.titles = []
  seen.agrees = true
  update({ agentAccounts: [], agentRuns: [], computers: [] })
})

test('another person’s hub gets its own question, also when the choice names a new agent', async () => {
  assert.equal(await picked(guest('An'), { agent: QUILL }), 1)
  assert.equal(await picked(guest('Binh'), { agent: QUILL, source: 'quill/mark/one' }), 1)
  assert.deepEqual(seen.titles, ['Use An’s hub?', 'Use Binh’s hub?'])
})

test('a new agent without a hub gets the question about the agent, and a no picks nothing', async () => {
  assert.equal(await picked(null, { agent: QUILL }), 1)
  seen.agrees = false
  assert.equal(await picked(null, { agent: QUILL }), 0)
  assert.deepEqual(seen.titles, ['Use Quill?', 'Use Quill?'])
})

test('a choice without an agent and without a hub asks nothing', async () => {
  assert.equal(await picked(null), 1)
  assert.deepEqual(seen.titles, [])
})
