import type { LateAnswer, RunFile, RunRead } from '../../../../shared/index.ts'

const OPEN_FOR_MS = 7 * 24 * 60 * 60_000
const WORKS_ON_MS = 30_000
const FULL_BATCH = 100
const SENDS_FILES_MS = 10 * 60_000

type LateEnd = { type: 'done' | 'question' | 'failed' | 'stopped'; at: string; text?: string; files?: RunFile[]; missing?: true }

export type Late = { lease: string | null; since: string; again: boolean; seq: number; heard?: string; caught?: true; uploading?: string; session?: string; began?: true; read?: RunRead; end?: LateEnd }

export type Newer = { queued: boolean; stopped: boolean; here: boolean }

export const KEEP_LATE = `late = case when lease_hash is not null and stop_requested_at is null
  then jsonb_build_object('lease', lease_hash, 'since', $3::text, 'again', $4::boolean, 'seq', last_seq) else late end`

export const CLOSE_LATE = `late = case when late ? 'end' then jsonb_set(late, '{lease}', 'null') end`

export const LATE_OPEN = `late->>'lease' is not null`

export const isOpen = (late: Late, now: Date): boolean => late.lease !== null && now.getTime() - Date.parse(late.since) < OPEN_FOR_MS

export const hasCaughtUp = (events: number): boolean => events < FULL_BATCH

const sendsFiles = ({ uploading }: Late, now: Date): boolean => uploading !== undefined && now.getTime() - Date.parse(uploading) < SENDS_FILES_MS

export function worksInVain(late: Late, heard: number, newer: Newer, now: Date): boolean {
  if (!late.caught || sendsFiles(late, now)) return false
  if (newer.stopped || newer.queued) return true
  return heard > 0 && now.getTime() - Date.parse(late.heard ?? now.toISOString()) >= WORKS_ON_MS
}

export function lateAnswer(late: Late | null): { late?: LateAnswer } {
  const { end, again, read } = late ?? {}
  if (end?.type !== 'done' && end?.type !== 'question') return {}
  return { late: { at: end.at, text: end.text ?? '', files: end.files ?? [], ...(again && { again }), ...(end.missing && { missing: true as const }), ...(read && { read }) } }
}
