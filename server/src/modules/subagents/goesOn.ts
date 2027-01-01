import { HttpError, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Ai } from './ai.ts'
import type { MainRun, SubRun } from './decide.ts'
import type { Progress } from './fromRuns.ts'
import { AT_ONCE } from './limits.ts'
import { NotStarted, refused } from './refused.ts'
import { requestAt } from './request.ts'
import { settingOf } from './setting.ts'
import { SESSION, type EveryStart, type Store } from './store.ts'

export const LONGEST_AWAY_MS = 24 * 60 * 60_000
export const AFTER_A_RESTART = 'Your computer restarted. This conversation is kept. Your last step may be done or may still be running. Check that before you repeat it, then go on.'

const AGAIN = 'subagents:again:'
export const againId = (run: RunId): string => `${AGAIN}${run}`
export const endedBefore = ({ requestId }: Pick<Progress, 'requestId'>): RunId | null => (requestId?.startsWith(AGAIN) ? requestId.slice(AGAIN.length) as RunId : null)

export type Family = { main: MainRun; turns: readonly Progress[]; subs: readonly SubRun[]; at: ReadonlyMap<RunId, Progress>; asked: ReadonlyMap<RunId, EveryStart> }
type Chat = { accountId: AccountId; main: string }
type Deps = { platform: Pick<Platform, 'db' | 'log'>; store: Pick<Store, 'hold'>; records: Pick<WorkspaceHandle, 'get'>; runs: Pick<RunsHandle, 'start' | 'get' | 'chats' | 'line'>; ai: Pick<Ai, 'check'>; read: (q: Queryable, chat: Chat, options?: { tx?: Tx }) => Promise<Family | null> }

const endedByItsComputer = ({ state, reason, stopAsked, isMoved }: Progress): boolean =>
  !stopAsked && !isMoved && (state === 'failed' ? reason === 'runner_restarted' : state === 'stopped' && reason === null)

const isOpenRequest = ({ isOpen, state, stopAsked, isAtLimit, goesOn }: MainRun): boolean =>
  isOpen && !stopAsked && (goesOn || state === 'done' || state === 'waiting_input' || isAtLimit)

function isSameRequest(turns: readonly Progress[], asker: RunId): boolean {
  const from = turns.findIndex(({ runId }) => runId === asker)
  return from >= 0 && turns.slice(from + 1).every((turn, i) => turn.writtenBy?.by === 'legan' || turn.repeats !== null || turns[from + i]!.state === 'waiting_input')
}

export function goOnNow({ main, turns, subs, at, asked }: Family, now: Date): RunId[] {
  if (!isOpenRequest(main)) return []
  const going = subs.filter(sub => sub.isNewest && sub.session.startsWith(SESSION) && at.get(sub.run)!.goesOn).length
  return subs.filter(sub => {
    const run = at.get(sub.run)!
    const start = asked.get(sub.run)
    return !!start && sub.isNewest && sub.session.startsWith(SESSION) && endedByItsComputer(run) && !endedBefore(run) && run.person === start.startedBy
      && sub.stoppedBy === null && !sub.told.some(({ what, counts }) => (what === 'failed' || what === 'stopped') && counts !== 'no')
      && now.getTime() - (run.heardAt ?? run.endedAt ?? now).getTime() <= LONGEST_AWAY_MS && isSameRequest(turns, start.mainRun)
  }).map(({ run }) => run).slice(0, Math.max(0, AT_ONCE - going))
}

const changed = () => refused('changed', 'This sub-agent doesn’t go on by itself now.')

export function createGoesOn({ platform: { db, log }, store, records, runs, ai, read }: Deps) {
  async function start(chat: Chat, { at, asked }: Family, run: RunId, now: () => Date): Promise<void> {
    const { accountId, main } = chat
    const ended = at.get(run)!
    const { mainRun } = asked.get(run)!
    const [its, view, asker, request] = await Promise.all([runs.chats.asker(db, accountId, run), runs.get(accountId, run), runs.chats.asker(db, accountId, mainRun), requestAt(db, runs.chats, accountId, mainRun)])
    if (!its?.source || !view?.machineId || !asker) throw changed()
    const { source, account, mark, chosen } = its
    const model = view.requestedModel
    const message = (await runs.chats.ownWords(db, accountId, ended.person, { run: request })).join('\n')
    await runs.start(accountId, {
      sessionId: ended.sessionId, requestId: againId(run), message: AFTER_A_RESTART, startedBy: ended.person, writtenBy: { by: 'legan', run: mainRun },
      kind: 'chat', projectId: ended.projectId, sources: chosen, chosen,
      pick: { source, ...(account && { account }), ...(model && { model }), machine: view.machineId }, mark,
    }, {
      still: async tx => {
        await store.hold(tx, accountId, main)
        const family = await read(tx, chat, { tx })
        const usual = await settingOf(records, accountId, { tx })
        if (!family || !usual || !goOnNow(family, now()).includes(run) || !(await records.get(accountId, 'agentSessions', ended.sessionId, { tx }))?.data || (await runs.line.held(tx, accountId, [ended.sessionId])).size) throw changed()
        const [itsNow, askerNow] = [await runs.chats.asker(tx, accountId, run), await runs.chats.asker(tx, accountId, mainRun)]
        if (!itsNow || !askerNow || chosen.some(id => !itsNow.chosen.includes(id) || !askerNow.chosen.includes(id))) throw changed()
        await ai.check(tx, accountId, { source, ...(account && { account }), model }, { session: ended.sessionId, main: askerNow, usual, message })
      },
    })
  }

  return async function goOn(chat: Chat, family: Family, now: () => Date): Promise<boolean> {
    const ready = goOnNow(family, now())
    for (const run of ready) await start(chat, family, run, now).catch((error: unknown) => {
      if (error instanceof NotStarted) return log.info('subagents.not_gone_on', { runId: run, code: error.answer.reason })
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      log.warn('subagents.not_gone_on', { runId: run, code: error.code })
    })
    return ready.length > 0
  }
}
