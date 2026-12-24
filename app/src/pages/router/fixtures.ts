import type { AgentAccount, Computer } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'

export const work = [
  ['Issues, chats and tools', 'claude'],
  ['Documents and decks', 'claude'],
  ['Mail and Telegram', 'codex'],
  ['The conversation with Legan', 'claude'],
  ['Factory drafting', 'claude'],
  ['Builds', 'codex'],
] as const

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()

export function fleet(demo: string) {
  const one = ['one', 'accounts', 'full', 'sign-in', 'unknown', 'reported', 'old', 'quiet'].includes(demo)
  const computers: Computer[] = []
  const agentAccounts: AgentAccount[] = []
  if (demo === 'empty') return { computers, agentAccounts }
  const names = demo === 'long'
    ? ['Design team laptop for the winter catalogue and the spring collection', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', 'Studio']
    : ['Laptop', 'Desktop', 'Studio']
  names.slice(0, one ? 1 : demo === 'two' ? 2 : 3).forEach((name, i) => {
    const id = ['laptop', 'desktop', 'studio'][i]!
    const offline = demo === 'offline' || i === 2 || (demo === 'waiting' && i === 1)
    const agents: Computer['agents'] = []
    for (const agent of ['claude', 'codex'] as const) {
      const signedOut = demo === 'sign-in' || (!one && agent === 'codex' && i === 0)
      const claude = agent === 'claude'
      const custom = demo === 'address' && i === 1 && claude
      agents.push({ id: agent, name: claude ? 'Claude Code' : 'Codex', version: claude ? '2.1.347' : '0.177.3', model: null, ...signedOut && { problem: 'signed_out' } })
      if (signedOut) continue
      agentAccounts.push({
        id: `${id}-${agent}`, machine: id, agent, state: demo === 'accounts' ? claude ? 'changed' : 'disconnected' : 'ready', plan: custom ? null : claude ? 'Max' : 'Plus',
        label: custom ? 'models.example.com' : claude ? 't•••@k•••.com' : 'd•••@s•••.com', method: custom ? 'api_key' : claude ? 'claude.ai' : 'chatgpt',
        connectedAt: demo === 'accounts' ? null : ago(8000), checkedAt: ago(offline ? 85 : 0), expiresAt: null,
      })
    }
    computers.push({
      id, name, os: i === 1 ? 'Ubuntu 24.04' : 'macOS', agents, status: offline ? 'offline' : 'online', lastSeenAt: ago(offline ? 85 : 0),
      pausedAt: null, commands: true, updateAvailable: false, runnerVersion: '0.3.0',
      proxy: i === 1 ? { name: 'desktop', address: '192.0.2.10:7777' } : null,
      repos: [{ key: 'github.com/studio/catalogue', name: 'catalogue', host: 'github', defaultBranch: 'main', checks: [{ name: 'npm test', command: 'npm test' }] }],
    })
  })
  return { computers, agentAccounts }
}

export function installDemoMachines(demo: string, stopLaptopJobs: () => void) {
  const before = getState()
  const machines = api().machines
  const previous = { ...machines }
  update(fleet(demo))
  machines.pairingCode = async () => ({
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    commands: { unix: 'echo "Demo computer"', windows: 'Write-Output "Demo computer"' },
  })
  machines.setPaused = async (id, paused) => {
    const computers = getState().computers!.map(c => c.id === id ? { ...c, pausedAt: paused ? ago(0) : null } : c)
    update({ computers })
    return computers.find(c => c.id === id)!
  }
  machines.remove = async id => update(s => ({ computers: s.computers!.filter(c => c.id !== id), agentAccounts: s.agentAccounts!.filter(a => a.machine !== id) }))
  machines.disconnectAccount = async (_, id) => {
    if (id === 'laptop-claude') stopLaptopJobs()
    update(s => ({ agentAccounts: s.agentAccounts!.map(a => a.id === id ? { ...a, state: 'disconnected', connectedAt: null } : a) }))
  }
  machines.connectAccount = async (id, input) => {
    const account = getState().agentAccounts!.find(a => a.machine === id && a.agent === input.agent)!
    const connected = { ...account, state: 'ready' as const, connectedAt: ago(0) }
    update(s => ({ agentAccounts: s.agentAccounts!.map(a => a.id === account.id ? connected : a) }))
    return connected
  }
  return () => {
    Object.assign(machines, previous)
    update({ computers: before.computers, agentAccounts: before.agentAccounts, computer: before.computer })
  }
}

export const reasons = [
  ['Spring catalogue', 'Ran on Laptop with Claude Code, your choice for documents and decks.'],
  ['Compare printers', 'Ran on Desktop with Codex. You picked it for this job.'],
  ['Supplier summary', 'Ran on Laptop with Claude Code, your default agent.'],
  ['Revise the cover', 'Ran on Laptop with Claude Code to continue your earlier work.'],
  ['Update the price list', 'Ran on Desktop with Codex. You sent it there after Laptop went offline.'],
  ['Open the checkout pull request', 'Ran on Desktop because the build ran there. This step uses no AI.'],
] as const
