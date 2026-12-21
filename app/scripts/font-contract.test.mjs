import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { brotliDecompressSync } from 'node:zlib'
import { readThemes } from './token-contract.mjs'

const { measured: { typography } } = JSON.parse(readFileSync(new URL('./linear-spec.json', import.meta.url), 'utf8'))

test('text, control and navigation colors match the measured demo in each theme', () => {
  const css = readFileSync(new URL('../src/design-system/tokens/tokens.css', import.meta.url), 'utf8')
  const { roles } = readThemes(css)
  for (const [theme, expected] of Object.entries(typography.reference.colors)) {
    for (const [name, value] of Object.entries(expected)) {
      assert.equal(roles[theme].get(name)?.toUpperCase(), value, theme + ' ' + name)
    }
  }
})

for (const [filename, digest] of Object.entries(typography.reference.sha256)) {
  test(`${filename} matches Inter ${typography.reference.version} measured in the Linear demo`, () => {
    const font = readFileSync(new URL('../src/design-system/fonts/' + filename, import.meta.url))
    assert.equal(createHash('sha256').update(font).digest('hex'), digest)
  })
}

const fonts = new URL('../src/design-system/fonts/', import.meta.url)
const appSource = new URL('../src/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('subsets.json', fonts), 'utf8'))
const stylesheet = readFileSync(new URL('inter.css', fonts), 'utf8')
const STYLES = ['normal', 'italic']
const LEFT_TO_EMOJI_FONTS = 0x2B1C
const PRIMARY_BUDGET = { normal: 110_000, italic: 123_000 }

const parseRanges = text => text.split(',').map(part => {
  const [start, end = start] = part.trim().replace(/^U\+/i, '').split('-').map(hex => parseInt(hex, 16))
  return [start, end]
})
const inRanges = (codepoint, ranges) => ranges.some(([start, end]) => start <= codepoint && codepoint <= end)
const subsetsOf = style => manifest.subsets.filter(entry => entry.style === style)
const primaryOf = style => subsetsOf(style).find(entry => entry.role === 'primary')

const faces = [...stylesheet.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
  family: body.match(/font-family:\s*"([^"]+)"/)[1],
  file: body.match(/src:\s*url\("\.\/([^"]+)"\)\s*format\("woff2"\)/)[1],
  style: body.match(/font-style:\s*(\w+)/)[1],
  weight: body.match(/font-weight:\s*([^;]+);/)[1],
  display: body.match(/font-display:\s*(\w+)/)[1],
  unicodeRange: body.match(/unicode-range:\s*([^;]+);/)[1].trim(),
}))

const readBase128 = (bytes, at) => {
  let value = 0
  for (let i = 0; i < 5; i++) {
    const byte = bytes[at.offset++]
    value = value * 128 + (byte & 0x7f)
    if (!(byte & 0x80)) return value
  }
  throw new Error('Bad UIntBase128')
}

const KNOWN_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill']

const readWoff2 = bytes => {
  assert.equal(bytes.toString('latin1', 0, 4), 'wOF2')
  const header = Buffer.from(bytes)
  const numTables = header.readUInt16BE(12)
  const compressedLength = header.readUInt32BE(20)
  const at = { offset: 48 }
  const directory = []
  for (let i = 0; i < numTables; i++) {
    const flags = header[at.offset++]
    const tag = (flags & 0x3f) === 63 ? header.toString('latin1', at.offset, (at.offset += 4)) : KNOWN_TAGS[flags & 0x3f]
    const version = flags >> 6
    const length = readBase128(header, at)
    const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0
    directory.push({ tag, length: transformed ? readBase128(header, at) : length })
  }
  const stream = brotliDecompressSync(header.subarray(at.offset, at.offset + compressedLength))
  const tables = {}
  let offset = 0
  for (const { tag, length } of directory) {
    tables[tag] = stream.subarray(offset, offset + length)
    offset += length
  }
  return tables
}

const segmentedCoverage = (cmap, start) => {
  const found = new Set()
  const groups = cmap.readUInt32BE(start + 12)
  for (let i = 0; i < groups; i++) {
    const group = start + 16 + i * 12
    for (let codepoint = cmap.readUInt32BE(group); codepoint <= cmap.readUInt32BE(group + 4); codepoint++) found.add(codepoint)
  }
  return found
}

