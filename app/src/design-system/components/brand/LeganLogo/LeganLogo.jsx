import { vesselRing, vesselBody } from '../../../foundations/brand.js'

// The Legan mark (vessel).
export function LeganLogo({ size = 18, color = 'var(--ink)' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Legan" style={{ flex: 'none' }}>
      <path fill={color} fillRule="evenodd" d={vesselRing} />
      <path fill={color} d={vesselBody} />
    </svg>
  )
}
