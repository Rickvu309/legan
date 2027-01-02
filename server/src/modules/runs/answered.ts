import type { WorkCodeStart, WorkSpec, WorkUnfinished } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type RunId } from '../../platform/index.ts'
import type { RunState } from './states.ts'
import { KEPT_MS } from './unfinished.ts'
import { answeredPrompt, longestHold, type FolderHolds } from './work.ts'

export const MAX_BUILD_PROMPT = 600_000
export const ANSWER_AGAIN_TOPIC = 'runs.answer_again'
export const STARTS_AGAIN = { reason: 'answer_code_gone', error: 'The code from before the question wasn’t there any more, so the build starts again without it.' }

const NO_WORD_MS = 3 * 60_000
const AWAY_MS = 2 * 60_000

type Build = Extract<WorkSpec, { action: 'build' }>
type Resumed = NonNullable<Build['resumed']>
type Kept = Extract<WorkUnfinished, { commit: string }>
export type AnswerAgain = { accountId: AccountId; runId: RunId }

export type Past = {
  id: RunId
  state: RunState
  work: WorkSpec | null
  prompt: string
  other_prompt: string | null
  message: string
  written_by?: { by: string } | null
  question: string | null
  machine_id: string | null
  ended_at: Date | null
  unfinished: WorkUnfinished | null
  code_start: WorkCodeStart | null
}

export type Resume = { work: Build; prompt: string; otherPrompt: string | null }

const buildIn = (work: WorkSpec | null): Build => {
  if (work?.action !== 'build') throw new Error('This run is no build.')
  return work
}

export const resumedIn = (work: WorkSpec | null): Resumed | undefined => (work?.action === 'build' ? work.resumed : undefined)

export const awaitsCode = ({ work, claimed_by: claimed }: { work: WorkSpec | null; claimed_by: string | null }): boolean => !claimed && !!resumedIn(work)?.waits

export const goesOnFromOwn = (work: WorkSpec | null): boolean => work?.action === 'build' && !!work.resumed && !!work.code?.unfinished && work.code.attempt === work.attempt

export const startsAgain = ({ state, reason }: { state: RunState; reason: string | null }): boolean => state === 'failed' && reason === STARTS_AGAIN.reason

export const savingWords = (computer: string): string => `${computer} is saving the code from before your answer. Then the build goes on.`

const mayStillCome = ({ unfinished, ended_at: at }: Past, now: Date): boolean => !unfinished && !!at && now.getTime() - at.getTime() < KEPT_MS

function goneIn(runs: readonly Past[]): Map<string, string> {
  return new Map(runs.flatMap(({ work, code_start: start }) => (goesOnFromOwn(work) && start?.how === 'summary' ? [[buildIn(work).code!.commit, start.why ?? 'commit_gone'] as const] : [])))
}

function look(runs: readonly Past[], now: Date): { kept: { run: Past; code: Kept } | null; lost: string | null } {
  const gone = goneIn(runs)
  let lost: string | null = null
  for (const run of runs.toReversed()) {
    const left = run.unfinished
    if (!left) {
      if (run.state === 'waiting_input') lost ??= 'no_word'
      continue
    }
    if ('why' in left) {
      if (left.why !== 'nothing') lost ??= left.why
      continue
    }
    const why = gone.get(left.commit) ?? (new Date(left.until) > now ? null : 'expired')
    if (!why) return { kept: { run, code: left }, lost }
    lost ??= why
  }
  return { kept: null, lost }
}

export const newestSaved = (runs: readonly Past[], now: Date): Kept | null => look(runs, now).kept?.code ?? null

const givenPrompt = ({ work, prompt, other_prompt: other, code_start: start }: Past): string => {
  const { from, code } = buildIn(work)
  return !from && code && start?.how === 'commit' ? other ?? prompt : prompt
}