const segmentToDeltaCoverage = (cmap, start) => {
  const found = new Set()
  const segments = cmap.readUInt16BE(start + 6) / 2
  const ends = start + 14
  const starts = ends + segments * 2 + 2
  const deltas = starts + segments * 2
  const rangeOffsets = deltas + segments * 2
  for (let i = 0; i < segments; i++) {
    const delta = cmap.readUInt16BE(deltas + i * 2)
    const rangeOffset = cmap.readUInt16BE(rangeOffsets + i * 2)
    for (let codepoint = cmap.readUInt16BE(starts + i * 2); codepoint <= cmap.readUInt16BE(ends + i * 2) && codepoint !== 0xffff; codepoint++) {
      const indexed = rangeOffset && cmap.readUInt16BE(rangeOffsets + i * 2 + rangeOffset + (codepoint - cmap.readUInt16BE(starts + i * 2)) * 2)
      const glyph = rangeOffset ? indexed && (indexed + delta) & 0xffff : (codepoint + delta) & 0xffff
      if (glyph) found.add(codepoint)
    }
  }
  return found
}

const codepointsOf = tables => {
  const cmap = tables.cmap
  const subtables = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => cmap.readUInt32BE(4 + i * 8 + 4))
  const segmented = subtables.find(start => cmap.readUInt16BE(start) === 12)
  if (segmented !== undefined) return segmentedCoverage(cmap, segmented)
  return segmentToDeltaCoverage(cmap, subtables.find(start => cmap.readUInt16BE(start) === 4))
}

const featureTagsOf = table => {
  const list = table.readUInt16BE(6)
  return new Set(Array.from({ length: table.readUInt16BE(list) }, (_, i) => table.toString('latin1', list + 2 + i * 6, list + 6 + i * 6)))
}

const parsed = new Map()
const fontFile = file => {
  if (!parsed.has(file)) {
    const tables = readWoff2(readFileSync(new URL(file, fonts)))
    parsed.set(file, { codepoints: codepointsOf(tables), gsub: featureTagsOf(tables.GSUB), gpos: featureTagsOf(tables.GPOS) })
  }
  return parsed.get(file)
}

