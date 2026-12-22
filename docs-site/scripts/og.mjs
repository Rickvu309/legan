import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vesselBody, vesselRing } from '../../app/src/design-system/foundations/brand.ts'
import { OG_SIZE, ogPath } from './seo.mjs'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fontFile = join(root, '../app/src/design-system/fonts/InterVariable.woff2')
const defaultCache = join(root, 'node_modules/.cache/legan-docs-og')

const COLORS = { forest: '#24451F', deep: '#0B2A16', page: '#F7F7F4', pine: '#0E4A2E', ink: '#1B1B1B', leaf: '#CFE3BF' }
const { width: W, height: H } = OG_SIZE
const TITLE_WIDTH = 940

let fontPromise = null
async function loadFont() {
  if (!fontPromise) {
    fontPromise = (async () => {
      const { decompress } = require('wawoff2')
      const fontkit = require('fontkit')
      return fontkit.create(Buffer.from(await decompress(readFileSync(fontFile))))
    })()
  }
  return fontPromise
}

const weights = new Map()
const fontAt = (font, wght) => {
  if (!weights.has(wght)) weights.set(wght, font.getVariation({ wght, opsz: 32 }))
  return weights.get(wght)
}

export function shape(font, text, { size, tracking = 0 }) {
  const run = font.layout(text)
  const scale = size / font.unitsPerEm
  const glyphs = []
  let x = 0
  run.glyphs.forEach((glyph, i) => {
    const position = run.positions[i]
    glyphs.push({ glyph, x: x + position.xOffset * scale, y: -position.yOffset * scale })
    x += position.xAdvance * scale + tracking * size
  })
  const width = x - (glyphs.length ? tracking * size : 0)
  const path = (left, baseline) => glyphs.map(({ glyph, x: gx, y: gy }) => glyph.path.scale(scale, -scale).translate(left + gx, baseline + gy).toSVG()).join('')
  return { width, path }
}

export function wrap(font, text, size, maxWidth) {
  const words = text.split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (const word of words) {
    const next = line ? line + ' ' + word : word
    if (line && shape(font, next, { size }).width > maxWidth) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function fitTitle(font, title) {
  for (const size of [84, 76, 68, 60]) {
    const lines = wrap(font, title, size, TITLE_WIDTH)
    if (lines.length <= 2) return { size, lines }
  }
  const lines = wrap(font, title, 56, TITLE_WIDTH)
  if (lines.length > 3) lines.splice(2, lines.length - 2, lines.slice(2).join(' ').replace(/\s+\S*$/, '') + '…')
  return { size: 56, lines }
}

const escapeXml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export async function backgroundSvg() {
  const word = fontAt(await loadFont(), 450)
  const mark = 46
  const legan = shape(word, 'LEGAN', { size: 34, tracking: 0.32 })
  const docs = shape(word, 'Docs', { size: 32, tracking: 0 })
  const gap = 18
  const divider = 22
  const lockupWidth = mark + gap + legan.width + divider * 2 + docs.width
  const lockupLeft = (W - lockupWidth) / 2
  const lockupBaseline = 578
  const dividerX = lockupLeft + mark + gap + legan.width + divider

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<filter id="canopy" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="0.0032 0.0058" numOctaves="5" seed="11" result="noise"/>
<feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.62  0 0 0 0 0.78  0 0 0 0 0.5  0 0 0 1.9 -0.86"/>
</filter>
<filter id="glow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="7"/></filter>
<radialGradient id="shade" cx="50%" cy="44%" r="62%">
<stop offset="0" stop-color="${COLORS.deep}" stop-opacity=".78"/>
<stop offset=".6" stop-color="${COLORS.deep}" stop-opacity=".42"/>
<stop offset="1" stop-color="${COLORS.deep}" stop-opacity=".1"/>
</radialGradient>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#0F2E17"/>
<stop offset="1" stop-color="${COLORS.forest}"/>
</linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#F2F8E8" stop-opacity=".85"/>
<stop offset=".5" stop-color="#DDEBCF" stop-opacity=".55"/>
<stop offset="1" stop-color="#F2F8E8" stop-opacity=".8"/>
</linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<rect width="${W}" height="${H}" filter="url(#canopy)" opacity=".7"/>
<rect width="${W}" height="${H}" fill="url(#shade)"/>
<circle cx="600" cy="760" r="700" fill="none" stroke="#E9F3DC" stroke-opacity=".28" stroke-width="16" filter="url(#glow)"/>
<circle cx="600" cy="760" r="700" fill="none" stroke="url(#rim)" stroke-width="3"/>
<circle cx="600" cy="760" r="688" fill="none" stroke="#E9F3DC" stroke-opacity=".22" stroke-width="1.5"/>
<path fill="${COLORS.page}" d="M70 ${H}V512C250 478 400 452 600 452S930 484 1130 516V${H}Z"/>
<g transform="translate(${lockupLeft} ${lockupBaseline - mark * 0.78}) scale(${mark / 48})">
<path fill="${COLORS.pine}" fill-rule="evenodd" d="${vesselRing}"/>
<path fill="${COLORS.pine}" d="${vesselBody}"/>
</g>
<path fill="${COLORS.ink}" d="${legan.path(lockupLeft + mark + gap, lockupBaseline)}"/>
<rect x="${dividerX - 0.75}" y="${lockupBaseline - 28}" width="1.5" height="32" fill="${COLORS.ink}" fill-opacity=".25"/>
<path fill="${COLORS.pine}" d="${docs.path(dividerX + divider, lockupBaseline)}"/>
</svg>`
}

export async function ogSvg({ title, group }, background) {
  const base = await loadFont()
  const display = fontAt(base, 500)
  const caps = fontAt(base, 560)
  const fit = fitTitle(display, title)
  const lineHeight = fit.size * 1.08
  const blockTop = 300 - (fit.lines.length * lineHeight) / 2
  const titlePaths = fit.lines.map((line, i) => {
    const run = shape(display, line, { size: fit.size, tracking: -0.02 })
    return run.path((W - run.width) / 2, blockTop + fit.size * 0.8 + i * lineHeight)
  })
  const eyebrow = shape(caps, group.toUpperCase(), { size: 20, tracking: 0.2 })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<title>${escapeXml(title)}</title>
<image width="${W}" height="${H}" href="data:image/png;base64,${background.toString('base64')}"/>
<path fill="${COLORS.leaf}" fill-opacity=".9" d="${eyebrow.path((W - eyebrow.width) / 2, blockTop - 34)}"/>
<path fill="#FFFFFF" d="${titlePaths.join('')}"/>
</svg>`
}

const templateHash = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).update(readFileSync(fontFile)).digest('hex')

export const ogKey = ({ title, group }) => createHash('sha256').update(templateHash).update('\0' + title + '\0' + group).digest('hex').slice(0, 24)

const rasterize = svg => {
  const { Resvg } = require('@resvg/resvg-js')
  return new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { loadSystemFonts: false } }).render().asPng()
}

let backgroundPromise = null
const background = () => (backgroundPromise ??= backgroundSvg().then(rasterize))

export async function renderOg(page) {
  return rasterize(await ogSvg(page, await background()))
}

export async function writeOgImages({ dist, pages, cacheDir = defaultCache }) {
  mkdirSync(cacheDir, { recursive: true })
  let rendered = 0
  for (const page of pages) {
    const cached = join(cacheDir, ogKey(page) + '.png')
    if (!existsSync(cached)) {
      writeFileSync(cached, await renderOg(page))
      rendered++
    }
    const target = join(dist, ogPath(page.url))
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(cached, target)
  }
  return { rendered, reused: pages.length - rendered }
}
