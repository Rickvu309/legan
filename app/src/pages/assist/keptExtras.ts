import { useMemo } from 'react'
import type { AppState } from '../../lib/store.ts'
import { getState, useStore } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft, useDraft } from './drafts.ts'
import { quotesIn, type QuotedFrom } from './followUpInput.ts'

type Quote = NonNullable<NonNullable<AppState['agentPanel']>['quote']>

type Extras = { sources: string[]; quote: Quote | null; quoted?: QuotedFrom[] | undefined }
type Saved = Extras & { placed?: string[] }

export const extrasKey = (draft: DraftKey): DraftKey => `${draft}:extras:unsent`

function read(saved: string): Saved {
  try {
    const { sources, quote, quoted, placed } = JSON.parse(saved || '{}')
    return { sources: Array.isArray(sources) ? sources.filter(id => typeof id === 'string') : [], quote: typeof quote?.text === 'string' && typeof quote.label === 'string' ? quote : null, ...(Array.isArray(quoted) && { quoted, placed: Array.isArray(placed) ? placed : [] }) }
  } catch {
    return { sources: [], quote: null }
  }
}

const savedOf = (key: DraftKey): string => getState().composerDrafts?.[key] ?? ''

function quotedIn({ quoted, placed = [], ...extras }: Saved, text: string): Extras {
  const quotes = quotesIn(text)
  if (!quotes.length) return extras
  const unplaced = quotes.some(quote => !placed.includes(quote))
  return { ...extras, ...((quoted || unplaced) && { quoted: [...(quoted ?? []), ...(unplaced ? [{}] : [])] }) }
}

export const extrasOf = (draft: DraftKey, text = savedOf(draft), saved = savedOf(extrasKey(draft))): Extras => quotedIn(read(saved), text)

export function keepExtras(draft: DraftKey, next: Partial<Extras>): void {
  const extras = { ...read(savedOf(extrasKey(draft))), ...next, ...(next.quoted && { placed: quotesIn(savedOf(draft)) }) }
  const saved = extras.sources.length || extras.quote || extras.quoted?.length ? JSON.stringify(extras) : ''
  if (saved !== savedOf(extrasKey(draft))) saveDraft(extrasKey(draft), saved)
}

export function useKeptExtras(draft: DraftKey): Extras {
  const [saved] = useDraft(extrasKey(draft))
  const text = useStore(s => (saved ? s.composerDrafts?.[draft] ?? '' : ''))
  return useMemo(() => quotedIn(read(saved), text), [saved, text])
}
