const FILE_NAME = /\.(?:docx|pptx|xlsx|pdf|txt|csv|png|jpe?g)$/i
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S+|\S+@\S+|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?:[:/?#]\S*)?/giu

export const TITLE_CHARS = 120

export const tokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3)

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()

const whole = (text: string): string => text.replace(/[\uD800-\uDBFF]$/, '')

export const short = (text: string, chars: number): string => (text.length > chars ? `${whole(text.slice(0, chars - 1)).trimEnd()}…` : text)

export const safeTitle = (title: string): string => short(oneLine(oneLine(title).replace(ADDRESS, found => (FILE_NAME.test(found) && !/[/@]/.test(found) ? found : '[link]'))), TITLE_CHARS)

export const firstWords = (text: string | null): string => short(oneLine(text ?? ''), 80)

export function fit(text: string, most: number): string {
  if (tokens(text) <= most) return text
  const ending = ' […]'
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (tokens(text.slice(0, middle) + ending) <= most) low = middle
    else high = middle - 1
  }
  return whole(text.slice(0, low)) + ending
}

export function clockTime(at: Date, now: Date, zone: string | null): string {
  const today = now.getTime() - at.getTime() < 20 * 60 * 60_000
  const said = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(!today && { day: 'numeric', month: 'short' }), timeZone: zone ?? 'UTC' }).format(at)
  return zone ? said : `${said} UTC`
}
