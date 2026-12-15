import { icons } from './icons.js'

const extra = {}
// Areas register their own traced icons: registerIcons({ name: '<svg viewBox=...>...</svg>' })
export function registerIcons(map) { Object.assign(extra, map) }

// <Icon name="filter" /> renders at its traced size; pass size to scale the box.
export function Icon({ name, size, color, className = '', style }) {
  const svg = extra[name] || icons[name]
  if (!svg) { console.warn('Missing icon', name); return <span className={'ico ' + className} style={{ width: size || 14, height: size || 14 }} /> }
  const [w, h] = (svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) || [0, 14, 14]).slice(1).map(Number)
  const scale = size ? size / Math.max(w, h) : 1
  return (
    <span className={'ico ' + className} aria-hidden="true"
      style={{ width: w * scale, height: h * scale, color, ...style }}
      dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', `<svg width="${w * scale}" height="${h * scale}" `) }} />
  )
}
