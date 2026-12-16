// Sparkline: a tiny trend line, as in Linear's Projects Status column. Optional dashed target line and an end dot.
import './Sparkline.css'

const PAD = 2

function toPoints(series, n, min, max, width, height) {
  const span = max - min || 1
  const step = n > 1 ? (width - PAD * 2) / (n - 1) : 0
  return series.map((v, i) => [PAD + i * step, height - PAD - ((v - min) / span) * (height - PAD * 2)])
}
const toPath = pts => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')

export function Sparkline({ data = [], target, width = 44, height = 16, tone = 'muted', showDot = true, label, className = '', ...rest }) {
  const line = data.filter(Number.isFinite)
  const goal = (target || []).filter(Number.isFinite)
  const all = [...line, ...goal]
  const n = Math.max(line.length, goal.length)
  const name = label ?? (line.length ? `Trend from ${line[0]} to ${line[line.length - 1]}` : 'No data yet')
  if (!all.length) return (
    <svg className={`spark tone-${tone} spark-empty ${className}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name} {...rest}>
      <line className="spark-base" x1={PAD} x2={width - PAD} y1={height - PAD} y2={height - PAD} />
    </svg>
  )
  const min = Math.min(...all), max = Math.max(...all)
  const pts = toPoints(line, n, min, max, width, height)
  const end = pts[pts.length - 1]
  return (
    <svg className={`spark tone-${tone} ${className}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name} {...rest}>
      {goal.length > 1 && <path className="spark-target" d={toPath(toPoints(goal, n, min, max, width, height))} />}
      {pts.length > 1 && <path className="spark-line" d={toPath(pts)} />}
      {showDot && end && <circle className="spark-dot" cx={end[0]} cy={end[1]} r="1.75" />}
    </svg>
  )
}
