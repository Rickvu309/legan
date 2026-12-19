const D50_TO_D65 = [
  [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
  [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
  [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
]
const XYZ_TO_LINEAR_SRGB = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
]
const D50 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585]
const EPSILON = 216 / 24389
const KAPPA = 24389 / 27

const times = (matrix, v) => matrix.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
const encode = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.sign(v) * Math.abs(v) ** (1 / 2.4) - 0.055)
const decode = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const byte = v => Math.max(0, Math.min(255, Math.round(v * 255)))
const fromLinear = ([r, g, b], a) => ({ r: byte(encode(r)), g: byte(encode(g)), b: byte(encode(b)), a })

function labToRgb(L, a, b, alpha) {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const xyz = [
    fx ** 3 > EPSILON ? fx ** 3 : (116 * fx - 16) / KAPPA,
    L > KAPPA * EPSILON ? fy ** 3 : L / KAPPA,
    fz ** 3 > EPSILON ? fz ** 3 : (116 * fz - 16) / KAPPA,
  ].map((v, i) => v * D50[i])
  return fromLinear(times(XYZ_TO_LINEAR_SRGB, times(D50_TO_D65, xyz)), alpha)
}

function oklabToRgb(L, a, b, alpha) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return fromLinear([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ], alpha)
}

function hslToRgb(h, s, l, alpha) {
  const k = n => (n + h / 30) % 12
  const c = s * Math.min(l, 1 - l)
  const f = n => l - c * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return { r: byte(f(0)), g: byte(f(8)), b: byte(f(4)), a: alpha }
}

const number = (text, whole = 1) => {
  if (text === 'none') return 0
  if (text.endsWith('%')) return (parseFloat(text) / 100) * whole
  if (text.endsWith('deg')) return parseFloat(text)
  if (text.endsWith('turn')) return parseFloat(text) * 360
  if (text.endsWith('rad')) return (parseFloat(text) * 180) / Math.PI
  const value = Number(text)
  return Number.isFinite(value) ? value : NaN
}

const argsOf = (inside, size) => {
  const [main, alpha] = inside.split('/').map(part => part.trim())
  const parts = main.split(/[\s,]+/).filter(Boolean)
  return { parts, alpha: alpha === undefined && parts.length > size ? parts.pop() : alpha }
}

const alphaOf = text => (text === undefined ? 1 : Math.max(0, Math.min(1, number(text, 1))))

function hexOf(text) {
  const digits = text.slice(1)
  if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(digits)) return null
  const full = digits.length <= 4 ? [...digits].map(d => d + d).join('') : digits
  const at = i => parseInt(full.slice(i, i + 2), 16)
  return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? Math.round((at(6) / 255) * 1000) / 1000 : 1 }
}

export function parseColour(input) {
  const text = String(input ?? '').trim().toLowerCase()
  if (!text) return null
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  if (text.startsWith('#')) return hexOf(text)
  const found = /^([a-z-]+)\((.*)\)$/.exec(text)
  if (!found) return null
  const [, fn, inside] = found
  const { parts, alpha: alphaText } = argsOf(inside, fn === 'color' ? 4 : 3)
  const alpha = alphaOf(alphaText)
  let colour = null
  if (fn === 'rgb' || fn === 'rgba') {
    const [r, g, b] = parts.map(p => (p.endsWith('%') ? number(p, 255) : number(p)))
    colour = { r: Math.round(r), g: Math.round(g), b: Math.round(b), a: alpha }
  } else if (fn === 'hsl' || fn === 'hsla') {
    colour = hslToRgb(number(parts[0]), number(parts[1], 1), number(parts[2], 1), alpha)
  } else if (fn === 'lab') {
    colour = labToRgb(number(parts[0], 100), number(parts[1], 125), number(parts[2], 125), alpha)
  } else if (fn === 'lch') {
    const [L, C, H] = [number(parts[0], 100), number(parts[1], 150), number(parts[2])]
    colour = labToRgb(L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180), alpha)
  } else if (fn === 'oklab') {
    colour = oklabToRgb(number(parts[0], 1), number(parts[1], 0.4), number(parts[2], 0.4), alpha)
  } else if (fn === 'oklch') {
    const [L, C, H] = [number(parts[0], 1), number(parts[1], 0.4), number(parts[2])]
    colour = oklabToRgb(L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180), alpha)
  } else if (fn === 'color') {
    const [space, ...values] = parts
    const v = values.map(p => number(p, 1))
    if (space === 'srgb') colour = { r: byte(v[0]), g: byte(v[1]), b: byte(v[2]), a: alpha }
    if (space === 'srgb-linear') colour = fromLinear(v, alpha)
  }
  if (!colour || [colour.r, colour.g, colour.b, colour.a].some(n => !Number.isFinite(n))) return null
  return colour
}

const two = n => n.toString(16).padStart(2, '0')

export const hex = c => `#${two(c.r)}${two(c.g)}${two(c.b)}${c.a < 1 ? two(Math.round(c.a * 255)) : ''}`

export const over = (top, below) => {
  const a = top.a + below.a * (1 - top.a)
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
  const mix = key => Math.round((top[key] * top.a + below[key] * below.a * (1 - top.a)) / a)
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: Math.round(a * 1000) / 1000 }
}

export const luminance = c => {
  const [r, g, b] = [c.r, c.g, c.b].map(v => decode(v / 255))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(text, background) {
  const seen = over(text, background)
  const [a, b] = [luminance(seen), luminance(background)].sort((x, y) => y - x)
  return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100
}

export const distance = (a, b) => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b), Math.round(Math.abs(a.a - b.a) * 255))
