import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas'
import { vesselBody, vesselRing } from '../../app/src/design-system/foundations/brand.ts'
import products from './home-products.json' with { type: 'json' }

const W = 1200
const H = 630
const cqw = W / 100
const src = join(import.meta.dirname, '../src')
const gallery = join(src, 'gallery')

const family = (file, name) => {
  if (!GlobalFonts.register(readFileSync(file), name)) throw new Error(`cannot load the font ${file}`)
  return name
}
const SANS = family(join(src, 'fonts/InterVariable-landing.woff2'), 'Legan Card Inter')
const SERIF = family(join(gallery, 'Newsreader.woff2'), 'Legan Card Newsreader')

const IVORY = [['#fffdf7', 0.1], ['#f4f3e9', 0.54], ['#c3d2c7', 1]]
const SHADE = [
  [90, [['#071712c9', 0], ['#07171200', 0.84]]],
  [0, [['#020c0ab0', 0], ['#020c0a00', 0.66]]],
  [163, [['#03100d6b', 0], ['#03100d00', 0.46]]],
]
const PHOTO = { width: 1, left: 0, focus: [0.5, 0.5], mirror: false, size: 8.25, shade: SHADE }
const PHOTOS = {
  partners: {
    width: 1.41,
    left: -0.01,
    focus: [0.5, 0.47],
    shade: [
      [90, [['#04130ee0', 0], ['#03181190', 0.47], ['#03181100', 0.83]]],
      [0, [['#020c0ac0', 0], ['#020c0a00', 0.68]]],
      [160, [['#06151288', 0], ['#06151200', 0.48]]],
    ],
  },
  developer: { mirror: true },
  mobile: { width: 1.17, focus: [0.5, 0.16], mirror: true, size: 7.75 },
}

const picture = name => loadImage(readFileSync(join(gallery, `${name}.webp`)))

function fill(ctx, deg, stops) {
  const angle = (deg * Math.PI) / 180
  const dx = Math.sin(angle)
  const dy = -Math.cos(angle)
  const half = (Math.abs(W * dx) + Math.abs(H * dy)) / 2
  const gradient = ctx.createLinearGradient(W / 2 - dx * half, H / 2 - dy * half, W / 2 + dx * half, H / 2 + dy * half)
  for (const [color, at] of stops) gradient.addColorStop(at, color)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, W, H)
}

function cover(ctx, image, { width, left, focus: [fx, fy], mirror }) {
  const bw = width * W
  const bx = left * W
  const scale = Math.max(bw / image.width, H / image.height)
  const dw = image.width * scale
  const dh = image.height * scale
  ctx.save()
  if (mirror) {
    ctx.translate(2 * bx + bw, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(image, bx + (bw - dw) * fx, (H - dh) * fy, dw, dh)
  ctx.restore()
}

async function stack(ctx) {
  const layers = await Promise.all(Object.values(products).map(({ layer }) => picture(`layer-${layer}`)))
  const width = 0.46 * W
  ctx.filter = `drop-shadow(0 ${2 * cqw}px ${1.65 * cqw}px #0a2c2133)`
  for (let j = layers.length - 1; j >= 0; j--) {
    const image = layers[j]
    ctx.drawImage(image, 0.54 * W, (0.06 + 0.14 * j) * H, width, (width * image.height) / image.width)
  }
  ctx.filter = 'none'
}

function setFont(ctx, face, weight, size, tracking) {
  ctx.font = `${weight} ${size}px "${face}"`
  ctx.letterSpacing = `${tracking * size}px`
}

function write(ctx, value, x, top, height) {
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent, width } = ctx.measureText(value)
  ctx.fillText(value, x, top + (height - ascent - descent) / 2 + ascent)
  return width
}

function brand(ctx, product) {
  const top = 0.12 * H
  const row = 4.75 * cqw
  const mark = 0.07 * W - 0.3 * cqw
  ctx.save()
  ctx.translate(mark, top)
  ctx.scale(row / 48, row / 48)
  ctx.fill(new Path2D(vesselRing), 'evenodd')
  ctx.fill(new Path2D(vesselBody))
  ctx.restore()
  const name = mark + row + 1.15 * cqw
  setFont(ctx, SANS, 530, 3.15 * cqw, 0.22)
  const rule = name + write(ctx, 'LEGAN', name, top, row) + 1.55 * cqw
  if (!product) return
  const size = 3.22 * cqw
  const border = Math.max(1, Math.floor(0.12 * cqw))
  const y = Math.round(top + (row - size) / 2)
  ctx.fillRect(Math.round(rule), y, border, Math.round(top + (row + size) / 2) - y)
  setFont(ctx, SANS, 470, size, -0.02)
  write(ctx, product, Math.round(rule) + border + 2 * cqw, top, row)
}

function headline(ctx, lines, size, maxWidth) {
  const left = 0.07 * W
  setFont(ctx, SERIF, 400, size, -0.035)
  const widest = Math.max(...lines.map(line => ctx.measureText(line).width))
  const fitted = Math.min(size, (size * maxWidth) / widest)
  setFont(ctx, SERIF, 400, fitted, -0.035)
  const height = 0.99 * fitted
  const top = 0.86 * H - lines.length * height
  lines.forEach((line, i) => write(ctx, line, left, top + i * height, height))
}

export async function renderCard({ lines, product, photo, stack: showStack }) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 2 || !lines.every(line => typeof line === 'string' && line.trim())) {
    throw new TypeError('a card needs one or two lines of text')
  }
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  const look = photo && { ...PHOTO, ...PHOTOS[photo] }
  if (look) {
    ctx.fillStyle = '#121a17'
    ctx.fillRect(0, 0, W, H)
    cover(ctx, await picture(photo), look)
    for (const [deg, stops] of look.shade.toReversed()) fill(ctx, deg, stops)
  } else {
    fill(ctx, 122, IVORY)
    if (showStack) await stack(ctx)
  }
  ctx.fillStyle = look ? '#fffef6' : '#103d32'
  brand(ctx, product)
  headline(ctx, lines, (look ? look.size : 7.35) * cqw, (showStack ? 0.47 : 0.86) * W)
  return canvas.encode('png')
}
