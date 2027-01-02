import assert from 'node:assert/strict'
import type { Connections } from '../../grants/testing/connections.ts'
import { LATEST_RUNNER_VERSION, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../../machines/index.ts'
import type { Reader } from '../../workspace/index.ts'

const AGENTS = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'codex', name: 'Codex', version: '0.177.3', models: ['gpt-one', 'gpt-two'] }] as const
const MARKS = { claude: 'c'.repeat(64), codex: 'e'.repeat(64) }

export type SignedIn = keyof typeof MARKS
export type Computer = { id: string; claim(): Promise<RunSpec[]>; report(run: Pick<RunSpec, 'id' | 'leaseToken'>, ...events: object[]): Promise<void> }

const signInOf = (agent: SignedIn) => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: MARKS[agent], address: null, expiresAt: null })

export async function computerOf({ platform, request }: Pick<Connections, 'platform' | 'request'>, machines: Pick<MachinesHandle, 'createPairingCode'>, { workspace, person }: Reader, name: string, signedIn: readonly SignedIn[] = ['claude', 'codex']): Promise<Computer> {
  setPollHold(platform, 0)
  const send = async (path: string, body: object, token?: string) => {
    const res = await request(`/api/runner${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
    assert.equal(res.status, 200, path)
    return await res.json() as unknown
  }
  const { code } = await machines.createPairingCode(workspace, person)
  const { token, machineId } = await send('/pair', { code, name, os: 'Ubuntu 24.04' }) as { token: string; machineId: string }
  const claim = async () => {
    const { commands } = await send('/poll', { agents: AGENTS.map(agent => ({ ...agent, ...(!signedIn.includes(agent.id) && { problem: 'signed_out' }) })), running: [], version: LATEST_RUNNER_VERSION, commands: true, accounts: signedIn.map(signInOf) }, token) as { commands: RunnerCommand[] }
    return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const last = new Map<string, number>()
  await claim()
  return {
    id: machineId,
    claim,
    async report({ id, leaseToken }, ...events) {
      await send(`/runs/${id}/events`, { leaseToken, events: events.map((event, i) => ({ seq: (last.get(id) ?? 0) + i + 1, ...event })) }, token)
      last.set(id, (last.get(id) ?? 0) + events.length)
      await platform.outbox.drain()
    },
  }
}
