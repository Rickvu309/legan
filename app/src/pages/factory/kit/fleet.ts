import { useMemo } from 'react'
import type { AgentAccount, Computer } from '../../../../../shared/index.ts'
import { AGENTS } from '../../../lib/agent/computer.ts'
import { remote } from '../../../lib/remote/index.ts'
import { getState, useStore, type AppState } from '../../../lib/store.ts'

export const DEMO_TARGET = { machine: 'this', account: 'this-claude', model: null }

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
    accounts: ready.map(({ id }) => ({ id: `this-${id}`, machine: 'this', agent: id, method: 'subscription', plan: null, label: 'm…v@kestrel.example', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null })),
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
