import type { WaitingText } from '../../../../shared/index.ts'
import { useMemo } from 'react'
import { saveDraft, useDraft } from '../../lib/drafts.ts'
import type { AppState } from '../../lib/store.ts'
import { getState, useStore } from '../../lib/store.ts'
import { picked, type Picks, quotesIn, type QuotedFrom } from './followUpInput.ts'

type DraftKey = Parameters<typeof saveDraft>[0]
type Quote = NonNullable<NonNullable<AppState['agentPanel']>['quote']>

export function pickedSources(before: Picks & { sources: string[] }, sources: string[]) {
  const addedByHand = sources.filter(id => !before.sources.includes(id) || before.addedByHand?.includes(id))
  return { sources, addedByHand: addedByHand.length ? addedByHand : undefined }
}

export type Original = Pick<WaitingText['sent'], 'pick' | 'agent' | 'model' | 'machineId' | 'issueId' | 'documentId' | 'projectId'>
type Extras = Picks & { original?: Original | undefined; sources: string[]; quote: Quote | null; quoted?: QuotedFrom[] | undefined; filled?: string | undefined; insteadOf?: string[] | undefined }
type Saved = Extras & { placed?: string[] }

export const extrasKey = (draft: DraftKey): DraftKey => `${draft}:extras:unsent`

function read(saved: string): Saved {
  try {
    const { sources: ids, addedByHand, quote, quoted, placed, filled, insteadOf, original } = JSON.parse(saved || '{}')
    const sources = Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
    return { sources, ...picked(sources, Array.isArray(addedByHand) ? addedByHand : []), quote: typeof quote?.text === 'string' && typeof quote.label === 'string' ? quote : null, ...(Array.isArray(quoted) && { quoted, placed: Array.isArray(placed) ? placed : [] }), ...(typeof filled === 'string' && { filled }), ...(Array.isArray(insteadOf) && { insteadOf, ...(original && { original }) }) }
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
  const { placed, ...held } = read(savedOf(extrasKey(draft)))
  const extras: Saved = { ...held, ...next }
  if (!extras.insteadOf?.length) delete extras.original
  if (extras.quoted) extras.placed = next.quoted ? quotesIn(savedOf(draft)) : placed ?? []
  if (extras.filled !== savedOf(draft)) delete extras.filled
  const saved = extras.sources.length || extras.quote || extras.quoted?.length || extras.filled || extras.insteadOf?.length ? JSON.stringify(extras) : ''
  if (saved !== savedOf(extrasKey(draft))) saveDraft(extrasKey(draft), saved)
}

export function typeDraft(draft: DraftKey, text: string): void {
  saveDraft(draft, text)
  const { quoted, filled, insteadOf } = read(savedOf(extrasKey(draft)))
  if (!text.trim() && (quoted || insteadOf)) keepExtras(draft, { quoted: undefined, insteadOf: undefined })
  else if (filled) keepExtras(draft, {})
}

let given = ''

export function fromLegan(words: string): void {
  given = words.trim()
}

export const isFilled = (draft: DraftKey): boolean => !!savedOf(draft) && read(savedOf(extrasKey(draft))).filled === savedOf(draft)

export function putDraft(draft: DraftKey, text: string, added?: string): void {
  const joinsTyped = added !== undefined && !!savedOf(draft).trim() && !isFilled(draft)
  const isLegans = !!given && (added ?? text).trim() === given && !joinsTyped
  saveDraft(draft, text)
  keepExtras(draft, { filled: isLegans ? text : undefined })
}

export function useKeptExtras(draft: DraftKey): Extras {
  const [saved] = useDraft(extrasKey(draft))
  const text = useStore(s => (saved ? s.composerDrafts?.[draft] ?? '' : ''))
  return useMemo(() => quotedIn(read(saved), text), [saved, text])
}
