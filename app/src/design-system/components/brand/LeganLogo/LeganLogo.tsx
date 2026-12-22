import { vesselRing, vesselBody } from '../../../foundations/brand.ts'

export interface LeganLogoProps {
  size?: number
  color?: string
}

export function LeganLogo({ size = 18, color = 'var(--mark)' }: LeganLogoProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Legan" style={{ flex: 'none' }}>
      <path fill={color} fillRule="evenodd" d={vesselRing} />
      <path fill={color} d={vesselBody} />
    </svg>
  )
}
