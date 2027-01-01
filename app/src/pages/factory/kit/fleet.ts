import { useEffect, useMemo } from 'react'
import type { AgentAccount, Computer, WorkTarget } from '../../../../../shared/index.ts'
import { AGENTS, demoComputer } from '../../../lib/agent/computer.ts'
import { remote } from '../../../lib/remote/index.ts'
import { getState, update, useStore, type AppState } from '../../../lib/store.ts'

export const DEMO_TARGET = { machine: 'this', account: 'this-claude', model: null }

const HERE = demoComputer().name!

export const DEMO_BUILT: WorkTarget = { ...DEMO_TARGET, machineName: HERE, accountLabel: 'm…v@kestrel.example', accountMachine: DEMO_TARGET.machine, accountMachineName: HERE, agent: 'claude' }

export type Fleet = { computers: readonly Computer[]; accounts: readonly AgentAccount[]; demo: boolean }

type Listed = Pick<AppState, 'computers' | 'agentAccounts' | 'computer'>

const CHECKS = ['Types', 'Tests', 'Lint'].map(name => ({ name, command: `npm run ${name.toLowerCase()}` }))

const NOTHING: Fleet = { computers: [], accounts: [], demo: false }

function demoFleet({ name, os, worker, status, agents }: AppState['computer']): Fleet {
  if (!name || status !== 'online') return NOTHING
  const ready = Object.entries(agents).flatMap(([id, agent]) => agent?.state === 'ready' ? [{ id: id as AgentAccount['agent'], ...agent }] : [])
  return {
    demo: true,
    computers: [{
      id: 'this', name, os: os ?? '', status: 'online', lastSeenAt: null, runnerVersion: worker, updateAvailable: false, agents: ready.map(({ id, version, models }) => ({ id, name: AGENTS[id].label, version: version ?? '', model: null, ...(models && { models }) })),
      repos: [{ key: 'github.com/kestrel/client-portal', name: 'client-portal', defaultBranch: 'main', host: 'github', checks: CHECKS }],
    }],
    accounts: ready.map(({ id }) => ({ id: `this-${id}`, machine: 'this', agent: id, method: AGENTS[id].planSignIn?.method ?? 'oauth_token', plan: null, label: 'm…v@kestrel.example', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null })),
  }
}

export function fleetOf({ computers, agentAccounts, computer }: Listed): Fleet {
  if (computers) return { computers, accounts: agentAccounts ?? [], demo: false }
  return remote() ? NOTHING : demoFleet(computer)
}

export const fleet = (): Fleet => fleetOf(getState())

export function useFleet(): Fleet {
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const computer = useStore(s => s.computer)
  return useMemo(() => fleetOf({ computers, agentAccounts, computer }), [computers, agentAccounts, computer])
}

export function useOneDemoComputer(): void {
  const name = useStore(s => remote() ? null : s.computer.name)
  const stale = useStore(s => !!s.workAttempts?.some(({ target }) => target.machine === DEMO_TARGET.machine && target.machineName !== name))
  useEffect(() => {
    if (name && stale) update(s => ({ workAttempts: s.workAttempts!.map(one => one.target.machine === DEMO_TARGET.machine ? { ...one, target: { ...one.target, machineName: name, accountMachineName: name } } : one) }))
  }, [name, stale])
}
