const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]{0,32}[ -/]?[@-~]`, 'g')
const CONTROL = /(?![\n\t])\p{Cc}/gu

const LINES = 200
const WIDTH = 2000

export type ShownLog = { text: string; hidden: number }

export function shownLog(raw: string): ShownLog {
  const all = raw.replaceAll('\r\n', '\n').replace(ESCAPES, '').trimEnd().split('\n')
  const kept = all.slice(-LINES).map(line => {
    const last = line.slice(line.lastIndexOf('\r') + 1).replace(CONTROL, '')
    return last.length > WIDTH ? `${last.slice(0, WIDTH)}…` : last
  })
  return { text: kept.join('\n'), hidden: all.length - kept.length }
}
