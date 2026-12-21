import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import './ProgressRing.css'

export type ProgressRingSize = 'sm' | 'md' | 'lg'
export type ProgressRingTone = 'accent' | 'muted' | 'review' | 'pending' | 'error'

export interface ProgressRingProps extends ComponentPropsWithoutRef<'span'> {
  value?: number
  done?: number
  total?: number
  size?: ProgressRingSize
  label?: ReactNode
  pill?: boolean
  tone?: ProgressRingTone
  className?: string
}

const SIZES: Record<ProgressRingSize, number> = { sm: 12, md: 14, lg: 18 }
const R = 7, C = 2 * Math.PI * R, GAP = 3, NUB = 0.5
const turn = (length: number) => (length / C) * 360

export function ProgressRing({ value, done, total, size = 'md', label, pill = false, tone = 'accent', className = '', ...rest }: ProgressRingProps) {
  const fraction = total !== undefined && total > 0 && done != null
  const pct = Math.min(100, Math.max(0, fraction ? (done / total) * 100 : (Number(value) || 0)))
  const text = label !== undefined ? label : fraction ? `${done}/${total}` : `${Math.round(pct)}%`
  const px = SIZES[size] || SIZES.md
  const name = fraction ? `${done} of ${total} done` : `${Math.round(pct)}% complete`
  const arc = Math.max(NUB, (pct / 100) * (C - GAP * 2))
  const start = -90 + turn(GAP / 2)
  const track = C - arc - GAP * 2
  return (
    <span className={`pring ${size} tone-${tone}${pill ? ' pill' : ''} ${className}`}
      role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={name} {...rest}>
      <svg className="pring-svg" width={px} height={px} viewBox="0 0 16 16" aria-hidden="true">
        {pct >= 100
          ? <circle className="pring-fill" cx="8" cy="8" r={R} />
          : <>
            {track > 0 && <circle className="pring-track" cx="8" cy="8" r={R} strokeDasharray={`${track} ${C}`} style={{ transform: `rotate(${start + turn(arc + GAP)}deg)` }} />}
            <circle className="pring-fill" cx="8" cy="8" r={R} strokeDasharray={`${arc} ${C}`} style={{ transform: `rotate(${start}deg)` }} />
          </>}
      </svg>
      {text != null && text !== '' && <span className="pring-text">{text}</span>}
    </span>
  )
}
