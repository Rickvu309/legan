// ProgressRing: Linear's sub-issue ring (2/3) and project progress (13%). A 2px arc in the tone's color fills clockwise from the top,
// and a faint track covers the rest, with a short gap between the two at each end.
import './ProgressRing.css'

const SIZES = { sm: 12, md: 14, lg: 18 }
const R = 7, C = 2 * Math.PI * R, GAP = 3, NUB = 0.5
const turn = length => (length / C) * 360

// Pass done and total for a fraction ("2/3"), or value (0-100) for a percentage. label replaces the text; label={null} hides it.
export function ProgressRing({ value, done, total, size = 'md', label, pill = false, tone = 'accent', className = '', ...rest }) {
  const fraction = total > 0 && done != null
  const pct = Math.min(100, Math.max(0, fraction ? (done / total) * 100 : (Number(value) || 0)))
  const text = label !== undefined ? label : fraction ? `${done}/${total}` : `${Math.round(pct)}%`
  const px = SIZES[size] || SIZES.md
  const name = fraction ? `${done} of ${total} done` : `${Math.round(pct)}% complete`
  // The arc starts half a gap past twelve o'clock, so the gap is centered on the top when nothing is done.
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
