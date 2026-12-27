import { visibleText } from './changes/parse.ts'

const ESC = String.fromCharCode(27)
const CSI = new RegExp(`${ESC}\\[[0-9;?]{0,32}[ -/]?[@-~]`, 'g')

export const LOG_LINES = 400
const LINE = 2000

const OVERWRITTEN = '  [text before this was overwritten]'

export type ShownLog = { text: string; hidden: number; overwritten: number }

export function shownLog(raw: string, lines = LOG_LINES): ShownLog {
  const all = raw.replaceAll('\r\n', '\n').replace(CSI, '').split('\n')
  if (all.at(-1) === '') all.pop()
  let overwritten = 0
  const kept = all.slice(-lines).map(line => {
    const parts = line.split('\r').filter(part => part.trim())
    const last = parts.at(-1) ?? ''
    if (parts.length > 1) overwritten++
    const shown = last.length > LINE ? `${visibleText(last.slice(0, LINE).toWellFormed())}… (${(last.length - LINE).toLocaleString('en-US')} more characters)` : visibleText(last)
    return parts.length > 1 ? shown + OVERWRITTEN : shown
  })
  return { text: kept.join('\n'), hidden: all.length - kept.length, overwritten }
}
