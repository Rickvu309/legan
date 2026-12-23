import { useMemo } from 'react'
import type { AppState } from '../../lib/store.ts'
import { getState } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft, useDraft } from './drafts.ts'

type Quote = NonNullable<NonNullable<AppState['agentPanel']>['quote']>

type Extras = { sources: string[]; quote: Quote | null }

export const extrasKey = (draft: DraftKey): DraftKey => `${draft}:extras:unsent`

function read(saved: string): Extras {
  try {
    const { sources, quote } = JSON.parse(saved || '{}')
    return { sources: Array.isArray(sources) ? sources.filter(id => typeof id === 'string') : [], quote: typeof quote?.text === 'string' && typeof quote.label === 'string' ? quote : null }
  } catch {
    return { sources: [], quote: null }
  }
}

export const extrasOf = (draft: DraftKey, saved = getState().composerDrafts?.[extrasKey(draft)] ?? ''): Extras => read(saved)

export function keepExtras(draft: DraftKey, next: Partial<Extras>): void {
  const extras = { ...extrasOf(draft), ...next }
  const saved = extras.sources.length || extras.quote ? JSON.stringify(extras) : ''
  if (saved !== (getState().composerDrafts?.[extrasKey(draft)] ?? '')) saveDraft(extrasKey(draft), saved)
}

export function useKeptExtras(draft: DraftKey): Extras {
  const [saved] = useDraft(extrasKey(draft))
  return useMemo(() => read(saved), [saved])
}
