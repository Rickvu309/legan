import type { DecideAsk, DecideResult } from '../../../../../shared/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { recordSaved } from '../kit/useEdits.ts'
import { COLLECTION } from './useSuggestions.ts'

export async function decide(decision: 'accept' | 'reject', items: DecideAsk[], requestId: string = newRequestId()): Promise<DecideResult[]> {
  if (!items.length) return []
  const suggestions = getState().factorySuggestions ?? []
  if (decision === 'accept') {
    for (const { suggestion } of items) {
      const found = suggestions.find(item => item.id === suggestion)
      if (found?.of) await recordSaved(COLLECTION[found.kind], found.of)
    }
  }
  return factoryApi().decideSuggestions({ requestId, decision, items })
}

export async function undo(results: readonly DecideResult[], requestId: string = newRequestId()): Promise<void> {
  const [first] = results
  if (!first) return
  for (const { kind, id } of new Map(results.flatMap(({ record }) => record ? [[record.id, record] as const] : [])).values()) {
    if (getState()[COLLECTION[kind]]?.some(one => one.id === id)) await recordSaved(COLLECTION[kind], id)
  }
  await factoryApi().undoSuggestions({ requestId, decision: first.decision })
}
