import { useMemo } from 'react'
import type { AppState } from '../../lib/store.ts'
import { getState } from '../../lib/store.ts'
import { saveDraft, useDraft } from './drafts.ts'

type Quote = NonNullable<NonNullable<AppState['agentPanel']>['quote']>

type Extras = { sources: string[]; quote: Quote | null }

const keyFor = (draft: string): string => `${draft}:extras:unsent`

function read(saved: string): Extras {
  try {
    const { sources, quote } = JSON.parse(saved || '{}')
    return { sources: Array.isArray(sources) ? sources.filter(id => typeof id === 'string') : [], quote: typeof quote?.text === 'string' && typeof quote.label === 'string' ? quote : null }
  } catch {
    return { sources: [], quote: null }
  }
}

export const extrasOf = (draft: string): Extras => read(getState().composerDrafts?.[keyFor(draft)] ?? '')

export function keepExtras(draft: string, next: Partial<Extras>): void {
  const extras = { ...extrasOf(draft), ...next }
  const saved = extras.sources.length || extras.quote ? JSON.stringify(extras) : ''
  if (saved !== (getState().composerDrafts?.[keyFor(draft)] ?? '')) saveDraft(keyFor(draft), saved)
}

export function useKeptExtras(draft: string): Extras {
  const [saved] = useDraft(keyFor(draft))
  return useMemo(() => read(saved), [saved])
}
