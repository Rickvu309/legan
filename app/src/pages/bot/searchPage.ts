import type { BotHit } from '../../../../shared/index.ts'

export type Found = { words: string; status: 'idle' | 'loading' | 'ready' | 'failed'; hits: BotHit[]; before: string | null; why?: string }

export const NONE: Found = { words: '', status: 'idle', hits: [], before: null }

export function searchPage(words: string, page: Found | null): Found {
  const { hits, before } = page?.words === words && page.before ? page : NONE
  return { words, status: 'loading', hits, before }
}

export function whileSearching(request: Found, shown: Found): Found {
  return request.hits.length ? request : { ...request, hits: shown.hits }
}
