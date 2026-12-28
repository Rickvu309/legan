import { promptTitle } from './quote.ts'

export type Quote = { label?: string | null; text?: string | null }

export const titledBy = (quote: Quote): boolean => !!quote.text && promptTitle(quote.text) === quote.label
