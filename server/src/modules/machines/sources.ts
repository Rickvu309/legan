import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import type { AgentId, DetectedAccount, SourceComputer, SourceFacts, SourcePlace, SourceState, WorkFailure } from '../../../../shared/index.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { needsCommand } from '../../platform/updates/updates.ts'
import { isBehind, MARKS_FROM } from './install.ts'
import type { CredentialKind } from './credential.ts'
import type { Computer } from './store.ts'

const WITH_A_TOKEN = new Set(['oauth_token', 'api_key', 'api_key_helper'])

export const OWN_PROVIDER = 'own_provider'
export const CUSTOM_ADDRESS = 'Custom address'
export const PLAN_SIGN_INS: ReadonlySet<string> = new Set(AGENT_IDS.map(id => AGENTS[id].planSignIn.method))

const OF_A_PLAN: ReadonlySet<string> = new Set([...PLAN_SIGN_INS, 'oauth_token', 'unread'])

export const usesPlan = ({ method, address }: Pick<DetectedAccount, 'method' | 'address'>): boolean => OF_A_PLAN.has(method) && !address?.custom

export const markSchema: z.ZodType<string | null> = z.string().regex(/^[0-9a-f]{64}$/).nullish().catch(null).transform(value => value ?? null)
export const addressSchema: z.ZodType<DetectedAccount['address']> = z.object({ host: z.string().regex(/^[\p{L}\p{N}._\-:[\]]{1,260}$/u), custom: z.boolean() }).nullish().catch(undefined)

export function sharedBy<A extends Pick<DetectedAccount, 'method' | 'fingerprint' | 'mark' | 'address'>>(account: A): A {
  const custom = account.address?.custom === true && WITH_A_TOKEN.has(account.method)
  return {
    ...account,
    mark: account.fingerprint || custom ? account.mark ?? null : null,
    ...(account.address && { address: { ...account.address, custom } }),
  }
}

type SignInRow = { id: string; version: number; agent: string; mark: string | null | undefined }

export const sourceKey = ({ id, version, agent, mark }: SignInRow): string => (mark ? `${agent}/mark/${mark}` : `${id}/${version}`)

export const holds = (row: SignInRow, key: string): boolean => sourceKey(row) === key || `${row.id}/${row.version}` === key

export type SignInFacts = { id: string; version: number; machine: string; agent: AgentId; mark: string | null | undefined; label: string; credential?: CredentialKind; on: boolean; refusal: WorkFailure | null; unnamed?: SourcePlace['unnamed'] | null; lostName?: true; buildRefusal: WorkFailure | null }

const REFUSED: Partial<Record<WorkFailure, SourceState>> = { account_signed_out: 'signed_out', account_expired: 'expired', account_changed: 'changed', account_disconnected: 'disconnected', account_unnamed: 'agent_not_ready' }

export const computerState = (computer: Computer): SourceComputer['state'] => (computer.pausedAt ? 'paused' : computer.status === 'online' ? 'ready' : 'offline')

export const uncheckedAt = (computer: Computer, agent: AgentId): Pick<SourcePlace, 'unchecked'> =>
  computer.agents.some(({ id, problem }) => id === agent && problem === 'unchecked') ? { unchecked: true } : {}

export const commandAt = (computer: Computer): Pick<SourcePlace, 'needsCommand'> => (needsCommand(computer) ? { needsCommand: true } : {})

const modelsAt = (computer: Computer, agent: string): Pick<SourcePlace, 'models'> => {
  const models = computer.agents.find(({ id }) => id === agent)?.models
  return models?.length ? { models } : {}
}

const checkingAt = (computer: Computer): Pick<SourceComputer, 'checking'> => {
  const checking = AGENT_IDS.filter(agent => uncheckedAt(computer, agent).unchecked)
  return checking.length ? { checking } : {}
}

