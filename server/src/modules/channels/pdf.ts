const LONGEST_WORD = 100
const HOST = /^[^\p{L}\d]*(?:www\.|(?:[\p{L}\d-]+\.)+[\p{L}\d-]+[/?#])/iu
const PDF_WORD = /(?<![\p{L}\p{M}\p{N}_]|[^\s"'“”‘’(]\.)pdf(?![\p{L}\p{M}\p{N}_]|\.[\p{L}\p{N}])/iu

const isAddress = (word: string) => word.includes('://') || word.includes('@') || HOST.test(word)

export const asksForPdf = (words: string): boolean => words.split(/[\s<>"]/).some(word => word.length <= LONGEST_WORD && PDF_WORD.test(word) && !isAddress(word))
