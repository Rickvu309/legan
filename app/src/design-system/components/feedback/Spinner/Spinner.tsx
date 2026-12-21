import { useDelayedPending } from '../../../hooks/useDelayedPending.ts'
import './Spinner.css'

const SIZES = { sm: 12, md: 16, lg: 20 }

export type SpinnerSize = keyof typeof SIZES

export interface SpinnerProps {
  size?: SpinnerSize | number
  tone?: 'muted' | 'accent' | 'inherit'
  active?: boolean
  delayed?: boolean
  label?: string
  className?: string
}

export function Spinner({ size = 'md', tone = 'muted', active = true, delayed = false, label = 'Loading', className = '' }: SpinnerProps) {
  const showDelayed = useDelayedPending(active, { delay: 100, minDuration: 500 })
  const visible = delayed ? showDelayed : active
  if (!visible) return null
  const px = typeof size === 'number' ? size : (SIZES[size] || 16)
  return (
    <span className={`spin-atom spin-${tone} ${className}`} role="status" aria-label={label}>
      <svg width={px} height={px} viewBox="0 0 16 16" aria-hidden="true">
        <circle className="spin-track" cx="8" cy="8" r="6" fill="none" strokeWidth="1.75" />
        <path className="spin-arc" d="M8 2a6 6 0 0 1 6 6" fill="none" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    </span>
  )
}