const signedOutAt = (computer: Computer): Pick<SourceComputer, 'signedOut'> => {
  const signedOut = AGENT_IDS.filter(agent => computer.agents.some(({ id, problem }) => id === agent && problem === 'signed_out'))
  return signedOut.length ? { signedOut } : {}
}

export function placeState(computer: Computer, signIn: Pick<SignInFacts, 'agent'>, refusal: WorkFailure | null): SourceState {
  const state = computerState(computer)
  if (state !== 'ready') return state
  const program = computer.agents.find(a => a.id === signIn.agent)
  const refused = refusal && REFUSED[refusal]
  if (!program) return refusal === 'account_unnamed' ? 'agent_missing' : refused ?? 'agent_missing'
  if (program.problem === 'outdated') return 'agent_outdated'
  if (program.problem && program.problem !== 'signed_out') return 'agent_not_ready'
  return refused ?? (program.problem ? 'signed_out' : 'ready')
}

export function sourceFacts(computers: readonly Computer[], signIns: readonly SignInFacts[]): SourceFacts {
  return {
    computers: computers.map(c => ({ id: c.id, name: c.name, owner: c.planPerson ?? c.owner, ...(c.audience && { audience: c.audience }), ...(c.audience && c.audience.kind !== 'person' && { os: c.os, commands: c.commands, runnerVersion: c.runnerVersion, sharedLinux: c.sharedLinux ?? null, sharedAgentVersions: Object.fromEntries(c.agents.map(program => [program.id, program.version])) }), state: computerState(c), repositories: c.repos?.filter(repo => !repo.problem).map(repo => repo.key) ?? [], ...checkingAt(c), ...signedOutAt(c) })),
    places: computers.flatMap(computer => signIns.filter(signIn => signIn.machine === computer.id).map((signIn): SourcePlace => {
      const { id, version, agent, label, on, credential } = signIn
      const state = placeState(computer, signIn, signIn.refusal)
      const old = state === 'agent_outdated' && { version: computer.agents.find(a => a.id === agent)?.version ?? null }
      const unmarked = !signIn.mark && label.includes('•') && isBehind(computer.runnerVersion ?? null, MARKS_FROM) && { unmarked: true }
      const off = signIn.refusal === 'account_disconnected' && { off: true as const }
      const unnamed = signIn.unnamed && signIn.refusal === 'account_unnamed' && state === 'agent_not_ready' && { unnamed: signIn.unnamed }
<<<<<<< HEAD
      return { source: sourceKey(signIn), own: `${id}/${version}`, agent, label, machine: computer.id, machineName: computer.name, owner: computer.planPerson ?? computer.owner, ...(computer.audience && { audience: computer.audience }), ...(credential && { credential }), state, buildState: placeState(computer, signIn, signIn.buildRefusal), on, ...off, ...old, ...unmarked, ...unnamed, ...uncheckedAt(computer, agent), ...commandAt(computer), shares: !!computer.proxy }
=======
      return { source: sourceKey(signIn), own: `${id}/${version}`, agent, label, machine: computer.id, machineName: computer.name, owner: computer.planPerson ?? computer.owner, ...(computer.audience && { audience: computer.audience }), ...(credential && { credential }), state, buildState: placeState(computer, signIn, signIn.buildRefusal), on, ...off, ...old, ...unmarked, ...unnamed, ...uncheckedAt(computer, agent), ...commandAt(computer), ...modelsAt(computer, agent), shares: !!computer.proxy }
>>>>>>> origin/leg-1132-manage-computers
    })),
  }
}

export async function accountsKey(q: Queryable, accountId: AccountId): Promise<string> {
  const { rows } = await q.query<{ accounts_key: string }>(
    `insert into machines_workspaces (account_id, accounts_key) values ($1, $2)
     on conflict (account_id) do update set accounts_key = machines_workspaces.accounts_key returning accounts_key`,
    [accountId, randomBytes(32).toString('hex')],
  )
  const key = rows[0]?.accounts_key
  if (!key) throw new Error('The key of a workspace was not written.')
  return key
}
