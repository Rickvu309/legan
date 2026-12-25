import { z } from 'zod'
import type { CheckedCommit, PullRequest, WithoutChange, WorkCheck, WorkEvidence, WorkFits, WorkSpec } from '../../../../shared/index.ts'

export type BuildSpec = Extract<WorkSpec, { action: 'build' }>

export type WorkResult = { evidence: WorkEvidence } | { pullRequest: PullRequest } | { checked: CheckedCommit }

const commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const line = (max: number) => z.string().min(1).max(max)
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()
const MAX_NOTE = 2000
const shortened = (note: string): string => (note.length <= MAX_NOTE ? note : `${note.slice(0, MAX_NOTE - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)
const uploaded = z.string().max(64).nullable()

const file = z.object({
  path: line(4096),
  from: line(4096).optional(),
  change: z.enum(['added', 'modified', 'deleted', 'renamed']),
  added: count,
  removed: count,
}).transform(({ from, ...rest }) => ({ ...rest, ...(from !== undefined && { from }) }))

const check = z.object({
  name: line(200),
  command: line(2000),
  status: z.enum(['passed', 'failed', 'timed_out', 'not_run']),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().min(0).nullable(),
  log: uploaded,
  reason: z.string().transform(shortened).optional(),
  before: z.enum(['failed', 'passed', 'not_run']).optional().catch(undefined),
  beforeNote: z.string().transform(shortened).optional().catch(undefined),
  online: z.literal(true).optional().catch(undefined),
  waits: z.literal(true).optional().catch(undefined),
}).transform(({ reason, before, beforeNote, online, waits, ...rest }): WorkCheck => ({ ...rest, ...(reason !== undefined && { reason }), ...(before && { before }), ...(before && beforeNote && { beforeNote }), ...(online && { online }), ...(waits && { waits }) }))

const touched = z.array(z.object({ path: line(4096), how: z.enum(['added', 'changed', 'deleted', 'switched_off', 'decides']) })).max(10_000)

const without = z.object({ result: z.enum(['fail', 'pass', 'none', 'not_run']), log: uploaded, note: z.string().transform(shortened).optional() })
  .transform(({ note, ...rest }): WithoutChange => ({ ...rest, ...(note && { note }) }))

const compared = { branch: line(300), commit }

const fits = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('yes'), ...compared }),
  z.object({ answer: z.literal('no'), ...compared, files: z.array(line(600)).min(1).max(50), more: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional() }),
  z.object({ answer: z.literal('unknown'), ...compared, commit: commit.optional(), why: z.enum(['not_fetched', 'git_old', 'too_slow', 'history', 'failed']) }),
])

function comparedAt(found: z.output<typeof fits>, now: Date): WorkFits {
  const at = now.toISOString()
  if (found.answer === 'yes') return { ...found, at }
  if (found.answer === 'unknown') {
    const { commit: known, ...rest } = found
    return { ...rest, ...(known && { commit: known, at }) }
  }
  const { more, ...rest } = found
  return { ...rest, at, ...(more && { more }) }
}

const evidence = z.object({
  repository: line(300),
  base: commit,
  head: commit.nullable(),
  branch: line(300),
  files: z.array(file).max(10_000),
  patch: uploaded,
  patchTruncated: z.boolean(),
  redacted: z.boolean(),
  unchanged: z.literal(true).optional(),
  checks: z.array(check).max(50),
  touched: touched.optional().catch(undefined),
  without: without.optional().catch(undefined),
  fits: fits.optional().catch(undefined),
  packages: z.object({ changed: z.array(line(4096)).min(1).max(100) }).optional().catch(undefined),
}).transform(({ touched: files, without: comparison, fits: trial, packages, ...rest }) => ({ ...rest, ...(files && { touched: files }), ...(comparison && { without: comparison }), ...(trial && { fits: trial }), ...(packages && { packages }) }))

const checked = z.object({ commit, install: check.nullable(), checks: z.array(check).max(50) })

const pullRequest = z.object({
  url: z.url({ protocol: /^https$/ }).max(500),
  number: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  title: z.string().max(1000),
  branch: line(300),
  head: commit,
  state: z.enum(['open', 'merged', 'closed']),
  seenAt: z.iso.datetime(),
  lost: z.literal(true).optional(),
}).transform(({ lost, ...rest }): PullRequest => ({ ...rest, ...(lost && { lost }) }))

const isOwnBranch = ({ key, attempt, branch: named }: BuildSpec, branch: string): boolean =>
  [named, `legan/${key.toLowerCase()}-attempt-${attempt}`].some(own => own !== undefined && branch.startsWith(own) && /^(?:-\d{1,3})?$/.test(branch.slice(own.length)))

export function workResult(work: WorkSpec, event: Record<string, unknown>, isUploaded: (fileId: string) => boolean, now: Date): WorkResult | null {
  if (work.action === 'deliver') {
    const found = pullRequest.safeParse(event['pullRequest'])
    return found.success ? { pullRequest: found.data } : null
  }
  if (work.action === 'checks') {
    const found = checked.safeParse(event['checked'])
    return found.success && [found.data.install, ...found.data.checks].every(item => !item?.log || isUploaded(item.log)) ? { checked: found.data } : null
  }
  const found = evidence.safeParse(event['evidence'])
  if (!found.success || found.data.repository !== work.repository || !isOwnBranch(work, found.data.branch)) return null
  const files = [found.data.patch, found.data.without?.log ?? null, ...found.data.checks.map(item => item.log)]
  if (!files.every(id => id === null || isUploaded(id))) return null
  const { unchanged, fits: trial, ...rest } = found.data
  const reported = { ...rest, ...(trial && { fits: comparedAt(trial, now) }) }
  if (!unchanged) return { evidence: reported }
  return work.acceptUnchanged ? { evidence: { ...reported, unchanged } } : null
}

export const UNREADABLE = {
  reason: 'report_unreadable',
  error: 'The computer finished, but Legan couldn’t read what it reported, so this doesn’t count as done. Update Legan on that computer, then try again.',
} as const

const quoted = (text: string) => text.trim().split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/).map(said => `> ${said}`).join('\n')

export const answeredPrompt = (prompt: string, question: string, answer: string): string =>
  `${prompt}\n\n---\n\nYou worked on this before and stopped to ask a question. Nothing you changed then was kept, so start again from the files as they are.\n\nYou asked this. The quoted lines are your own words, not the person’s:\n${quoted(question)}\n\nThe person answered:\n${answer.trim()}`
