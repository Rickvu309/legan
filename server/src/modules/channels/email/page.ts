const names = (list: string): string[] => list.split(' ')
const TAGS = new Set(names('a abbr acronym address article aside b base big blockquote body br caption center cite code col colgroup dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 head header hr html i img ins kbd label li link main mark meta nav nobr ol p pre q s samp section small span strike strong style sub sup table tbody td tfoot th thead time title tr tt u ul v:f v:formulas v:imagedata v:path v:shape v:shapetype v:stroke var wbr xml'))
const OFFICE_TAG = /^(?:o|w|m|st1):[a-z\d]+$/
const ADDRESS_TAG = /^[^\s@]+@[^\s@]+$/
const EMPTY = new Set(names('br col hr img wbr'))
const TABLE = new Set(names('caption col colgroup table tbody td tfoot th thead tr'))
const BLOCKS = new Set([...TABLE, ...names('address article aside blockquote body center dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section ul')])
const PICTURES = new Set(names('hr img v:imagedata v:shape'))
const NO_LOOK = new Set(names('style title meta link head base'))
const LINKS = new Set(names('canonical colorschememapping edit-time-data file-list icon preconnect themedata'))
const ATTRIBUTES = new Set(names('align alt aspectratio border bordercolor cite class clear cols compact connecttype contenteditable content coordsize data datetime eqn face filled frame gradientshapeok headers href hreflang id itemprop itemscope itemtype joinstyle lang name noshade nowrap path rel role rules scope shape size spellcheck spidmax src start stroked summary tabindex target title translate type valign value wrap'))
const SCALES: ReadonlyMap<string, number> = new Map(Object.entries({ small: 0.83, sub: 0.83, sup: 0.83, h5: 0.83, h6: 0.67, h1: 2, h2: 1.5, h3: 1.17, big: 1.2 }))
const FONT_SIZES = [10, 10, 13, 16, 18, 24, 32, 48]

const COLORS: ReadonlyMap<string, string> = new Map(
  names('aqua:0ff beige:f5f5dc black:000 blue:00f brown:a52a2a canvas:fff canvastext:000 chocolate:d2691e crimson:dc143c cyan:0ff darkblue:00008b darkcyan:008b8b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkmagenta:8b008b darkorange:ff8c00 darkred:8b0000 darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f dimgray:696969 dimgrey:696969 firebrick:b22222 forestgreen:228b22 fuchsia:f0f gold:ffd700 gray:808080 green:008000 grey:808080 indigo:4b0082 lavender:e6e6fa lightblue:add8e6 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightyellow:ffffe0 lime:0f0 linktext:00e magenta:f0f maroon:800000 mediumblue:0000cd midnightblue:191970 navy:000080 olive:808000 orange:ffa500 orangered:ff4500 pink:ffc0cb purple:800080 red:f00 royalblue:4169e1 saddlebrown:8b4513 seagreen:2e8b57 silver:c0c0c0 slategray:708090 slategrey:708090 steelblue:4682b4 teal:008080 tomato:ff6347 violet:ee82ee white:fff whitesmoke:f5f5f5 window:fff windowtext:000 yellow:ff0').map(pair => pair.split(':') as [string, string]),
)
const AS_BEFORE = new Set(names('inherit initial revert unset'))
const PIXELS: ReadonlyMap<string, number> = new Map(Object.entries({ px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 38, mm: 3.8, q: 0.95, em: 16, rem: 16, ex: 8, ch: 8, '%': 10 }))
const NUMBER = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/
const SIZES: ReadonlyMap<string, number> = new Map(Object.entries({ 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 }))
const LEAST_CONTRAST = 1.5
const LEAST_ON_BLACK = 3
const LEAST_TEXT = 6
const LEAST_LINE = 10
const MOST_TEXT = 100
const LEAST_LINE_FOR_TEXT = 0.65
const MOST_FONT_LINE = 1.4
const MOST_OVERLAP = 0.35
const LEAST_WITH_INDENT = 9
const SMALL_EDGE = 3
const MOST_BORDER = 20
const MAX_VALUE = 300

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

