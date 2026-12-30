import { readdirSync, readFileSync } from 'node:fs'
import { create, type Font } from 'fontkit'
import { CannotMake, NO_LETTERS } from './files.ts'

export type Face = { font: Font; ascent: number; descent: number; gap: number }
export type Drawn = { face: Face; text: string; width: number; says: string | null }

const HERE = new URL('./fonts/', import.meta.url)
const ENGINE_FONTS = new URL('../../fonts/', import.meta.resolve('legan-deck-engine'))
const AS_WORD = { kern: false, liga: false, clig: false, dlig: false, calt: false }

const SERIF = /times|serif(?<!sans.?serif)|georgia|cambria|garamond|palatino|book antiqua|bookman|century(?! gothic)|baskerville|didot|bodoni|constantia|minion|caslon|roman|tinos/i
const FIXED = /courier|mono|consolas|menlo|monaco|typewriter|fixed|cousine|lucida console/i
const ROUND = /calibri|carlito/i

const familyOf = (font: string) => (ROUND.test(font) ? 'Carlito' : FIXED.test(font) ? 'LiberationMono' : SERIF.test(font) ? 'LiberationSerif' : 'LiberationSans')

function fileOf(name: string): URL {
  if (!name.startsWith('Carlito')) return new URL(`${name}.ttf`, HERE)
  const path = readdirSync(ENGINE_FONTS, { recursive: true, encoding: 'utf8' }).find(p => p.endsWith(`${name}.ttf`))
  if (!path) throw new Error(`The deck engine carries no ${name}.`)
  return new URL(path, ENGINE_FONTS)
}

const files = new Map<string, Buffer>()

function openFace(name: string): Face {
  const bytes = files.get(name) ?? readFileSync(fileOf(name))
  files.set(name, bytes)
  const font = create(bytes) as Font
  const asWord = Object.create(font, { layout: { value: (text: string) => font.layout(text, AS_WORD) } }) as Font
  return { font: asWord, ascent: font.ascent / font.unitsPerEm, descent: -font.descent / font.unitsPerEm, gap: font.lineGap / font.unitsPerEm }
}

const SCRIPTS: readonly [string, RegExp][] = [
  ['Japanese', /[\p{Script=Hiragana}\p{Script=Katakana}]/u], ['Chinese', /\p{Script=Han}/u], ['Korean', /\p{Script=Hangul}/u], ['Arabic', /\p{Script=Arabic}/u],
  ['Hebrew', /\p{Script=Hebrew}/u], ['Thai', /\p{Script=Thai}/u], ['Lao', /\p{Script=Lao}/u], ['Khmer', /\p{Script=Khmer}/u], ['Hindi', /\p{Script=Devanagari}/u],
]

const LETTER = /[\p{L}\p{Nd}\p{Nl}]/u
const NAMELESS = /[\p{M}\p{Z}\p{Co}\p{Cn}\p{Cs}]/u

function noLetters(text: string): CannotMake {
  const script = SCRIPTS.find(([, letters]) => letters.test(text))?.[0]
  return new CannotMake(NO_LETTERS, script ?? (LETTER.test(text) ? 'some letters' : NAMELESS.test(text) ? 'some signs' : `the sign ${text}`))
}

