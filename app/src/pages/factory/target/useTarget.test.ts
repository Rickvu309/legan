import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { AgentAccount, Computer, WorkOrder } from '../../../../../shared/index.ts'

const APP = new URL('../../../', import.meta.url).href
registerHooks({
  resolve: (specifier, context, nextResolve) => specifier === 'react' && context.parentURL?.startsWith(APP) ? { url: 'stand-in:react', shortCircuit: true } : nextResolve(specifier, context),
  load: (url, context, nextLoad) => url === 'stand-in:react'
    ? { format: 'module', shortCircuit: true, source: `export * from ${JSON.stringify(import.meta.resolve('react'))}\nexport const useEffect = () => {}\nexport const useMemo = make => make()\nexport const useSyncExternalStore = (_, read) => read()\nexport const useState = first => [typeof first === 'function' ? first() : first, () => {}]\nexport const useRef = current => ({ current })\nexport const useCallback = fn => fn\nexport const useEffectEvent = fn => fn` }
    : nextLoad(url, context),
})
const { useTarget: targetOf } = await import('./useTarget.ts')
const { sentPick } = await import('./clicks.ts')
const { update } = await import('../../../lib/store.ts')

const computer = (id: string) => ({ id, name: id, os: 'macOS 26.1', status: 'online', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [] }) as unknown as Computer
const account = (id: string, source: string) => ({ id, machine: 'studio', agent: 'claude', label: id, state: 'ready', source }) as AgentAccount
const accountsAre = (...agentAccounts: AgentAccount[]) => update({ computers: [computer('studio'), computer('desk')], agentAccounts, aiSources: [], hubs: [], hubUses: [], workAttempts: [], workOrders: [] } as never)

function opened(id: string) {
  let target: WorkOrder['target'] = { machine: 'studio', account: 'mine', model: null }
  const now = () => targetOf({ id, key: 'WO-1', project: 'one', repository: 'github.com/acme/app', target, latestAttempt: null }, true, next => { target = next })
  const isPicked = () => {
    const { choice, clicked, state } = now()
    return !!sentPick(state.account!.account.source!, choice, clicked).pickedAccount
  }
  return { pick: (next: Parameters<ReturnType<typeof now>['pick']>[0]) => now().pick(next), isPicked, isModelPicked: () => now().modelClicked }
}

test('a build counts its account as picked only after a click on that account, never because it is shown', () => {
  accountsAre(account('mine', 'claude/mark/one'), account('other', 'claude/mark/two'))
  const order = opened('wo-1')
  assert.equal(order.isPicked(), false)
  order.pick({ machine: 'desk' })
  order.pick({ model: 'opus' })
  assert.equal(order.isPicked(), false)
  order.pick({ account: 'other' })
  assert.equal(order.isPicked(), true)
  assert.equal(opened('wo-2').isPicked(), false)
})

test('a click counts no longer when another sign-in takes the place of that account', () => {
  accountsAre(account('mine', 'claude/mark/one'))
  const order = opened('wo-3')
  order.pick({ account: 'mine' })
  assert.equal(order.isPicked(), true)
  accountsAre(account('mine', 'claude/mark/new'))
  assert.equal(order.isPicked(), false)
})

test('a build counts its model as picked only after a click on it, and no longer once the account changes', () => {
  accountsAre(account('mine', 'claude/mark/one'), { ...account('other', 'codex/mark/two'), agent: 'codex' })
  const order = opened('wo-4')
  assert.equal(order.isModelPicked(), false)
  order.pick({ model: 'opus' })
  assert.equal(order.isModelPicked(), true)
  order.pick({ account: 'other' })
  assert.equal(order.isModelPicked(), false)
})