type Look = { palest: number; darkest: number; smallest: number; largest: number; shrunk: number; grown: number; least: number; most: number; line: number; share: number; spacing: number; indented: boolean; hangs: number; inItem: boolean }

type Color = { light: number; alpha: number }

function colorOf(said: string): Color | null {
  const named = COLORS.get(said)
  const color = named ? `#${named}` : said
  let parts: number[]
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(color)) {
    parts = ((color.length < 6 ? color.slice(1).replace(/./g, '$&$&') : color.slice(1)).match(/../g) ?? []).map(two => parseInt(two, 16))
    if (parts[3] !== undefined) parts[3] /= 255
  } else {
    parts = /^rgba?\(([\d., /]*)\)$/.exec(color)?.[1]?.split(/[, /]/).filter(Boolean).map(Number) ?? []
    if (parts.length < 3 || parts.length > 4 || parts.some(part => !(part >= 0))) return null
  }
  const [red = 0, green = 0, blue = 0, alpha = 1] = parts
  const [r = 0, g = 0, b = 0] = [red, green, blue].map(one => (Math.min(one, 255) / 255 <= 0.04045 ? one / 255 / 12.92 : ((Math.min(one, 255) / 255 + 0.055) / 1.055) ** 2.4))
  return { light: 0.2126 * r + 0.7152 * g + 0.0722 * b, alpha: Math.min(alpha, 1) }
}

function takesText(look: Look, said: string): boolean {
  if (AS_BEFORE.has(said) || said === 'currentcolor' || said === 'auto') return true
  const color = colorOf(said)
  if (!color || color.alpha < 0.5) return false
  look.palest = Math.max(look.palest, color.light * color.alpha + 1 - color.alpha)
  return true
}

const NO_PICTURE = new Set(names('0 0% auto border-box bottom center content-box fixed left local no-repeat none padding-box repeat repeat-x repeat-y right scroll top'))

function takesBehind(look: Look, said: string): boolean {
  return said.split(/ (?![^(]*\))/).every(token => {
    if (AS_BEFORE.has(token) || token === 'transparent' || NO_PICTURE.has(token)) return true
    const color = colorOf(token)
    if (!color) return false
    if (color.alpha > 0) look.darkest = Math.min(look.darkest, color.light)
    return true
  })
}

const pixels = (token: string): number => {
  const [, amount, unit = ''] = NUMBER.exec(token) ?? []
  return Number(amount) * (Number(amount) === 0 ? 1 : (PIXELS.get(unit) ?? NaN))
}

function scale(look: Look, by: number): void {
  if (by < 1) look.shrunk *= by
  else look.grown *= by
}

function takesSize(look: Look, said: string, tag: string): boolean {
  if (AS_BEFORE.has(said)) return true
  const [, amount, unit = ''] = NUMBER.exec(said) ?? []
  const part = said === 'smaller' ? 0.83 : said === 'larger' ? 1.2 : unit === 'em' ? Number(amount) : unit === '%' ? Number(amount) / 100 : null
  if (part !== null) {
    if (!(part > 0) || part > 3 || (part !== 1 && !tag)) return false
    scale(look, part)
    return true
  }
  const size = SIZES.get(said) ?? (/^(?:px|pt|pc|in|cm|mm|rem)$/.test(unit) ? pixels(said) : NaN)
  look.smallest = Math.min(look.smallest, size)
  look.largest = Math.max(look.largest, size)
  return size >= LEAST_TEXT && size <= MOST_TEXT
}

function takesLine(look: Look, said: string): boolean {
  if (AS_BEFORE.has(said) || said === 'normal') return true
  const [, amount, unit] = NUMBER.exec(said) ?? []
  if (unit === '') {
    look.spacing = Math.min(look.spacing, Number(amount))
    return Number(amount) >= 1 && Number(amount) <= 4
  }
  if (unit === '%' || unit === 'em') {
    const share = Number(amount) / (unit === '%' ? 100 : 1)
    look.share = Math.min(look.share, share)
    return share >= 1 && share <= 4
  }
  const size = pixels(said)
  look.line = Math.min(look.line, size)
  return size >= LEAST_LINE && size <= MOST_TEXT
}

