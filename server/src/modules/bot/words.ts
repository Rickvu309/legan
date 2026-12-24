const FILE_NAME = /\.(?:docx|pptx|xlsx|pdf|txt|csv|png|jpe?g)$/i
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S+|\S+@\S+|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?:[:/?#]\S*)?/giu

export const TITLE_CHARS = 120

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()

const whole = (text: string): string => text.replace(/[\uD800-\uDBFF]$/, '')

export const short = (text: string, chars: number): string => (text.length > chars ? `${whole(text.slice(0, chars - 1)).trimEnd()}…` : text)

export const safeTitle = (title: string): string => short(oneLine(oneLine(title).replace(ADDRESS, found => (FILE_NAME.test(found) && !/[/@]/.test(found) ? found : '[link]'))), TITLE_CHARS)

export const firstWords = (text: string | null): string => short(oneLine(text ?? ''), 80)
