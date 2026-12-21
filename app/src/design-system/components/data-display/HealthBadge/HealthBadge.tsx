import type { ComponentPropsWithoutRef, MouseEventHandler, Ref } from 'react'
import './HealthBadge.css'

export const HEALTH_STATES = [
  { id: 'on-track', label: 'On track' },
  { id: 'at-risk', label: 'At risk' },
  { id: 'off-track', label: 'Off track' },
  { id: 'no-updates', label: 'No updates' },
] as const

export type HealthId = typeof HEALTH_STATES[number]['id']

export const healthLabel = (id: string): string => HEALTH_STATES.find(h => h.id === id)?.label ?? id

function HealthIcon({ health }: { health: HealthId }) {
  if (health === 'no-updates') return (
    <svg className="hbadge-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7.5" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2.36 2.36" strokeLinecap="round" />
    </svg>
  )
  return (
    <svg className="hbadge-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {health === 'on-track' && <path d="M5.15 8.25 7.1 10.05l3.75-3.9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
      {health === 'at-risk' && <><path d="M8 4.6v3.85" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /><circle cx="8" cy="11.2" r="1" fill="currentColor" /></>}
      {health === 'off-track' && <path d="m5.7 5.7 4.6 4.6m0-4.6-4.6 4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
    </svg>
  )
}

export interface HealthBadgeProps extends ComponentPropsWithoutRef<'button'> {
  health?: HealthId
  showLabel?: boolean
  dotSize?: number
  interactive?: boolean
  onClick?: MouseEventHandler<HTMLButtonElement>
  className?: string
  ref?: Ref<HTMLButtonElement>
}

export function HealthBadge({ health = 'no-updates', showLabel = true, dotSize, interactive = false, onClick, className = '', ...rest }: HealthBadgeProps) {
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