function takesFont(look: Look, said: string, tag: string): boolean {
  if (AS_BEFORE.has(said)) return true
  const found = /^(?:(?:normal|italic|oblique|bold|bolder|lighter|small-caps|[1-9]00) )*([^ /]+)(?:\/([^ ]+))? [^/()\d]+$/.exec(said)
  return !!found && takesSize(look, found[1] ?? '', tag) && (!found[2] || takesLine(look, found[2]))
}

function takesIndent(look: Look, said: string, tag: string): boolean {
  if (AS_BEFORE.has(said)) return true
  const size = pixels(said)
  if (size < 0) {
    if (tag !== 'p') return false
    look.indented = true
    look.hangs = Math.max(look.hangs, -size)
  }
  return size >= -24 && size <= MOST_TEXT
}

const lengths = (said: string, least: number, most: number, words = 'auto initial revert unset'): boolean =>
  said.split(' ').every(token => words.split(' ').includes(token) || (pixels(token) >= least && pixels(token) <= most))

type Takes = (look: Look, said: string, tag: string) => boolean

const oneOf = (list: string): Takes => {
  const known = new Set([...AS_BEFORE, ...names(list)])
  return (_, said) => said.split(' ').every(token => known.has(token))
}
const between = (least: number, most: number, words?: string): Takes => (_, said) => lengths(said, least, most, words)
const always: Takes = () => true
const never: Takes = () => false
const edge = (most: number): Takes => (_, said, tag) =>
  !said.includes('inherit') && said.replace(/\([^)]*\)/g, '').split(' ').every(token => !/^[+\-.\d]/.test(token) || lengths(token, 0, BLOCKS.has(tag) || PICTURES.has(tag) ? most : SMALL_EDGE))
const sized = (most: number): Takes => (_, said, tag) => said === 'auto' || ((PICTURES.has(tag) || TABLE.has(tag)) && lengths(said, 1, most))
const takesDisplay: Takes = (look, said, tag) => {
  if (!tag || TABLE.has(tag) || (look.inItem && said === 'block')) return false
  if (PICTURES.has(tag)) return /^(?:block|inline|inline-block)$/.test(said)
  return said === 'block' || said === (tag === 'li' ? 'list-item' : BLOCKS.has(tag) ? 'block' : 'inline')
}

