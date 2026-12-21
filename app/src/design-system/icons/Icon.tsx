import { memo, type CSSProperties } from 'react'

export type IconMap = Record<string, string>

const extra: IconMap = {}
const shared: IconMap = {}
export function registerIcons(map: IconMap) { Object.assign(extra, map) }
export function provideIcons(map: IconMap) { Object.assign(shared, map) }

interface IconShape {
  width: number
  height: number
  html: { __html: string }
}

const parsed = new Map<string, Map<number | undefined, IconShape>>()

function shape(svg: string, size: number | undefined): IconShape {
  let bySize = parsed.get(svg)
  if (!bySize) parsed.set(svg, (bySize = new Map()))
  const hit = bySize.get(size)
  if (hit) return hit
  const [w = 0, h = 0] = (svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) || [0, 14, 14]).slice(1).map(Number)
  const scale = size ? size / Math.max(w, h) : 1
  const width = w * scale
  const height = h * scale
  const entry = { width, height, html: { __html: svg.replace('<svg ', `<svg width="${width}" height="${height}" `) } }
  bySize.set(size, entry)
  return entry
}

export interface IconProps {
  name: string
  size?: number
  color?: string
  className?: string
  style?: CSSProperties
}

export const Icon = memo(function Icon({ name, size, color, className = '', style }: IconProps) {
  const svg = extra[name] || shared[name]
  if (!svg) { console.warn('Missing icon', name); return <span className={'ico ' + className} style={{ width: size || 14, height: size || 14 }} /> }
  const { width, height, html } = shape(svg, size)
  return (
    <span className={'ico ' + className} aria-hidden="true"
      style={{ width, height, color, ...style }}
      dangerouslySetInnerHTML={html} />
  )
})
