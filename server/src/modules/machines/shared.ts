import { createHmac, randomBytes } from 'node:crypto'
import type { AgentId, ComputerAudienceFacts, SourcePlace, WorkBlock, WorkKind, WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, Tx } from '../../platform/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { CredentialKind } from './credential.ts'
import { isBehind, SHARED_FROM } from './install.ts'

export type SharedComputer = { audience?: Pick<ComputerAudienceFacts, 'kind'>; os?: string | null; commands?: boolean | null; runnerVersion?: string | null; sharedLinux?: boolean | null; agents?: readonly { id: string; version: string | null }[]; sharedAgentVersions?: Readonly<Record<string, string | null>> }
type Source = { agent: AgentId; credential: CredentialKind; ready: boolean }
type Asked = { kind: WorkKind | 'sharing'; action?: WorkSpec['action']; online?: boolean; install?: boolean; session?: boolean; addresses: boolean; source?: Source | null }

export const sharedComputer = ({ audience }: SharedComputer): boolean => audience?.kind === 'team' || audience?.kind === 'workspace'

const WORK = { reason: 'shared_work', about: 'computer', text: 'A shared computer runs builds, checks without the internet, and deliveries only.' } as const
const ACCOUNT = { reason: 'shared_account', about: 'account', text: 'A shared computer needs an AI address with a key or a local model. An Admin can run ~/.legan/bin/legan source add on this computer.' } as const
const AGENT = { reason: 'shared_agent', about: 'account', text: 'Use Claude Code or Codex for builds on a shared computer.' } as const
const ACTIONS: ReadonlySet<WorkSpec['action']> = new Set(['build', 'checks', 'deliver'])

export function sharedWorkBlock(computer: SharedComputer, asked: Asked): WorkBlock | null {
  if (asked.kind !== 'sharing' && !sharedComputer(computer)) return null
  if ((asked.action && !ACTIONS.has(asked.action)) || !['sharing', 'build', 'checks', 'delivery'].includes(asked.kind) || (asked.kind === 'checks' && (asked.online !== false || asked.install !== false))) return WORK
  const badPlatform = { reason: 'shared_platform', about: 'computer', text: 'Only Linux computers can be shared.' } as const
  if (computer.sharedLinux === false || /^(?:macOS|Windows)\b/i.test(computer.os ?? '')) return badPlatform
  if (isBehind(computer.runnerVersion ?? null, SHARED_FROM)) return { reason: 'shared_update', about: 'computer', text: 'Update Legan on this computer first.' }
  if (computer.sharedLinux !== true) return badPlatform
  if (computer.commands !== true) return { reason: 'shared_sandbox', about: 'computer', text: 'A shared computer needs a working safety sandbox.' }
  if (asked.session) return { reason: 'shared_session', about: 'computer', text: 'A shared computer starts each build with a new session.' }
  if (!asked.addresses) return { reason: 'shared_addresses', about: 'computer', text: 'This workspace can’t use AI addresses yet.' }
  const { source } = asked
  if (asked.kind === 'checks' || asked.kind === 'delivery') return null
  if (!source || source.credential === 'personal') return ACCOUNT
  const program = AGENTS[source.agent]
  const from = program.sharedBuildFrom
  if (!from) return AGENT
  const version = computer.agents?.find(one => one.id === source.agent)?.version ?? computer.sharedAgentVersions?.[source.agent] ?? null
  if (isBehind(version, from)) return { ...AGENT, text: `Update ${program.name} to ${from} or newer on this shared computer.` }
  if (!source.ready) return ACCOUNT
  return null
}

export const sharedJob = (work: WorkSpec | null): Pick<Asked, 'action' | 'online' | 'install'> =>
  work ? { action: work.action, ...(work.action === 'checks' && { online: work.online || work.shown?.checks.some(check => check.online) === true, install: work.install }) } : {}

export const sharedSource = (place: SourcePlace | undefined): Source | null => place?.custom ? { agent: place.agent, credential: place.custom.kind, ready: place.on && place.buildState === 'ready' } : null

export async function sharedScope(tx: Tx, workspace: AccountId, person: AccountId): Promise<string> {
  const { rows } = await tx.query<{ shared_scope_key: string }>(
    `insert into machines_workspaces (account_id, accounts_key, shared_scope_key) values ($1, $2, $3)
     on conflict (account_id) do update set shared_scope_key = coalesce(machines_workspaces.shared_scope_key, excluded.shared_scope_key) returning shared_scope_key`,
    [workspace, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')],
  )
  const secret = rows[0]?.shared_scope_key
  if (!secret) throw new Error('The shared computer key was not stored.')
  return createHmac('sha256', secret).update(JSON.stringify([workspace, person])).digest('hex')
}