const VISIBLE: ReadonlyMap<string, Takes> = new Map(
  (
    [
      ['font-family font-kerning font-stretch font-style font-variant font-variant-alternates font-variant-caps font-variant-east-asian font-variant-ligatures font-variant-numeric font-weight panose-1', always],
      ['hyphens line-break orphans overflow-wrap text-align text-transform white-space white-space-collapse widows word-break word-wrap -webkit-line-break -webkit-nbsp-mode', always],
      ['border-bottom-color border-bottom-style border-collapse border-color border-left-color border-left-style border-radius border-right-color border-right-style border-style border-top-color border-top-style box-sizing caret-color cursor page size -webkit-tap-highlight-color', always],
      ['mso-ansi-language mso-ascii-font-family mso-bidi-font-family mso-bidi-font-style mso-bidi-font-weight mso-bidi-language mso-fareast-font-family mso-fareast-language mso-font-alt mso-font-charset mso-font-pitch mso-font-signature mso-generic-font-family mso-hansi-font-family mso-level-number-format mso-level-number-position mso-level-tab-stop mso-level-text mso-ligatures mso-list mso-list-id mso-list-template-ids mso-list-type mso-style-link mso-style-name mso-style-next mso-style-parent mso-style-priority mso-style-type', always],
      ['border border-bottom border-bottom-width border-left border-left-width border-right border-right-width border-top border-top-width border-width', edge(MOST_BORDER)],
      ['padding padding-bottom padding-left padding-right padding-top', edge(MOST_TEXT)],
      ['height', sized(1000)],
      ['width', sized(2000)],
      ['max-width', (_, said, tag) => PICTURES.has(tag) && lengths(said, 1, 2000, 'none')],
      ['margin margin-bottom margin-left margin-right margin-top mso-margin-bottom-alt mso-margin-top-alt', between(0, 400)],
      ['display', takesDisplay],
      ['all', never],
      ['color', takesText],
      ['background background-color mso-highlight', takesBehind],
      ['animation background-image border-image box-shadow clip-path content filter float list-style-image mask mso-hide outline text-emphasis text-shadow transform transition', oneOf('none')],
      ['text-decoration', oneOf('line-through none underline')],
      ['list-style-type', oneOf('circle decimal disc lower-alpha lower-latin lower-roman none square upper-alpha upper-latin upper-roman')],
      ['vertical-align', oneOf('baseline bottom middle sub super text-bottom text-top top')],
      ['mso-themecolor', oneOf('accent1 accent2 accent3 accent4 accent5 accent6 followedhyperlink hyperlink text1 text2')],
      ['behavior', oneOf('url(#default#vml)')],
      ['direction', oneOf('ltr')],
      ['overflow overflow-x overflow-y visibility', oneOf('visible')],
      ['position', oneOf('static')],
      ['opacity', oneOf('1')],
      ['-webkit-text-size-adjust', oneOf('100% auto none')],
      ['font', takesFont],
      ['font-size', takesSize],
      ['line-height', takesLine],
      ['letter-spacing word-spacing', between(-0.5, 2, 'inherit initial normal unset')],
      ['-webkit-text-stroke-width', between(0, 0)],
      ['text-indent', takesIndent],
    ] as Array<[string, Takes]>
  ).flatMap(([list, takes]) => names(list).map((name): [string, Takes] => [name, takes])),
)
const ANYWHERE = new Set(names('auto initial normal revert unset'))

function isVisible(look: Look, line: string, tag: string): boolean {
  const found = /^\s*([a-z\d-]+)\s*:([^]*)$/.exec(line)
  if (!found) return !line.trim()
  const [, property = '', rest = ''] = found
  if (property.startsWith('--')) return true
  const said = rest.replace(/!\s*important\s*$/, '').trim().split(/\s+/).join(' ').replace(/\s*,\s*/g, ',')
  if (said.length > MAX_VALUE) return false
  return VISIBLE.get(property)?.(look, said, tag) ?? ANYWHERE.has(said)
}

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

