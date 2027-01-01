import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { SubRun } from './decide.ts'
import { mainStopped } from './mainStop.ts'
import { firstRequest } from './mayWrite.ts'
import type { WakeUp } from './wake.ts'

type Deps = { read: WakeUp['read']; runs: Pick<RunsHandle, 'chats'> }
export type StillGoes = (tx: Tx, accountId: AccountId, about: { main: string; request: string; by: RunId }) => Promise<boolean>

const IN_LINE = 'wait_'
const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])

const isUnfinished = ({ isNewest, isAsked, state }: SubRun): boolean => isNewest && isAsked && !OVER.has(state)

export function createStillGoes({ read, runs: { chats } }: Deps): StillGoes {
  async function goesIn(tx: Tx, accountId: AccountId, main: string, request: string): Promise<boolean> {
    const seen = await read(tx, { accountId, main }, { tx, alsoAlone: true })
    const last = (await chats.newest(tx, accountId, [main])).get(main)
    if (!last || (await firstRequest(tx, chats, accountId, last.runId)).run !== request) return false
    if (last.goesOn || !seen) return last.goesOn
    const isUntold = ({ run, what }: (typeof seen.decision.ready)[number]) => (what !== 'stopped' && !run.startsWith(IN_LINE)) || !seen.subs.some(sub => sub.run === run && mainStopped(sub))
    return seen.wants.length > 0 || seen.subs.some(isUnfinished) || seen.decision.ready.some(isUntold)
  }

  return async (tx, accountId, { main, request, by }) => {
    const { chats: way } = await firstRequest(tx, chats, accountId, by)
    for (const session of new Set([main, ...way])) if (await goesIn(tx, accountId, session, request)) return true
    return false
  }
}
