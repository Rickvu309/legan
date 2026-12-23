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
