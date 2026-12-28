type Beside = 'word' | 'deck' | 'unchanged'

const FILE_ATTACHED: Readonly<Record<Beside, string>> = { word: ' The Word file is attached.', deck: ' The PowerPoint file is attached.', unchanged: '' }

export const PDF_LINES = {
  notMade: (why: string, beside: Beside, canDownload: boolean): string => `The PDF ${why}.${beside === 'unchanged' && canDownload ? ' You can try to download it in Legan.' : FILE_ATTACHED[beside]}`,
  letters: (beside: Beside): string => `A PDF can’t show all letters in this document.${FILE_ATTACHED[beside] || ' You can download it as a Word file in Legan.'}`,
  olderDeck: (beside: Beside): string => `This deck can’t be made into a PDF.${FILE_ATTACHED[beside] || ' You can download it as a PowerPoint file in Legan.'}`,
  notSearched: 'If you asked for a PDF, write PDF again in your next message. Legan did not look at all your messages.',
}

const LONGEST_WORD = 100
const HOST = /^[^\p{L}\d]*(?:www\.|(?:[\p{L}\d-]+\.)+[\p{L}\d-]+[/?#])/iu
const PDF_WORD = /(?<![\p{L}\p{M}\p{N}_]|[^\s"'“”‘’(]\.)pdf(?![\p{L}\p{M}\p{N}_]|\.[\p{L}\p{N}])/iu

const isAddress = (word: string) => word.includes('://') || word.includes('@') || HOST.test(word)

export const asksForPdf = (words: string): boolean => words.split(/[\s<>"]/).some(word => word.length <= LONGEST_WORD && PDF_WORD.test(word) && !isAddress(word))
