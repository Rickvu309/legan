import { useMemo } from 'react'
import type { AppState } from '../../lib/store.ts'
import { getState, useStore } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft, useDraft } from './drafts.ts'
import { hasQuote, type QuotedFrom } from './followUpInput.ts'

type Quote = NonNullable<NonNullable<AppState['agentPanel']>['quote']>

type Extras = { sources: string[]; quote: Quote | null; quoted?: QuotedFrom[] | undefined }

export const extrasKey = (draft: DraftKey): DraftKey => `${draft}:extras:unsent`

function read(saved: string): Extras {
  try {
    const { sources, quote, quoted } = JSON.parse(saved || '{}')
    return { sources: Array.isArray(sources) ? sources.filter(id => typeof id === 'string') : [], quote: typeof quote?.text === 'string' && typeof quote.label === 'string' ? quote : null, ...(Array.isArray(quoted) && { quoted }) }
  } catch {
    return { sources: [], quote: null }
  }
}

const savedOf = (key: DraftKey): string => getState().composerDrafts?.[key] ?? ''

const quotedIn = ({ quoted, ...extras }: Extras, isQuoting: boolean): Extras => ({ ...extras, ...(quoted && isQuoting && { quoted }) })

export const extrasOf = (draft: DraftKey, text = savedOf(draft), saved = savedOf(extrasKey(draft))): Extras => quotedIn(read(saved), hasQuote(text))

export function keepExtras(draft: DraftKey, next: Partial<Extras>): void {
  const extras = { ...read(savedOf(extrasKey(draft))), ...next }
  const saved = extras.sources.length || extras.quote || extras.quoted?.length ? JSON.stringify(extras) : ''
  if (saved !== savedOf(extrasKey(draft))) saveDraft(extrasKey(draft), saved)
}

export function useKeptExtras(draft: DraftKey): Extras {
  const [saved] = useDraft(extrasKey(draft))
  const isQuoting = useStore(s => hasQuote(s.composerDrafts?.[draft] ?? ''))
  return useMemo(() => quotedIn(read(saved), isQuoting), [saved, isQuoting])
}
