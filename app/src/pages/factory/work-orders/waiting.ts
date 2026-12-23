import type { BlockerRef } from './row.ts'

export function waitingWords({ pull }: Pick<BlockerRef, 'pull'>): string | null {
  if (!pull) return null
  return pull.state === 'closed' ? `#${pull.number} was closed without being merged` : `Waiting for #${pull.number} to be merged`
}

export const blockerWords = ({ name, key, pull }: BlockerRef): string => [`${name || 'Untitled'} ${key}`, waitingWords({ pull })].filter(Boolean).join('. ')