const LIST_RULE = /(?<!\\)@list\s[\w\s:]*\{[^{}]*/gi
const LIST_INDENT = /text-indent\s*:\s*-[\w.]+\s*(?=;|$)/gi

const isEven = (text: string): boolean => text.split('"').length % 2 === 1 && text.split("'").length % 2 === 1
const RULE_FOR = /^(?:@(?:font-face|list|media|page)\b)?[\w\s.,#>+~*:()[\]\-\\"'=^$|]*$/

function styleHides(look: Look, css: string, tag = ''): boolean {
  const isSheet = !tag
  const kept = withoutNotes(css)
  if (kept === null) return true
  const style = unescaped(isSheet ? kept.replace(LIST_RULE, rule => rule.replace(LIST_INDENT, '')) : kept).toLowerCase()
  if (/(?:var|env|attr|calc|min|max|clamp)\(/.test(style) || (!isSheet && /[{}]/.test(style))) return true
  const sheet = isSheet ? style.replaceAll('<!--', '').replaceAll('-->', '') : style
  let at = 0
  while (at <= sheet.length) {
    const brace = /[{}]/g
    brace.lastIndex = at
    const end = brace.exec(sheet)?.index ?? sheet.length
    const lines = sheet.slice(at, end).split(';')
    if (sheet[end] === '{' && !RULE_FOR.test(lines.pop()?.trim() ?? '')) return true
    if (lines.some(line => !isEven(line) || !isVisible(look, line, tag))) return true
    at = end + 1
  }
  return false
}

const amount = (value: string, least: number, most: number): boolean => {
  const found = /^\s*(\d+(?:\.\d+)?)(?:px|%|\*)?\s*$/.exec(value)?.[1]
  return found !== undefined && Number(found) >= least && Number(found) <= most
}

const MARKER = /\s*<!\[if !supportlists\]>([^]{0,1000}?)<!\[endif\]>/iy
const MARK = /^(?:[^\s\u00a0]|\(?(?:\d{1,3}|[a-z]|[ivxlcdm]{1,6})[.)])[ \u00a0]+$/i
const PLAIN_SPAN = /<\/span\s*>|<span(?:\s+[a-z][\w:-]*\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>=`]+))*\s*>/gi
const MOST_CUT = 9

function markerWidth(html: string, tag: Tag): number {
  MARKER.lastIndex = tag.end
  const inside = MARKER.exec(html)?.[1] ?? ''
  const marker = inside.replace(PLAIN_SPAN, '').replace(/&(?:nbsp|#160);/g, '\u00a0').replace(/&#?\w+;/g, '·').replace(/[ \t\r\n\f]+/g, ' ').trimStart()
  return MARK.test(marker) ? (marker.length + (marker.match(/[\da-hkm-z]/gi)?.length ?? 0)) * 2.25 : 0
}

function attributeHides(look: Look, tag: string, name: string, value: string, isBare: () => boolean, marker: () => number): boolean {
  const said = value.trim().toLowerCase()
  if (name === 'style') {
    const style = value.replace(/&(?:quot|apos|#34|#39);/g, '"').replaceAll('&amp;', '&')
    if (style.includes('&')) return true
    const own = { ...look, hangs: 0 }
    if (styleHides(own, style, tag)) return true
    if (own.hangs && (!/(?:^|;)\s*mso-list\s*:/i.test(style) || marker() < own.hangs - MOST_CUT)) return true
    if (own.hangs) own.inItem = true
    if (own.darkest < look.darkest && isBare()) own.darkest = look.darkest
    Object.assign(look, own)
    return false
  }
  if (name === 'dir') return !/^(?:auto|ltr)?$/.test(said)
  if (name === 'size' && tag === 'font') {
    const size = FONT_SIZES[Number(/^[0-7]$/.exec(said)?.[0] ?? 7)] ?? 0
    look.smallest = Math.min(look.smallest, said.startsWith('-') ? 10 : size)
    look.largest = Math.max(look.largest, size)
  }
  if (EMPTY.has(tag) || ATTRIBUTES.has(name) || /^(?:data-|aria-|xmlns$|(?:xmlns|xml|o|v|w|x|m):)/.test(name)) return false
  if (name === 'color' || /^(?:text|link|vlink|alink)$/.test(name)) return !takesText(look, said)
  if (name === 'bgcolor') return isBare() ? !colorOf(said) : !takesBehind(look, said)
  if (name === 'width' || name === 'height') return !amount(value, 1, 2000)
  return /^(?:cell(?:padding|spacing)|margin(?:width|height)|(?:left|top)margin)$/.test(name) ? !amount(value, 0, MOST_TEXT) : true
}

const NO_WORDS = /(?:\s|&nbsp;|&#160;|\u00a0|<(?:br|img)\b[^<>]*>|<\/?(?:o:p|p|span|b)(?:\s[^<>]*)?>)*<\/(td|th|div)>/iy

function hasNoWords(html: string, tag: Tag): boolean {
  const start = html.slice(tag.end, tag.end + 1000)
  NO_WORDS.lastIndex = 0
  return NO_WORDS.exec(start)?.[1]?.toLowerCase() === tag.name
}

function closesNext(html: string, tag: Tag): boolean {
  const next = html.indexOf('<', tag.end)
  return next >= 0 && html.slice(next, next + tag.name.length + 3).toLowerCase() === `</${tag.name}>`
}

function otherTagHides(tag: Tag): boolean {
  const said = new Map(tag.attributes)
  if (tag.name === 'link') return !LINKS.has((said.get('rel') ?? '').toLowerCase())
  return tag.name === 'meta' && /color-scheme/i.test(said.get('name') ?? '') && !/light/i.test(said.get('content') ?? '')
}

function closerOf(html: string, name: string, from: number): number {
  const end = new RegExp(`</${name}`, 'gi')
  end.lastIndex = from
  const found = end.exec(html)
  return found && /[\s/>]/.test(html[end.lastIndex] ?? '') ? found.index : -1
}

function hides(html: string, look: Look, inShapes = false): boolean {
  let at = 0
  while (true) {
    at = html.indexOf('<', at)
    if (at < 0) return false
    if (html.startsWith('<!--', at)) {
      const end = /--!?>/g
      end.lastIndex = at + 2
      const found = end.exec(html)
      if (!found) return true
      if (/^\[if/i.test(html.slice(at + 4, at + 7)) && hides(html.slice(at + 4, found.index).split('<![endif]')[0] ?? '', look, /^\[if gte vml 1\]>/i.test(html.slice(at + 4, at + 20)))) return true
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
    if (tag.name === 'p') look.inItem = false
    if (!opens) continue
    if ((tag.name.startsWith('v:') && !inShapes) || (tag.name === 'table' && look.inItem)) return true
    if (!(TAGS.has(tag.name) || OFFICE_TAG.test(tag.name) || (ADDRESS_TAG.test(tag.name) && !tag.attributes.length)) || otherTagHides(tag)) return true
    const { shrunk, grown } = look
    scale(look, SCALES.get(tag.name) ?? 1)
    if (!NO_LOOK.has(tag.name) && tag.attributes.some(([name, value]) => attributeHides(look, tag.name, name, value, () => hasNoWords(html, tag), () => markerWidth(html, tag)))) return true
    if ((look.shrunk < shrunk || look.grown > grown) && closesNext(html, tag)) {
      look.least = Math.min(look.least, look.shrunk / shrunk)
      look.most = Math.max(look.most, look.grown / grown)
      Object.assign(look, { shrunk, grown })
    }
    if (tag.name !== 'style' && tag.name !== 'title') continue
    const end = closerOf(html, tag.name, at)
    if (end < 0 || (tag.name === 'style' && styleHides(look, html.slice(at, end)))) return true
    at = end
  }
}

const TURNS = /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
const SIGN = /&(?:rlm\b|#(?:x([\da-f]+)|(\d+)))/gi

const turns = (html: string): boolean =>
  TURNS.test(html.replace(SIGN, (_, hex: string | undefined, dec: string | undefined) => String.fromCodePoint(Math.min(hex ? parseInt(hex, 16) : Number(dec ?? 0x200f), 0x10ffff))))

export function mayHide(html: string): boolean {
  if (turns(html)) return true
  const look: Look = { palest: 0, darkest: 1, smallest: 16, largest: 16, shrunk: 1, grown: 1, least: 1, most: 1, line: Infinity, share: Infinity, spacing: MOST_FONT_LINE, indented: false, hangs: 0, inItem: false }
  if (hides(html, look)) return true
  const smallest = look.smallest * look.shrunk * look.least
  if (smallest < (look.indented ? LEAST_WITH_INDENT : LEAST_TEXT)) return true
  const largest = look.largest * look.grown * look.most
  if (Math.min(look.line, look.share * smallest) < LEAST_LINE_FOR_TEXT * largest || ((MOST_FONT_LINE - look.spacing) / 2) * largest > MOST_OVERLAP * smallest) return true
  return look.darkest + 0.05 < LEAST_ON_BLACK * 0.05 || look.darkest + 0.05 < LEAST_CONTRAST * (look.palest + 0.05)
}
