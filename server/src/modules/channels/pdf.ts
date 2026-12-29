type Beside = 'word' | 'deck' | 'unchanged'

const FILE_ATTACHED: Readonly<Record<Beside, string>> = { word: ' The Word file is attached.', deck: ' The PowerPoint file is attached.', unchanged: '' }

const titles = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]

export const PDF_LINES = {
  missing(later: string[], unavailable: string[]): string {
    const words: string[] = []
    if (later.length) words.push(later.length === 1 ? `The PDF of ${titles(later)} was not ready, but you can try downloading it in Legan.` : `The PDFs of ${titles(later)} were not ready, but you can try downloading them in Legan.`)
    if (unavailable.length) words.push(`Legan can’t make ${unavailable.length === 1 ? 'a PDF' : 'PDFs'} of ${titles(unavailable)}.`)
    return words.length ? `\n\n${words.join(' ')}` : ''
  },
  notMade: (why: string, beside: Beside, canDownload: boolean): string => `The PDF ${why}.${beside === 'unchanged' && canDownload ? ' You can try to download it in Legan.' : FILE_ATTACHED[beside]}`,
  letters: (beside: Beside): string => `A PDF can’t show all letters in this document.${FILE_ATTACHED[beside] || ' You can download it as a Word file in Legan.'}`,
  olderDeck: (beside: Beside): string => `This deck can’t be made into a PDF.${FILE_ATTACHED[beside] || ' You can download it as a PowerPoint file in Legan.'}`,
  cantOpen: (names: string, rest: string): string => `Legan can’t open ${names}${rest}.`,
  notAttached: (isOne: boolean, onIssue: boolean): string => `, so ${isOne ? 'it isn’t' : 'they aren’t'} attached${onIssue ? `. You can find ${isOne ? 'it' : 'them'} on the issue` : ''}`,
  instead: { word: ', so the Word file is attached instead', deck: ', so the PowerPoint file is attached instead' },
  notSearched: 'If you asked for a PDF, write PDF again in your next message. Legan did not look at all your messages.',
}

const LONGEST_WORD = 100
const HOST = /^[^\p{L}\d]*(?:www\.|(?:[\p{L}\d-]+\.)+[\p{L}\d-]+[/?#])/iu
const PDF_WORD = /(?<![\p{L}\p{M}\p{N}_]|[^\s"'“”‘’(]\.)pdf(?![\p{L}\p{M}\p{N}_]|\.[\p{L}\p{N}])/iu

const isAddress = (word: string) => word.includes('://') || word.includes('@') || HOST.test(word)

export const asksForPdf = (words: string): boolean => words.split(/[\s<>"]/).some(word => word.length <= LONGEST_WORD && PDF_WORD.test(word) && !isAddress(word))