const sourceFiles = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(?:[cm]?[jt]sx?|css)$/.test(entry.name))
  .map(entry => readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8'))

const VARIANT_FEATURES = {
  'tabular-nums': 'tnum', 'proportional-nums': 'pnum', 'slashed-zero': 'zero', 'ordinal': 'ordn',
  'diagonal-fractions': 'frac', 'stacked-fractions': 'afrc', 'super': 'sups', 'sub': 'subs',
  'discretionary-ligatures': 'dlig', 'contextual': 'calt', 'titling-caps': 'titl',
}
const APP_FEATURES = ['calt', 'case', 'cpsp', 'cv08', 'kern', 'tnum', 'zero']
const BROWSER_DEFAULT_FEATURES = ['rvrn', 'ccmp', 'locl', 'mark', 'mkmk', 'kern', 'liga', 'clig', 'calt', 'rlig', 'curs', 'dist', 'abvm', 'blwm', 'abvs', 'blws']

const usedFeatures = () => {
  const used = new Set(['kern'])
  for (const text of sourceFiles(appSource)) {
    for (const [, value] of text.matchAll(/(?:font-feature-settings|fontFeatureSettings|--features-[\w-]+)\s*:\s*([^;}\n]+)/g)) {
      for (const [, tag] of value.matchAll(/["']([a-z0-9]{4})["']/g)) used.add(tag)
    }
    for (const [, value] of text.matchAll(/(?:font-variant(?:-numeric|-position|-ligatures|-caps)?|fontVariant(?:Numeric|Position|Ligatures|Caps)?)\s*:\s*([^;}\n]+)/g)) {
      for (const word of value.match(/[a-z-]+/g) ?? []) if (Object.hasOwn(VARIANT_FEATURES, word)) used.add(VARIANT_FEATURES[word])
    }
  }
  return used
}

test('the app turns on exactly the features the subsets are built around', () => {
  assert.deepEqual([...usedFeatures()].sort(), APP_FEATURES)
})

for (const style of STYLES) {
  test(`${style} subsets keep exactly the browser default features Inter has plus the features the app turns on`, () => {
    const source = fontFile(manifest.source[style])
    const defaults = BROWSER_DEFAULT_FEATURES.filter(tag => source.gsub.has(tag) || source.gpos.has(tag))
    const used = usedFeatures()
    assert.deepEqual(manifest.keptFeatures[style], [...new Set([...defaults, ...used])].sort())
    for (const tag of used) assert.ok(manifest.keptFeatures[style].includes(tag), tag)
    for (const entry of subsetsOf(style)) {
      const { gsub, gpos } = fontFile(entry.file)
      for (const tag of [...gsub, ...gpos]) assert.ok(manifest.keptFeatures[style].includes(tag), `${entry.file} ${tag}`)
    }
  })
}

test('inter.css declares each subset from subsets.json in order with its unicode range', () => {
  assert.deepEqual(faces.map(({ file, style, unicodeRange }) => ({ file, style, unicodeRange })),
    manifest.subsets.map(({ file, style, unicodeRange }) => ({ file, style, unicodeRange })))
  for (const face of faces) {
    assert.equal(face.family, 'Inter Variable')
    assert.equal(face.weight.trim(), '100 900')
    assert.equal(face.display, 'swap')
  }
  assert.equal(faces[0].file, primaryOf('normal').file)
  assert.equal(primaryOf('normal').file, 'InterVariable-primary.woff2')
  assert.equal(primaryOf('italic').file, 'InterVariable-Italic-primary.woff2')
  for (const style of STYLES) assert.equal(faces.find(face => face.style === style).file, primaryOf(style).file)
})

test('index.html preloads only the primary roman subset', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const preloads = [...html.matchAll(/<link rel="preload" as="font"[^>]*href="([^"]+)"/g)].map(([, href]) => href)
  assert.deepEqual(preloads, ['./src/design-system/fonts/InterVariable-primary.woff2'])
})

for (const style of STYLES) {
  test(`${style} unicode ranges do not overlap and leave U+2B1C to emoji fonts`, () => {
    const ranges = subsetsOf(style).flatMap(entry => parseRanges(entry.unicodeRange)).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i - 1][1] < ranges[i][0], `U+${ranges[i][0].toString(16)} overlaps`)
    assert.ok(!inRanges(LEFT_TO_EMOJI_FONTS, ranges))
  })

  test(`${style} subsets map exactly what their ranges promise and together cover the whole font`, () => {
    const source = fontFile(manifest.source[style])
    const covered = new Set()
    for (const entry of subsetsOf(style)) {
      const { codepoints } = fontFile(entry.file)
      const ranges = parseRanges(entry.unicodeRange)
      const promised = [...source.codepoints].filter(codepoint => codepoint !== LEFT_TO_EMOJI_FONTS && inRanges(codepoint, ranges))
      assert.deepEqual([...codepoints].sort((a, b) => a - b), promised, entry.file)
      assert.deepEqual([...codepoints].sort((a, b) => a - b), [...source.codepoints].filter(codepoint => inRanges(codepoint, parseRanges(entry.codepoints))), entry.file)
      for (const codepoint of codepoints) covered.add(codepoint)
    }
    const expected = [...source.codepoints].filter(codepoint => codepoint !== LEFT_TO_EMOJI_FONTS)
    assert.deepEqual([...covered].sort((a, b) => a - b), expected)
  })

  test(`${style} primary subset keeps every kept feature the source font has`, () => {
    const source = fontFile(manifest.source[style])
    const primary = fontFile(primaryOf(style).file)
    for (const tag of manifest.keptFeatures[style]) {
      if (source.gsub.has(tag)) assert.ok(primary.gsub.has(tag), `GSUB ${tag}`)
      if (source.gpos.has(tag)) assert.ok(primary.gpos.has(tag), `GPOS ${tag}`)
    }
    for (const tag of ['calt', 'case', 'ccmp', 'cv08', 'locl', 'tnum', 'zero']) assert.ok(primary.gsub.has(tag), `GSUB ${tag}`)
    for (const tag of ['kern', 'cpsp', 'mark', 'mkmk']) assert.ok(primary.gpos.has(tag), `GPOS ${tag}`)
  })

  test(`${style} primary subset stays under its byte budget`, () => {
    const bytes = readFileSync(new URL(primaryOf(style).file, fonts)).length
    assert.ok(bytes <= PRIMARY_BUDGET[style], `${bytes} bytes`)
  })
}

test('each subset file is the woff2 subsets.json records', () => {
  for (const entry of manifest.subsets) {
    const url = new URL(entry.file, fonts)
    assert.ok(existsSync(url), entry.file)
    const bytes = readFileSync(url)
    assert.equal(bytes.toString('latin1', 0, 4), 'wOF2', entry.file)
    assert.equal(bytes.length, entry.bytes, entry.file)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, entry.file)
  }
})

test('every non-ASCII character the app source writes that Inter has comes from the primary subset', () => {
  const spacing = char => char.codePointAt(0) > 0x7f && !/\p{Mn}/u.test(char)
  const written = new Set(sourceFiles(appSource).flatMap(text => [...text].filter(spacing).map(char => char.codePointAt(0))))
  for (const style of STYLES) {
    const source = fontFile(manifest.source[style])
    const primary = fontFile(primaryOf(style).file)
    const missing = [...written].filter(codepoint => codepoint !== LEFT_TO_EMOJI_FONTS && source.codepoints.has(codepoint) && !primary.codepoints.has(codepoint))
    assert.deepEqual(missing.map(codepoint => 'U+' + codepoint.toString(16).toUpperCase()), [], style)
  }
})