const FROM_THE_RIGHT = /[\p{Script=Hebrew}\p{Script=Arabic}]/u
const UNSEEN = /[\p{Cc}\p{Cf}\p{Variation_Selector}]/gu
const SKIN = /\p{Emoji_Modifier}/gu
const UNIT = /\p{RGI_Emoji}|./gsv
const EMOJI = /^\p{RGI_Emoji}$/v
const PLAIN = /^[\x20-\x7e\u00c0-\u00ffĂăĐđĨĩŨũƠơƯư\u1ea0-\u1ef9]*$/
const ALIKE: Record<string, string> = {
  '⇒': '→', '⇐': '←', '⇔': '↔', '⟶': '→', '⟵': '←', '⟷': '↔', '⟹': '→', '⟸': '←', '⟺': '↔', '⇑': '↑', '⇓': '↓',
  '⟨': '‹', '⟩': '›', '〈': '‹', '〉': '›', '\u2329': '‹', '\u232a': '›', '⟪': '«', '⟫': '»', '《': '«', '》': '»',
  '「': '“', '」': '”', '『': '“', '』': '”', '〝': '“', '〞': '”', '〟': '”', '【': '[', '】': ']', '〔': '[', '〕': ']', '〖': '[', '〗': ']',
  '〜': '~', '∼': '~', '⁓': '~', '、': ',', '。': '.', '・': '·', '‧': '·', '⋯': '…', '※': '*', '∗': '*', '∣': '|', '∶': ':', '∖': '\\',
  '‣': '•', '⁃': '•', '\uf0b7': '•', '\uf0a7': '▪', '∅': 'Ø', '⌀': 'Ø', '\ufffd': '□', '━': '─', '┃': '│', '╭': '┌', '╮': '┐', '╰': '└', '╯': '┘',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [[0x2780, 0x2460], [0x24f5, 0x2460], [0x278a, 0x2776]].map(([from = 0, to = 0]) => [String.fromCodePoint(from + i), String.fromCodePoint(to + i)])).flat()),
}

export function createFonts() {
  const faces = new Map<string, Face>()
  const families = new Map<string, string>()
  const drawn = new Map<Face, Map<string, Drawn[]>>()
  const face = (name: string): Face => {
    const open = faces.get(name) ?? openFace(name)
    faces.set(name, open)
    return open
  }
  const family = (font: string): string => {
    const known = families.get(font) ?? familyOf(font)
    families.set(font, known)
    return known
  }
  const faceOf = ({ font, bold, italic }: { font: string; bold: boolean; italic: boolean }) => face(`${family(font)}-${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}${bold || italic ? '' : 'Regular'}`)
  const widthOf = (at: Face, text: string) => at.font.layout(text).advanceWidth / at.font.unitsPerEm
  const covers = (at: Face, text: string) => Array.from(text).every(c => at.font.hasGlyphForCodePoint(c.codePointAt(0) ?? 0))

  const emoji = (text: string): string | null => {
    const at = face('NotoEmoji')
    const tries = [text, text.replace(SKIN, ''), text.replace(SKIN, '').replace(UNSEEN, '')]
    return tries.find((t, i) => t && at.font.layout(t).glyphs.filter(g => g.id === 0 || g.advanceWidth > 0).length === 1 && at.font.layout(t).glyphs[0]?.id !== 0 || (i === 2 && covers(at, t))) ?? null
  }

  const drawUnit = (unit: string, first: Face): { face: Face; text: string; says: string | null } | null => {
    if (EMOJI.test(unit)) {
      const text = emoji(unit)
      if (text) return { face: face('NotoEmoji'), text, says: null }
    }
    const seen = unit.replace(UNSEEN, '')
    if (!seen) return null
    if (FROM_THE_RIGHT.test(seen)) throw noLetters(seen)
    const others = [first, ...['LiberationSans-Regular', 'Carlito-Regular', 'NotoSansSymbols2-Regular', 'NotoEmoji'].map(face)]
    for (const text of [seen, ALIKE[seen] ?? seen.normalize('NFKC')]) {
      const at = others.find(f => covers(f, text))
      if (at) return { face: at, text, says: text === seen ? null : seen }
    }
    throw noLetters(seen)
  }

  const draw = (text: string, first: Face): Drawn[] => {
    if (PLAIN.test(text)) return [{ face: first, text, width: widthOf(first, text), says: null }]
    const parts: Omit<Drawn, 'width'>[] = []
    for (const [unit] of text.matchAll(UNIT)) {
      const part = drawUnit(unit, first)
      const last = parts.at(-1)
      if (!part) continue
      if (last && last.face === part.face && last.says === null && part.says === null) last.text += part.text
      else parts.push(part)
    }
    return parts.map(part => ({ ...part, width: widthOf(part.face, part.text) }))
  }

  return {
    faceOf,
    drawn(text: string, letters: { font: string; bold: boolean; italic: boolean }): Drawn[] {
      const first = faceOf(letters)
      const words = drawn.get(first) ?? new Map<string, Drawn[]>()
      drawn.set(first, words)
      const known = words.get(text) ?? draw(text, first)
      words.set(text, known)
      return known
    },
  }
}

export type Fonts = ReturnType<typeof createFonts>
