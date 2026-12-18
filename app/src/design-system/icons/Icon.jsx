import { memo } from 'react'
const extra = {}
const shared = {}
export function registerIcons(map) { Object.assign(extra, map) }
export function provideIcons(map) { Object.assign(shared, map) }

const parsed = new Map()

function shape(svg, size) {
  let bySize = parsed.get(svg)
  if (!bySize) parsed.set(svg, (bySize = new Map()))
  const hit = bySize.get(size)
  if (hit) return hit
  const [w, h] = (svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) || [0, 14, 14]).slice(1).map(Number)
  const scale = size ? size / Math.max(w, h) : 1
  const width = w * scale
  const height = h * scale
  const entry = { width, height, html: { __html: svg.replace('<svg ', `<svg width="${width}" height="${height}" `) } }
  bySize.set(size, entry)
  return entry
}

export const Icon = memo(function Icon({ name, size, color, className = '', style }) {
  const svg = extra[name] || shared[name]
  if (!svg) { console.warn('Missing icon', name); return <span className={'ico ' + className} style={{ width: size || 14, height: size || 14 }} /> }
  const { width, height, html } = shape(svg, size)
  return (
    <span className={'ico ' + className} aria-hidden="true"
      style={{ width, height, color, ...style }}
      dangerouslySetInnerHTML={html} />
  )
})
