import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'

const seen = { asked: [] as string[], said: [] as string[], agrees: true }
Object.assign(globalThis, { pickDefaultSeen: seen })

const DESIGN_SYSTEM = `
  const seen = globalThis.pickDefaultSeen
  export const toast = text => { seen.said.push(text) }
  export const confirmDialog = async ({ title }) => {
    seen.asked.push(title)
    return seen.agrees
  }`

registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith('/design-system/index.ts') ? { format: 'module', shortCircuit: true, source: DESIGN_SYSTEM } : nextLoad(url, context),
})

const { emptyComputer } = await import('../agent/computer.ts')
const { getState, update } = await import('../store.ts')
const { pickDefault } = await import('./pickDefault.ts')

async function press(agent: AgentId, agrees = true) {
  Object.assign(seen, { asked: [], said: [], agrees })
  update({ computer: { ...emptyComputer(), agent: 'claude', machine: 'desk' }, agentAccounts: [], agentRuns: [], computers: [] })
  pickDefault(agent)
  await new Promise(resolve => setTimeout(resolve, 0))
  const { agent: stored, machine } = getState().computer
  return { stored, machine, asked: seen.asked, said: seen.said }
}

test('one press stores the agent, says so and leaves the default computer', async () => {
  assert.deepEqual(await press('codex'), { stored: 'codex', machine: 'desk', asked: [], said: ['Legan uses Codex'] })
})

test('the first choice of Grok Build asks before it is stored, and a no stores and says nothing', async () => {
  assert.deepEqual(await press('grok'), { stored: 'grok', machine: 'desk', asked: ['Use Grok Build?'], said: ['Legan uses Grok Build'] })
  assert.deepEqual(await press('grok', false), { stored: 'claude', machine: 'desk', asked: ['Use Grok Build?'], said: [] })
})
