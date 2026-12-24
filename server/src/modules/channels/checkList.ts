import type { VersionCheck, VersionChecks } from '../../../../shared/index.ts'

export const POINTS = 3

const LEFT_OUT = '“…”'
const HOLE = '\0'
const PASSAGE = 20
const SOURCE = 100
const QUOTED = /“[^”]*(?:”|$)|„[^“”]*(?:[“”]|$)|«[^»]*(?:»|$)|「[^」]*(?:」|$)|‘.+?’(?!\p{L})|(?<![\p{L}\p{N}])"[^"]*(?:"|$)|(?<![\p{L}\p{N}])'[^']+'(?!\p{L})/gu

const inOneLine = (quote: string): string => quote.split(/\s*\|\s*/).filter(Boolean).join(' ')

const unquoted = (text: string, quote: string): string =>
  [quote, inOneLine(quote)].reduce((out, passage) => (passage.length >= PASSAGE ? out.replaceAll(passage, HOLE) : out), text).replace(QUOTED, HOLE).replaceAll(HOLE, LEFT_OUT)

const saysNothing = (text: string): boolean => !/[\p{L}\p{N}]/u.test(text)

function titleOf({ source, quote }: VersionCheck): string {
  const title = unquoted(source, quote).split(/:\s/)[0]?.trim() ?? ''
  if (saysNothing(title)) return ''
  return title.length > SOURCE ? `${title.slice(0, SOURCE - 1).toWellFormed().trimEnd()}…` : title
}

function pointOf(check: VersionCheck): string | null {
  const says = unquoted(check.says, check.quote)
  if (saysNothing(says)) return null
  const place = [unquoted(check.where, check.quote), titleOf(check)].filter(Boolean).join(': ')
  return `\n- ${says}${place ? `\n  ${place}` : ''}`
}

const more = (left: number) => (left ? `\n…and ${left} more in Legan.` : '')

export function checkList(checks: VersionChecks | null, { unchecked, room }: { unchecked: boolean; room: number }): string {
  if (!checks || (unchecked && !(checks.ran && checks.entries.length))) return ''
  if (!checks.ran) return '\n\nThe check didn’t run. Compare the file with your sources before sending.'
  const { entries } = checks
  if (!entries.length) return '\n\nThe check found nothing to flag.'
  let shown = ''
  let count = 0
  for (const point of entries.slice(0, POINTS).map(pointOf)) {
    if (!point) continue
    const next = `\n\nCheck before sending:${shown}${point}${more(entries.length - count - 1)}`
    if (next.length > room) break
    shown += point
    count++
  }
  if (count) return `\n\nCheck before sending:${shown}${more(entries.length - count)}`
  return `\n\nCheck before sending: ${entries.length} ${entries.length === 1 ? 'point' : 'points'} in Legan.`
}
