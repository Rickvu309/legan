// ProgressRing: a small circle that fills clockwise with completion, as on Linear's sub-issue pills (2/3) and project status (13%).
import './ProgressRing.css'

const SIZES = { sm: 12, md: 14, lg: 18 }

// Pass done and total for a fraction ("2/3"), or value (0-100) for a percentage. label replaces the text; label={null} hides it.
export function ProgressRing({ value, done, total, size = 'md', label, pill = false, tone = 'accent', className = '', ...rest }) {
  const fraction = total > 0 && done != null
  const pct = Math.min(100, Math.max(0, fraction ? (done / total) * 100 : (Number(value) || 0)))
  const text = label !== undefined ? label : fraction ? `${done}/${total}` : `${Math.round(pct)}%`
  const px = SIZES[size] || SIZES.md
  const name = fraction ? `${done} of ${total} done` : `${Math.round(pct)}% complete`
  return (
    <span className={`pring ${size} tone-${tone}${pill ? ' pill' : ''} ${className}`}
      role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={name} {...rest}>
      <svg className="pring-svg" width={px} height={px} viewBox="0 0 14 14" aria-hidden="true">
        <circle className="pring-track" cx="7" cy="7" r="6" />
        {pct >= 100
          ? <circle className="pring-full" cx="7" cy="7" r="6" />
          : <circle className="pring-fill" cx="7" cy="7" r="3" pathLength="100" strokeDasharray={`${pct} 100`} transform="rotate(-90 7 7)" />}
      </svg>
      {text != null && text !== '' && <span className="pring-text">{text}</span>}
    </span>
  )
}
