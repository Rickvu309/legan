import { z } from 'zod'
import type { MachineGitHub, MachineProxy, MachineRepository } from '../../../../shared/index.ts'
import { cut } from '../../platform/index.ts'
import { readableAccounts } from './accounts.ts'
import { readableLeft } from './left.ts'
import type { ComputerAgent } from './mirror.ts'
import { modelName } from './model-name.ts'
import { readableSources } from './own-sources.ts'
import { readableNetwork } from './network.ts'
import { readableStaysOn } from './stays-on.ts'

export const MAX_REPOS = 100
const MAX_CHECKS = 20
const LONGEST_LOOK_MS = 30 * 86_400_000

const MAX_REPOS_BYTES = 100_000
const UNREADABLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u

const readable = (value: string): boolean => value.isWellFormed() && !UNREADABLE.test(value)
export const text = (max: number): z.ZodType<string> => z.string().trim().min(1).max(max).refine(readable, 'No control characters.')

const NEEDS_NO_VERSION: ReadonlySet<string | undefined> = new Set(['missing', 'unchecked'])

const agentId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)

const agentSchema = z.object({
  id: agentId,
  name: text(80),
  version: text(40).nullish().transform(version => version ?? null),
  model: modelName.nullable().catch(null),
  problem: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).transform(word => word in {} ? 'unknown' : word).optional(),
  settings: z.literal('too_wide').optional().catch(undefined),
  models: z.array(modelName).max(50).optional().catch(undefined),
  forks: z.boolean().optional().catch(undefined),
  takesMessages: z.boolean().optional().catch(undefined),
  messagesStay: z.boolean().optional().catch(undefined),
  takesPictures: z.boolean().optional().catch(undefined),
}).refine(({ version, problem }) => version !== null || NEEDS_NO_VERSION.has(problem), 'A version is needed.').transform(({ models, settings, forks, takesMessages, messagesStay, takesPictures, ...agent }) => ({ ...agent, ...(takesPictures && { takesPictures: true as const }), ...(settings && { settings }), ...(models?.length && { models }), ...(forks && { forks: true as const }), ...(takesMessages && { takesMessages: true as const, ...(messagesStay && { messagesStay: true as const }) }) }))

const repoKey = z.string().max(200).regex(/^[a-z0-9][a-z0-9.-]*(:\d{1,5})?(\/[\w~-][\w.~-]*)+$/i)

const checkSchema = z.object({ name: text(80), command: text(500), online: z.boolean().optional().catch(undefined) })
  .transform(({ online, ...check }) => ({ ...check, ...(online !== undefined && { online }) }))

const repoSchema = z.object({
  key: repoKey,
  name: text(100),
  defaultBranch: z.string().max(200).regex(/^\S+$/).refine(readable).nullable().optional().transform(value => value ?? null),
  host: z.enum(['github', 'other']).catch('other'),
  install: text(500).optional().catch(undefined),
  tests: z.array(text(200)).max(10).optional().catch(undefined),
  env: z.array(z.string().regex(/^[a-z_][a-z0-9_]{0,99}$/i)).max(50).optional().catch(undefined),
  checks: z.array(checkSchema).max(MAX_CHECKS).optional().transform(value => value ?? []),
  problem: z.string().optional().transform(value => value === undefined ? undefined : readable(value) ? cut(value.trim(), 300) || 'Something is wrong with it.' : 'Something is wrong with it.'),
}).transform(({ problem, install, tests, env, ...repo }): MachineRepository => ({ ...repo, ...(install && { install }), ...(tests?.length && { tests }), ...(env?.length && { env }), ...(problem && { problem }) }))

function readableRepos(value: unknown): MachineRepository[] | null {
  if (!Array.isArray(value)) return null
  const found = new Map<string, MachineRepository>()
  for (const item of value.slice(0, MAX_REPOS)) {
    const repo = repoSchema.safeParse(item)
    if (repo.success && !found.has(repo.data.key)) found.set(repo.data.key, repo.data)
  }
  let bytes = 0
  return [...found.values()].filter(repo => (bytes += Buffer.byteLength(JSON.stringify(repo))) <= MAX_REPOS_BYTES)
}

const TAILNET = /^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|\[fd7a:115c:a1e0:[0-9a-f:]{1,40}\]):\d{1,5}$/i

const LOOPBACK = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d{1,5}$/

export const hostAndPort = (loopback: boolean): z.ZodType<string> => z.string().refine(value => TAILNET.test(value) || (loopback && LOOPBACK.test(value)))

const proxySchema = (loopback: boolean): z.ZodType<MachineProxy | null> =>
  z
    .object({ address: hostAndPort(loopback), name: text(253).nullable().catch(null) })
    .nullable()
    .catch(null)

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/

const gitHubSchema: z.ZodType<MachineGitHub | null> = z.object({ host: z.literal('github.com'), state: z.enum(['signed_in', 'signed_out', 'no_cli']) }).nullable().catch(null)

const senderSchema = z.object({ process: z.string().regex(/^[\w-]{1,64}$/), number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })

const silenceSchema = z.object({ why: z.enum(['asleep', 'restarted', 'not_running', 'no_internet']), agoMs: z.number().min(0) })

export const pollBody = (loopback: boolean) => z.object({
  sender: senderSchema.optional().catch(undefined),
  sharedComputer: z.literal(true).optional().catch(undefined),
  sharedLinux: z.boolean().optional().catch(undefined),
  agents: z.array(agentSchema).max(10),
  agentsHeld: z.array(agentId).max(10).optional().catch(undefined),
  looked: z.object({ mark: z.number().int().min(0), agoMs: z.number().int().min(0).max(LONGEST_LOOK_MS) }).optional().catch(undefined).transform(value => value ?? null),
  running: z.array(z.string().max(64)).max(200),
  stopping: z.array(z.string().max(64)).max(200).optional().catch(undefined),
  silence: silenceSchema.optional().catch(undefined),
  looking: z.boolean().optional().catch(undefined),
  version: z.string().regex(VERSION).optional(),
  notTaken: z.object({ version: z.string().regex(VERSION), why: z.enum(['went_back', 'not_started', 'needs_command']) }).optional().catch(undefined),
  repos: z.unknown().optional().transform(readableRepos),
  commands: z.boolean().nullable().optional().catch(null).transform(value => value ?? null),
  closes: z.boolean().optional().catch(false).transform(value => value === true),
  accounts: z.unknown().optional().transform(readableAccounts),
  sources: z.unknown().optional().transform(readableSources),
  sourcesHeld: z.literal(true).optional().catch(undefined),
  left: z.unknown().optional().transform(readableLeft),
  github: z.unknown().optional().transform(value => gitHubSchema.parse(value ?? null)),
  hub: z.unknown().optional(),
  checking: z.array(z.string().max(64)).max(200).optional().catch(undefined).transform(value => value ?? []),
  network: z.unknown().optional().transform(readableNetwork),
  staysOn: z.unknown().optional().transform(readableStaysOn),
  proxy: z.unknown().optional().transform(value => proxySchema(loopback).parse(value ?? null)),
})

export type Report = z.output<ReturnType<typeof pollBody>> & { missing?: ComputerAgent[]; open: (agent: string) => boolean }
