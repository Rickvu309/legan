import { nfc } from '../../platform/whole.ts'

const HIDDEN = /\p{DI}|\p{Cf}|\u2800|(?!\s)\p{Cc}/u
const STYLE = /[*`~\\]/
const ENTITY = /^&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/i
const TAG = /^<[a-z/!][^<>]*>/i
const NAMED: Readonly<Record<string, string>> = { period: '.', colon: ':', sol: '/', commat: '@', amp: '&', num: '#', quest: '?', lowbar: '_', hyphen: '-', dash: '-', shy: '', nbsp: ' ', zwj: '', zwnj: '' }

const TAIL = '[^\\s<>()\\[\\]{}"“”«»|]*'
const LABEL = '[\\p{L}\\p{M}\\p{N}_-]+'
const NAME = `(?<![\\p{L}\\p{M}\\p{N}_-]|[\\p{L}\\p{M}\\p{N}_-]\\.)(?:${LABEL}\\.)+\\p{L}[\\p{L}\\p{M}\\p{N}-]+`
const ADDRESS = new RegExp([
  `(?<![a-z0-9+.-])[a-z0-9+.-]+:/{2,}${TAIL}`,
  `(?<![a-z0-9+.-])(?:mailto|tg|javascript|vbscript|tel|sms):(?!\\s)${TAIL}`,
  `(?<![a-z0-9+.-])data:[a-z]+/${TAIL}`,
  `(?<![\\p{L}\\p{M}\\p{N}._%+-])[\\p{L}\\p{M}\\p{N}._%+-]+@${LABEL}(?:\\.${LABEL})*`,
  '(?<![\\p{L}\\p{N}_])@[a-z0-9_]{3,}',
  `${NAME}(?::\\d+)?(?:[/?#]${TAIL})?`,
  `(?<![\\p{L}\\p{N}.])\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d+|/)${TAIL}`,
].join('|'), 'giu')
const LINK = /(!?)\[([^[\]]*)\]\(([^()]*(?:\([^()]*\)[^()]*)*)\)/dg
const TARGET = /^\s*<?([^\s<>]*)/

const FILE = /^[^/:?#@]+\.(?:docx?|pptx?|xlsx?|pdf|txt|csv|png|jpe?g|gif|webp|json|xml|html?|js|css)$/iu
const SIMPLE_FILE = /^[^/:?#@.]+\.(?:7z|apk|avi|bak|bat|bmp|conf|cpp|cs|dmg|docm|dwg|eml|epub|exe|go|gz|heic|ics|ini|ipynb|jsx|key|kt|log|lua|m4a|mdx|mkv|mp3|mp4|msg|numbers|odp|ods|odt|pages|php|pptm|ps1|psd|rar|rb|rtf|scss|sql|svg|swift|tar|tgz|tiff?|toml|tsv?|tsx|vue|wav|webm|xlsm|ya?ml)$/iu
const CITY = /^tp\.hcm$/i
const JOINED = /\.(?!vermögensberat)\p{Script=Latin}*[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]\p{Script=Latin}*$/iu
const BARE = new RegExp(`^${NAME}$`, 'iu')
const LONGEST_NAME = 253
const MOST_NESTED = 5

type Found = { from: number; to: number; address: string; plain: boolean }

function unhidden(text: string, skipTags: boolean): { text: string; from: number[]; to: number[] } {
  const from: number[] = []
  const to: number[] = []
  let read = ''
  let last = ''
  for (let i = 0; i < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(i) ?? 0)
    const near = text.slice(i, i + 12)
    const tag = skipTags && char === '<' ? TAG.exec(text.slice(i, i + 2000))?.[0] : undefined
    const entity = char === '&' ? ENTITY.exec(near) : null
    const code = entity && (entity[1] ? Number(entity[1]) : entity[2] ? parseInt(entity[2], 16) : null)
    const named = entity?.[3] === undefined ? undefined : NAMED[entity[3].toLowerCase()]
    const meant = tag ? '' : code !== null && code !== undefined && code <= 0x10ffff ? String.fromCodePoint(code) : named ?? char
    const size = tag?.length ?? (meant === char && named === undefined ? char.length : entity?.[0].length ?? char.length)
    const wide = meant === '。' || meant === '｡' ? (/[a-z0-9-]/i.test(last) && /^[^\p{L}\p{N}]*[a-z0-9]/iu.test(text.slice(i + size, i + size + 8)) ? '.' : '。') : meant.normalize('NFKC')
    if (wide && !HIDDEN.test(wide) && !STYLE.test(wide)) {
      for (let n = 0; n < wide.length; n++) {
        from.push(i)
        to.push(i + size)
      }
      read += wide
      last = wide.slice(-1)
    }
    i += size
  }
  return { text: read, from, to }
}

function find(text: string, skipTags = false): Found[] {
  const read = unhidden(text, skipTags)
  return [...read.text.matchAll(ADDRESS)].flatMap(match => {
    let address = match[0].replace(/(?<![.,;:!?'’…])[.,;:!?'’…]+$/u, '')
    if (FILE.test(address) || SIMPLE_FILE.test(address) || CITY.test(address)) return []
    if (address.length <= LONGEST_NAME && BARE.test(address)) {
      while (JOINED.test(nfc(address))) address = address.slice(0, address.lastIndexOf('.'))
      if (!BARE.test(address)) return []
    }
    const from = read.from[match.index] ?? 0
    const to = read.to[match.index + address.length - 1] ?? text.length
    return [{ from, to, address, plain: text.slice(from, to) === address }]
  })
}

export type Allowed = (address: string) => boolean

export const addressesIn = (text: string): string[] => find(text).flatMap(found => (found.plain ? [found.address] : []))

export const isUnder = (origins: readonly string[]): Allowed => address => {
  if (!/^[\x21-\x7e]+$/.test(address)) return false
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`)
    return !url.username && !url.password && origins.includes(url.origin)
  } catch {
    return false
  }
}

type Cut = { from: number; to: number; by: string }

function replaced(text: string, cuts: readonly Cut[]): string {
  let done = 0
  const parts = cuts.map(({ from, to, by }) => {
    const part = text.slice(done, from) + by
    done = to
    return part
  })
  return parts.join('') + text.slice(done)
}

function unlinked(text: string, allowed: Allowed): string {
  const read = unhidden(text, false)
  return replaced(text, [...read.text.matchAll(LINK)].flatMap(link => {
    const target = TARGET.exec(link[3] ?? '')?.[1] ?? ''
    const [start, end] = link.indices?.[0] ?? [0, 0]
    const [first, last] = link.indices?.[2] ?? [0, 0]
    const from = read.from[start] ?? 0
    const to = read.to[end - 1] ?? text.length
    if (allowed(target) && text.slice(from, to) === link[0]) return []
    return [{ from, to, by: last > first ? text.slice(read.from[first], read.to[last - 1]) : '' }]
  }))
}

export function withoutAddresses(text: string, allowed: Allowed, instead: string): string {
  let clean = text
  for (let nested = 0; nested < MOST_NESTED; nested++) {
    const next = unlinked(clean, allowed)
    if (next === clean) break
    clean = next
  }
  for (const skipTags of [false, true]) {
    clean = replaced(clean, find(clean, skipTags).flatMap(({ from, to, address, plain }) => (plain && allowed(address) ? [] : [{ from, to, by: instead }])))
  }
  return clean
}
