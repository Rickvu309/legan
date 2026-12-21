type DocumentMark = 'deck' | 'docRow'

export const documentMark = (doc: { kind?: string | undefined } | null | undefined): DocumentMark => doc?.kind === 'deck' ? 'deck' : 'docRow'
