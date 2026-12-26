export const SPACE = '[ \\t\\r\\n\\f]'
const GAP = /[ \t\r\n\f/]*/y
const TAG_NAME = /[^ \t\r\n\f/>]*/y
const NAME = /[^ \t\r\n\f/>][^ \t\r\n\f/>=]*/y
const EQUALS = /[ \t\r\n\f]*=[ \t\r\n\f]*/y
const BARE = /[^ \t\r\n\f>]*/y

export const endsName = (char: string | undefined): boolean => /^[ \t\r\n\f/>]$/.test(char ?? '')

export const lower = (text: string): string => text.replace(/[A-Z]+/g, letters => letters.toLowerCase())

function read(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? null
}

export type Tag = { name: string; attributes: Array<[name: string, value: string]>; end: number }

export function tagAt(html: string, from: number): Tag | null {
  const attributes: Tag['attributes'] = []
  const name = read(TAG_NAME, html, from) ?? ''
  let at = from + name.length
  while (true) {
    at += read(GAP, html, at)?.length ?? 0
    if (at >= html.length) return null
    if (html[at] === '>') return { name: lower(name), attributes, end: at + 1 }
    const key = read(NAME, html, at) ?? ''
    at += key.length
    const equals = read(EQUALS, html, at)
    let value = ''
    if (equals) {
      at += equals.length
      const quote = html[at]
      if (quote === '"' || quote === "'") {
        const closes = html.indexOf(quote, at + 1)
        if (closes < 0) return null
        value = html.slice(at + 1, closes)
        at = closes + 1
      } else {
        value = read(BARE, html, at) ?? ''
        at += value.length
      }
    }
    attributes.push([lower(key), value])
  }
}

export function commentEnd(html: string, from: number): { starts: number; ends: number } | null {
  const starts = from + 4
  const atOnce = /^-?>/.exec(html.slice(starts, starts + 2))
  if (atOnce) return { starts, ends: starts + atOnce[0].length }
  const end = /--!?>/g
  end.lastIndex = starts
  const found = end.exec(html)
  return found && { starts: found.index, ends: end.lastIndex }
}
