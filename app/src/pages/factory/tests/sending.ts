import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { TestResult } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { ApiError, currentSaveState, remote, useSaveState } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { factoryApi, standIn } from '../api.ts'
import { recordSaved } from '../kit/useEdits.ts'
import { recordPath } from '../kit/kinds.ts'
import { createUnsent, unsentIn, type Unsent } from './unsent.ts'

const CANNOT_SEND = new Set(['starting', 'offline', 'signed-out', 'stopped'])

function tell({ result, refused }: Unsent): void {
  const run = getState().testRuns?.find(one => one.id === result.run)
  const testCase = getState().testCases?.find(one => one.id === result.case)
  if (result.undoes) {
    if (refused?.code !== 'nothing_to_undo') toast(`${testCase?.key ?? 'This result'} can’t be undone now`, { tone: 'error' })
    return
  }
  toast(`${testCase?.key ?? 'A test result'} wasn’t recorded`, { tone: 'error', ...(run && testCase && { action: 'View', onAction: () => navigate(`${recordPath('testRun', run.key)}?case=${testCase.key}`) }) })
}

export const unsent = createUnsent({
  kept: () => getState().composerDrafts,
  keep: saveDraft,
  reachable: () => currentSaveState().online && !CANNOT_SEND.has(remote()?.status ?? 'live') && standIn.reachable,
  ready: async result => {
    await recordSaved('testRuns', result.run)
    await recordSaved('testCases', result.case).catch((error: unknown) => {
      if (!(error instanceof ApiError) || error.network) throw error
    })
  },
  send: result => factoryApi().recordTestResult(result),
  arrived: id => remote()?.reached('testResults', id, 1) ?? Promise.resolve(),
  refused: tell,
  later: (fn, ms) => {
    const timer = setTimeout(fn, ms)
    return () => clearTimeout(timer)
  },
})

const NONE: readonly TestResult[] = []

let shown: { saved: readonly TestResult[]; waiting: readonly Unsent[]; all: readonly TestResult[] } = { saved: NONE, waiting: [], all: NONE }

export function withUnsent(saved: readonly TestResult[] = NONE, kept?: Readonly<Record<string, string>>): readonly TestResult[] {
  const waiting = unsentIn(kept)
  if (!waiting.length) return saved
  if (shown.saved !== saved || shown.waiting !== waiting) {
    const ids = new Set(saved.map(one => one.id))
    shown = { saved, waiting, all: [...saved, ...waiting.filter(one => !one.refused && !ids.has(one.result.id)).map(one => one.result)] }
  }
  return shown.all
}

export const testResults = (): readonly TestResult[] => withUnsent(getState().testResults, getState().composerDrafts)

export function useTestResults(): readonly TestResult[] {
  const saved = useStore(s => s.testResults)
  const kept = useStore(s => s.composerDrafts)
  return withUnsent(saved, kept)
}

const useStuck = (): boolean => useSyncExternalStore(unsent.subscribe, unsent.stuck)

export const useOffline = (): boolean => {
  const { online } = useSaveState()
  return useStuck() || !online
}

export type RunUnsent = { waiting: readonly TestResult[]; refused: readonly Unsent[] }

export function useRunUnsent(run: string): RunUnsent {
  const all = unsentIn(useStore(s => s.composerDrafts))
  const stuck = useStuck()
  return useMemo(() => {
    const here = all.filter(one => one.result.run === run)
    return { waiting: stuck ? here.filter(one => !one.refused).map(one => one.result) : NONE, refused: here.filter(one => one.refused) }
  }, [all, stuck, run])
}

export async function leftToSend(run: string): Promise<number> {
  await unsent.send()
  return unsent.waiting().filter(one => one.result.run === run).length
}

export function useResultSending(): void {
  useEffect(() => {
    const sendNow = () => void unsent.send()
    sendNow()
    const off = remote()?.onStatus(sendNow)
    window.addEventListener('online', sendNow)
    return () => {
      off?.()
      window.removeEventListener('online', sendNow)
    }
  }, [])
}
