import type { RunMove, WorkAttempt } from '../../../../shared/index.ts'
import type { AccountId, Tx } from '../../platform/index.ts'

type Moves = { moving?: RunMove | null | undefined }

export const CODE_LATE = 'The unfinished code didn’t come within seven days, so nothing was started.'

export const isOnTheMove = ({ moving }: Moves): boolean => moving?.state === 'stopping' || moving?.state === 'starting'

export type FailedMove = { why: string | null; isKept: boolean }

export const failedMoveOf = ({ state, moving, unfinished }: Pick<WorkAttempt, 'state' | 'moving' | 'unfinished'>): FailedMove | null =>
  (state === 'stopped' && moving?.state === 'refused' ? { why: moving.text === CODE_LATE ? CODE_LATE : null, isKept: !!unfinished && 'commit' in unfinished } : null)

export const goesOnElsewhere = (attempt: Moves): boolean => isOnTheMove(attempt) || attempt.moving?.state === 'moved'

export async function staysOfChat(tx: Tx, accountId: AccountId, before: string, next: string): Promise<void> {
  await tx.query(
    `update factory_attempts a set press = b.press, asked_run = b.asked_run, asked_chat = b.asked_chat
     from factory_attempts b where a.account_id = $1 and a.id = $3 and b.account_id = $1 and b.id = $2 and b.asked_chat is not null`,
    [accountId, before, next],
  )
}
