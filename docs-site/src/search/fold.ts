const WORD = /[\p{L}\p{M}\p{N}]*[đĐ][\p{L}\p{M}\p{N}]*/gu
const PAIR = /([\p{L}\p{M}\p{N}]*[đĐ][\p{L}\p{M}\p{N}]*)_([\p{L}\p{N}]+)/gu

const plain = (word: string) => word.replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFD').replace(/\p{M}/gu, '')

export const withFolded = (text: string): string => text.replace(WORD, word => `${word}_${plain(word)}`)

export const withoutFolded = (text: string): string => text.replace(PAIR, (pair, word: string, second: string) => second === plain(word) ? word : pair)
