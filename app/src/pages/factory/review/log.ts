const ESC = String.fromCharCode(27)
const CSI = new RegExp(`${ESC}\\[[0-9;?]{0,32}[ -/]?[@-~]`, 'g')
const CONTROL = /(?![\n\t])\p{Cc}/gu

export const LOG_LINES = 400
const LINE = 2000

export type ShownLog = { text: string; hidden: number }

export function shownLog(raw: string, lines = LOG_LINES): ShownLog {
  const all = raw.replaceAll('\r\n', '\n').replace(CSI, '').split('\n')
  if (all.at(-1) === '') all.pop()
  const kept = all.slice(-lines).map(line => {
    const last = line.replace(/\r$/, '').slice(line.replace(/\r$/, '').lastIndexOf('\r') + 1).replace(CONTROL, '')
    return last.length > LINE ? `${last.slice(0, LINE)}… (${(last.length - LINE).toLocaleString('en-US')} more characters)` : last
  })
  return { text: kept.join('\n'), hidden: all.length - kept.length }
}
