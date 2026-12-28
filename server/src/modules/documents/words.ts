import type { DocumentKind } from './versions.ts'

export const quote = (title: string): string => `“${title}”`
export const noun = (kind: DocumentKind): string => (kind === 'deck' ? 'deck' : 'document')
