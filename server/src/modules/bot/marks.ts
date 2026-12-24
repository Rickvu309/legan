import { randomBytes } from 'node:crypto'

export type Mark = (what: string, text: string) => string

const BRACKETS = /[<＜‹〈](?:[\p{Cf}\p{DI}]*[<＜‹〈]){2,}|[>＞›〉](?:[\p{Cf}\p{DI}]*[>＞›〉]){2,}/gu

export const mark: Mark = (what, text) => {
  const id = randomBytes(8).toString('hex')
  return `<<<MATERIAL ${id} ${what}>>>\n${text.replace(BRACKETS, '[mark removed]')}\n<<<END ${id}>>>`
}
