import { nfc } from '../../platform/whole.ts'

const WORDS = /\b(decks?|slides?|slideshows?|presentations?|power\s?points?|pptx?|pitch)\b|thuyết trình|trình chiếu|bản trình bày|bài trình bày/iu

export const asksForDeck = (...texts: (string | null | undefined)[]): boolean => texts.some(text => typeof text === 'string' && WORDS.test(nfc(text)))
