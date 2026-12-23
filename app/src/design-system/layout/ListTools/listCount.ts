export interface ListNoun {
  one: string
  many: string
  mass?: string
}

const word = (count: number, { one, many }: ListNoun) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`

export function listCount(shown: number, total: number, noun: ListNoun): string {
  return shown === total ? word(total, noun) : `${shown.toLocaleString('en')} of ${word(total, noun)}`
}
