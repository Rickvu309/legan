import type { RunId } from '../../platform/index.ts'
import type { RunFile } from './context.ts'
import type { RunRow } from './store.ts'

export const DECK_CHECK_NOTE = 'legan-check-deck.md'

export const savedDraft = (draft?: RunFile | null) => draft ? { result_files: draft.path === DECK_CHECK_NOTE ? [] : [draft], unchecked: true } : {}

export const chosenByHand = (row: { work: unknown; source_reason: string | null; machine_id: string | null }) =>
  !row.work && row.source_reason === 'sent_by_hand' && row.machine_id !== null

export const awaitingPickup = (row: RunRow) =>
  chosenByHand(row) && (row.state === 'queued' || (row.state === 'running' && row.machine_id === row.claimed_by && !row.confirmed_at && !row.last_seq && !row.draft))

export const removedPlace = {
  reason: 'machine_revoked',
  error: 'The computer you chose was removed, so this didn’t start. Try again to use another computer, or send a message.',
}

const LIMIT = 20_000
const GAP = '\n[The middle of the answer is missing.]\n'

export function partialAnswer(text: string): string {
  if (text.length <= LIMIT) return text
  const half = Math.floor((LIMIT - GAP.length) / 2)
  return text.slice(0, half).replace(/[\uD800-\uDBFF]$/, '') + GAP + text.slice(-half).replace(/^[\uDC00-\uDFFF]/, '')
}

type Attempt = { id: RunId; repeats: string | null; state: string; moved: boolean; last_seq: number }

export async function movedAnswer(earlier: readonly Attempt[], attempt: string | null | undefined, begun: string | null | undefined, without: readonly string[], read: (id: RunId, seq: number) => Promise<string>, deletedBefore: (rows: Attempt[]) => Promise<ReadonlySet<string>>): Promise<string | null | undefined> {
  if (!attempt) return undefined
  const request = earlier.find(row => row.id === attempt)?.repeats ?? attempt
  const attempts = earlier.filter(row => (row.repeats ?? row.id) === request)
  const parts = attempts.slice(attempts.findLastIndex(row => row.state === 'done') + 1)
  if (begun === undefined && !parts.some(row => row.moved)) return undefined
  const deleted = await deletedBefore(parts)
  let answer = ''
  for (const row of parts) {
    if (without.includes(row.id) || deleted.has(row.id)) continue
    const text = row.id === attempt && begun !== undefined ? begun : (await read(row.id, row.last_seq)).trim()
    if (text) answer = partialAnswer(answer ? answer + '\n\n' + text : text)
  }
  return answer || null
}
