const NOT_READ = new Set('applet audio bdo canvas datalist details dialog embed frameset iframe math noembed noframes noscript object plaintext script select svg template textarea video xmp'.split(' '))
const NO_LOOK = new Set(['style', 'title', 'meta', 'link', 'head'])
const DARK = new Set('auto black blue brown canvastext chocolate crimson currentcolor darkblue darkcyan darkgray darkgreen darkgrey darkmagenta darkolivegreen darkorange darkred darkslateblue darkslategray darkslategrey darkviolet dimgray dimgrey firebrick forestgreen fuchsia gray green grey indigo inherit initial linktext magenta maroon mediumblue midnightblue navy olive orangered purple red revert royalblue saddlebrown seagreen sienna slategray slategrey steelblue teal tomato unset windowtext'.split(' '))
const PLAIN = new Set(['', 'auto', 'embed', 'inherit', 'initial', 'none', 'normal', 'unset', 'visible'])
const ONLY_PLAIN = new Set(['-webkit-mask', '-webkit-mask-image', '-webkit-text-security', 'clip', 'clip-path', 'content-visibility', 'filter', 'mask', 'mask-image', 'mso-hide', 'rotate', 'scale', 'transform', 'translate', 'unicode-bidi'])
const PIXELS: ReadonlyMap<string, number> = new Map(Object.entries({ '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 38, mm: 3.8, q: 0.95, em: 16, rem: 16, ex: 8, ch: 8, '%': 0.16, vw: 10, vh: 8 }))
const NUMBER = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/
const LIGHT = 225
const LEAST_PIXELS = 4
const LEAST_SEEN = 0.3
const FAR_PIXELS = 100
const MAX_VALUE = 200

const GAP = /[\s/]*/y
const NAME = /[^\s/>][^\s/>=]*/y
const EQUALS = /\s*=\s*/y
const BARE = /[^\s>]*/y

function read(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? null
}

type Tag = { name: string; attributes: Array<[name: string, value: string]>; end: number }

function tagAt(html: string, from: number): Tag | null {
  const attributes: Tag['attributes'] = []
  const name = read(NAME, html, from) ?? ''
  let at = from + name.length
  while (true) {
    at += read(GAP, html, at)?.length ?? 0
    if (at >= html.length) return null
    if (html[at] === '>') return { name: name.toLowerCase(), attributes, end: at + 1 }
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
    attributes.push([key.toLowerCase(), value])
  }
}

function isFaint(color: string): boolean {
  if (color.startsWith('#')) {
    if (!/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(color)) return true
    const digits = (color.length < 6 ? color.slice(1).replace(/./g, '$&$&') : color.slice(1)).match(/../g) ?? []
    const [red = 0, green = 0, blue = 0, alpha = 255] = digits.map(two => parseInt(two, 16))
    return Math.min(red, green, blue) >= LIGHT || alpha < 128
  }
  const parts = /^rgba?\(([\d., /]*)\)$/.exec(color)?.[1]?.split(/[, /]/).filter(Boolean).map(Number)
  if (!parts) return !DARK.has(color)
  const [red = 0, green = 0, blue = 0, alpha = 1] = parts
  return Math.min(red, green, blue) >= LIGHT || !(alpha >= 0.5)
}

const pixels = (token: string, percent: number, unknown = 0): number | null => {
  const [, amount, unit = ''] = NUMBER.exec(token) ?? []
  if (amount === undefined) return null
  return Number(amount) * (unit === '%' ? percent : (PIXELS.get(unit) ?? unknown))
}

function isTiny(token: string, scale = 1): boolean {
  const size = pixels(token, 0.16)
  return size !== null && size * (NUMBER.exec(token)?.[2] ? 1 : scale) < LEAST_PIXELS
}

const isFar = (token: string, back: boolean): boolean => {
  const size = pixels(token, 10, Infinity) || 0
  return size <= -FAR_PIXELS || (!back && size >= FAR_PIXELS)
}

function takesAway(property: string, value: string): boolean {
  const tokens = value.split(' ')
  if (ONLY_PLAIN.has(property)) return !PLAIN.has(value)
  if (property === 'display') return tokens.includes('none')
  if (property === 'visibility') return value === 'hidden' || value === 'collapse'
  if (property === 'color' || property === '-webkit-text-fill-color') return isFaint(value)
  if (property === 'font-size') return isTiny(value)
  if (property === 'font') return tokens.some(token => /^[+\d.]/.test(token) && !/^[1-9]00$/.test(token) && token.split('/').some((part, i) => isTiny(part, i ? 16 : 1)))
  if (property === 'line-height') return isTiny(value, 16)
  if (property === 'letter-spacing' || property === 'word-spacing') return (pixels(value, 1) ?? 0) <= -LEAST_PIXELS
  if (property === 'opacity' || property === 'zoom') return Number.parseFloat(value) * (value.endsWith('%') ? 0.01 : 1) < LEAST_SEEN
  if (/^(?:max-)?(?:height|width)$/.test(property)) return (pixels(value, 1) ?? 1) < 1
  if (property === 'text-indent' || /^(?:left|right|top|bottom|inset)$/.test(property)) return tokens.some(token => isFar(token, false))
  return property.startsWith('margin') && tokens.some(token => isFar(token, true))
}

const LOOKED_AT = /^(?:-webkit-(?:mask|text)|clip|color$|content-vis|display$|filter$|font$|font-size$|line-height$|letter|word-spacing$|mask|mso-hide$|opacity$|zoom$|(?:max-)?(?:height|width)$|text-indent$|left$|right$|top$|bottom$|inset$|margin|rotate$|scale$|transform$|translate$|unicode|visibility$|background)/

function withoutNotes(css: string): string | null {
  let kept = ''
  let at = 0
  while (true) {
    const opens = css.indexOf('/*', at)
    if (opens < 0) return kept + css.slice(at)
    const closes = css.indexOf('*/', opens + 2)
    if (closes < 0 || /[:;{}]/.test(css.slice(opens, closes))) return null
    kept += css.slice(at, opens)
    at = closes + 2
  }
}

const unescaped = (css: string): string =>
  css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_, code: string | undefined, same: string | undefined) => same ?? String.fromCodePoint(Math.min(parseInt(code ?? '', 16), 0x10ffff)))

function styleHides(css: string): boolean {
  const kept = withoutNotes(css)
  if (kept === null) return true
  const style = unescaped(kept).toLowerCase()
  if (/@import|(?:var|env|attr|calc|min|max|clamp)\(/.test(style)) return true
  for (const block of style.split(/[{}]/)) {
    let color = ''
    let behind = ''
    for (const line of block.split(';')) {
      const colon = line.indexOf(':')
      const property = line.slice(0, Math.max(colon, 0)).trim().split(/[\s"'`<>=/*_]/).at(-1) ?? ''
      if (!LOOKED_AT.test(property)) continue
      const said = line.slice(colon + 1)
      const mark = said.lastIndexOf('!')
      const value = (mark < 0 ? said : said.slice(0, mark)).trim().split(/\s+/).join(' ').replaceAll(', ', ',')
      if (property.startsWith('background')) behind = value
      else if (value.length > MAX_VALUE || takesAway(property, value)) return true
      if (property === 'color') color = value
    }
    if (color && !color.startsWith('inherit') && behind.split(' ').includes(color)) return true
  }
  return false
}

function attributeHides(tag: string, name: string, value: string): boolean {
  if (name === 'hidden' || name === 'popover') return true
  if (name === 'color' || (name === 'text' && tag === 'body')) return isFaint(value.trim().toLowerCase())
  if (name === 'width' || name === 'height') return tag !== 'img' && /^\s*0+(?:px|%)?\s*$/.test(value)
  if (name !== 'style') return false
  const style = value.replace(/&(?:quot|apos|#34|#39);/g, '"').replaceAll('&amp;', '&')
  return style.includes('&') || styleHides(style)
}

function closerOf(html: string, name: string, from: number): number {
  const end = new RegExp(`</${name}`, 'gi')
  end.lastIndex = from
  const found = end.exec(html)
  return found && /[\s/>]/.test(html[end.lastIndex] ?? '') ? found.index : -1
}

export function mayHide(html: string): boolean {
  let at = 0
  while (true) {
    at = html.indexOf('<', at)
    if (at < 0) return false
    if (html.startsWith('<!--', at)) {
      const end = /--!?>/g
      end.lastIndex = at + 2
      const found = end.exec(html)
      if (!found) return true
      if (/^\[if/i.test(html.slice(at + 4, at + 7)) && mayHide(html.slice(at + 4, found.index).split('<![endif]')[0] ?? '')) return true
      at = end.lastIndex
      continue
    }
    const next = html[at + 1] ?? ''
    if (/[!?/]/.test(next) && !/^\/[a-z]/i.test(html.slice(at + 1, at + 3))) {
      const end = html.indexOf('>', at)
      if (end < 0 || (/^<!\[if/i.test(html.slice(at, at + 5)) && !/^<!\[if !(?:supportlists|supportemptyparas|supportlinebreaknewline|vml)\]>$/i.test(html.slice(at, Math.min(end + 1, at + 60))))) return true
      at = end + 1
      continue
    }
    if (!/[a-z/]/i.test(next)) {
      at++
      continue
    }
    const opens = next !== '/'
    const tag = tagAt(html, at + (opens ? 1 : 2))
    if (!tag) return true
    at = tag.end
    if (!opens) continue
    if (NOT_READ.has(tag.name)) return true
    if (tag.name === 'link' && tag.attributes.some(([name, value]) => name === 'rel' && /stylesheet/i.test(value))) return true
    if (!NO_LOOK.has(tag.name) && tag.attributes.some(([name, value]) => attributeHides(tag.name, name, value))) return true
    if (tag.name !== 'style' && tag.name !== 'title') continue
    const end = closerOf(html, tag.name, at)
    if (end < 0 || (tag.name === 'style' && styleHides(html.slice(at, end)))) return true
    at = end
  }
}
