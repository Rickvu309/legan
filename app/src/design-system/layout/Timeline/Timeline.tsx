import type { ElementType, HTMLAttributes, MouseEventHandler, ReactNode, Ref } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import './Timeline.css'

const clamp = (n: number) => Math.min(100, Math.max(0, Number(n) || 0))

export interface TimelineProps {
  columns?: string[]
  todayPercent?: number | null
  children?: ReactNode
  className?: string
}

export function Timeline({ columns = [], todayPercent, children, className = '' }: TimelineProps) {
  const today = todayPercent == null ? null : clamp(todayPercent)
  const cols = { gridTemplateColumns: `repeat(${columns.length || 1}, minmax(0, 1fr))` }
  return (
    <div className={'tline' + (className ? ' ' + className : '')} role="group" aria-label="Timeline">
      <div className="tline-head">
        <div className="tline-head-label">Projects</div>
        <div className="tline-track tline-cols" style={cols}>
          {columns.map(c => <div key={c} className="tline-col-label">{c}</div>)}
          {today != null && <span className="tline-today-dot" style={{ left: today + '%' }} title="Today" />}
        </div>
      </div>
      <div className="tline-body">
        <div className="tline-grid" aria-hidden="true" style={cols}>
          {columns.map(c => <span key={c} />)}
          {today != null && <span className="tline-today" style={{ left: today + '%' }} />}
        </div>
        {children}
      </div>
    </div>
  )
}

export interface TimelineRowProps {
  label?: ReactNode
  icon?: string | ReactNode
  sublabel?: ReactNode
  children?: ReactNode
}

export function TimelineRow({ label, icon, sublabel, children }: TimelineRowProps) {
  return (
    <div className="tline-row">
      <div className="tline-row-label">
        {icon && (typeof icon === 'string' ? <Icon name={icon} className="tline-row-icon" /> : <span className="tline-row-icon">{icon}</span>)}
        <span className="tline-row-text">
          <span className="tline-row-title">{label}</span>
          {sublabel && <span className="tline-row-sub">{sublabel}</span>}
        </span>
      </div>
      <div className="tline-track">{children}</div>
    </div>
  )
}

export type TimelineTone = 'accent' | 'review' | 'pending' | 'error' | 'muted'

export interface TimelineBarProps extends Omit<HTMLAttributes<HTMLElement>, 'onClick'> {
  startPercent?: number
  widthPercent?: number
  label?: ReactNode
  progress?: number | null
  tone?: TimelineTone
  onClick?: MouseEventHandler<HTMLElement>
  ref?: Ref<HTMLElement>
}

export function TimelineBar({ startPercent = 0, widthPercent = 10, label, progress, tone = 'muted', onClick, ...props }: TimelineBarProps) {
  const left = clamp(startPercent)
  const width = Math.min(clamp(widthPercent), 100 - left)
  const p = progress == null ? null : clamp(progress)
  const Tag = (onClick ? 'button' : 'div') as ElementType
  return (
    <Tag type={onClick ? 'button' : undefined} className={`tline-bar is-${tone}`} style={{ left: left + '%', width: width + '%' }}
      onClick={onClick} {...props}>
      {p != null && <span className="tline-bar-fill" style={{ width: p + '%' }} />}
      <span className="tline-bar-label">{label}</span>
      {p != null && <span className="tline-bar-pct">{Math.round(p)}%<span className="sr-only"> done</span></span>}
    </Tag>
  )
}

export interface MilestoneMarkerProps extends Omit<HTMLAttributes<HTMLElement>, 'onClick'> {
  percent?: number
  label?: string
  completed?: boolean
  onClick?: MouseEventHandler<HTMLElement>
  ref?: Ref<HTMLElement>
}

export function MilestoneMarker({ percent = 0, label, completed = false, onClick, ...props }: MilestoneMarkerProps) {
  const Tag = (onClick ? 'button' : 'span') as ElementType
  return (
    <Tag type={onClick ? 'button' : undefined} className={'tline-ms' + (completed ? ' is-done' : '')} style={{ left: clamp(percent) + '%' }}
      onClick={onClick} role={onClick ? undefined : 'img'} aria-label={`Milestone ${label}${completed ? ', completed' : ''}`} title={label} {...props}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path d="M6 .9 11.1 6 6 11.1.9 6Z" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
      {label && <span className="tline-ms-label">{label}</span>}
    </Tag>
  )
}