function fitAnswer(first: Past, talk: Parameters<typeof answeredPrompt>[1], accepted?: Resumed) {
  const size = Math.max(first.prompt.length, first.other_prompt?.length ?? 0)
  let excess = accepted ? 0 : size + answeredPrompt('', talk, longestHold).length - MAX_BUILD_PROMPT
  if (excess <= 0 && accepted?.githubKept === undefined) return { first }
  const sections = [...first.prompt.matchAll(/\n\n<github-evidence [^>]*>\n[\s\S]*?\n<\/github-evidence>/g)]
  let count = accepted?.githubKept ?? sections.length
  while (excess > 0 && count) excess -= sections[--count]![0].length
  if (excess > 0) throw new HttpError(422, 'answer_too_long', 'The answer and earlier instructions are too long together. Shorten the answer or start a new attempt.')
  const from = sections[count]
  const last = sections.at(-1)
  if (!from || !last) return { first }
  const removed = first.prompt.slice(from.index, last.index + last[0].length)
  return {
    first: { ...first, prompt: first.prompt.replace(removed, ''), other_prompt: first.other_prompt?.replace(removed, '') ?? null },
    githubKept: count,
  }
}

export function resumeFrom(runs: readonly Past[], answer: string, { connected, computer, now, without, carriesPull }: { connected?: boolean; computer: string; now: Date; without: string | null; carriesPull: boolean }, accepted?: Resumed): Resume {
  const [original] = runs
  const asked = runs.findLast(run => run.state === 'waiting_input')
  if (!original || !asked) throw new Error('This build asked nothing.')
  const talk = runs.flatMap((run, i) => (run.state === 'waiting_input' ? [{ connected: run === asked ? !!connected : runs[i + 1]?.written_by?.by === 'connection', question: run.question ?? '', answer: run === asked ? answer : runs[i + 1]?.message ?? '' }] : []))
  const { first, githubKept } = fitAnswer(original, talk, accepted)
  const keptCount = githubKept === undefined ? {} : { githubKept }
  const start = buildIn(first.work)
  const scratch = (holds: FolderHolds, resumed: Resumed): Resume => ({
    work: { ...start, resumed: { ...resumed, ...keptCount } },
    prompt: answeredPrompt(first.prompt, talk, holds),
    otherPrompt: first.other_prompt && answeredPrompt(first.other_prompt, talk, holds),
  })
  const cannot = without === 'runner_outdated' ? without : start.onto && !carriesPull ? 'runner_outdated_pull' : null
  if (!without && !cannot && mayStillCome(asked, now)) return scratch('lost', { run: asked.id, waits: { since: null, seen: null } })
  const seen = look(runs, now)
  const kept = cannot ? null : seen.kept
  const missed = cannot && (seen.kept || seen.lost === 'no_word') ? cannot : seen.lost
  const lost = missed === 'no_word' ? without ?? (asked.unfinished ? missed : 'expired') : missed
  if (!kept) return scratch(lost ? 'lost' : 'nothing', { run: asked.id, ...(lost && { why: lost }) })
  return {
    work: {
      ...start, from: null, resumed: { run: asked.id, ...keptCount, ...(lost && { why: lost, some: true }) },
      code: { attempt: start.attempt, commit: kept.code.commit, branch: start.branch ?? '', ...(kept.run.machine_id && { machine: kept.run.machine_id }), computer, unfinished: true },
    },
    prompt: answeredPrompt(first.prompt, talk, 'lost'),
    otherPrompt: answeredPrompt(givenPrompt(first), talk, lost ? 'some' : 'all'),
  }
}

export function waitedOn({ since, seen }: NonNullable<Resumed['waits']>, now: Date): { waits: NonNullable<Resumed['waits']>; isLate: boolean } {
  const at = now.getTime()
  const from = since !== null && seen !== null && at - Date.parse(seen) <= AWAY_MS ? since : now.toISOString()
  return { waits: { since: from, seen: now.toISOString() }, isLate: at - Date.parse(from) >= NO_WORD_MS }
}

export const stillSaves = ({ state, claimed_at: claimed, last_seq: seq, ended_at: ended, unfinished, code_start: start }: Pick<Past, 'state' | 'ended_at' | 'unfinished' | 'code_start'> & { claimed_at: Date | null; last_seq: number }, now: Date): boolean =>
  ['stopped', 'failed', 'waiting_input'].includes(state) && !!claimed && seq > 0 && !unfinished && start?.how !== 'summary' && !!ended && now.getTime() - ended.getTime() < NO_WORD_MS
