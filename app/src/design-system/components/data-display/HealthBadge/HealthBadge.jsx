// HealthBadge: a project's health from its latest update, as in Linear's Projects table (On track, At risk, Off track, No updates).
import './HealthBadge.css'

export const HEALTH_STATES = [
  { id: 'on-track', label: 'On track' },
  { id: 'at-risk', label: 'At risk' },
  { id: 'off-track', label: 'Off track' },
  { id: 'no-updates', label: 'No updates' },
]
export const healthLabel = id => HEALTH_STATES.find(h => h.id === id)?.label ?? id

function HealthIcon({ health }) {
  if (health === 'no-updates') return (
    <svg className="hbadge-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1.6 1.6" />
    </svg>
  )
  return (
    <svg className="hbadge-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {health === 'on-track' && <path d="M4.5 7.2 6.2 8.8 9.5 5.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
      {health === 'at-risk' && <><path d="M7 4v3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /><circle cx="7" cy="9.8" r=".9" fill="currentColor" /></>}
      {health === 'off-track' && <path d="M5 5l4 4M9 5 5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
    </svg>
  )
}

export function HealthBadge({ health = 'no-updates', showLabel = true, dotSize, interactive = false, onClick, className = '', ...rest }) {
  const state = HEALTH_STATES.some(h => h.id === health) ? health : 'no-updates'
  const label = healthLabel(state)
  const cls = `hbadge is-${state}${interactive ? ' interactive' : ''}${showLabel ? '' : ' icon-only'} ${className}`
  const mark = dotSize
    ? <span className="hbadge-dot" style={{ width: dotSize, height: dotSize }} />
    : <HealthIcon health={state} />
  const body = <><span className={'hbadge-mark' + (interactive && !showLabel ? ' halo' : '')}>{mark}</span>{showLabel && <span className="hbadge-label">{label}</span>}</>
  if (interactive) return <button type="button" className={cls} onClick={onClick} aria-label={showLabel ? undefined : `Health: ${label}`} {...rest}>{body}</button>
  return <span className={cls} role={showLabel ? undefined : 'img'} aria-label={showLabel ? undefined : `Health: ${label}`} {...rest}>{body}</span>
}
