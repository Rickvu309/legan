import { randomBytes } from 'node:crypto'

export type Mark = (what: string, text: string) => string

export const mark: Mark = (what, text) => {
  const id = randomBytes(8).toString('hex')
  return `<<<MATERIAL ${id} ${what}>>>\n${text.replace(/[<＜‹〈]{3,}|[>＞›〉]{3,}/gu, '')}\n<<<END ${id}>>>`
}
