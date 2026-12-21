import type { CSSProperties, HTMLAttributes } from 'react'
import './Skeleton.css'

export type SkeletonLength = number | string

const px = (v: SkeletonLength | undefined) => typeof v === 'number' ? v + 'px' : v

export interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  shape?: 'line' | 'circle' | 'rect'
  width?: SkeletonLength
  height?: SkeletonLength
  radius?: SkeletonLength
  className?: string
  style?: CSSProperties
}

export function Skeleton({ shape = 'line', width, height, radius, className = '', style, ...rest }: SkeletonProps) {
  const size = shape === 'circle' ? (width ?? height ?? 14) : undefined
  return (
    <span className={`skel skel-${shape} ${className}`} aria-hidden="true"
      style={{ width: px(size ?? width), height: px(size ?? height), borderRadius: px(radius), ...style }} {...rest} />
  )
}

export interface SkeletonRowProps extends HTMLAttributes<HTMLDivElement> {
  titleWidth?: SkeletonLength
  className?: string
}

export function SkeletonRow({ titleWidth = '48%', className = '', ...rest }: SkeletonRowProps) {
  return (
    <div className={`skel-row ${className}`} aria-hidden="true" {...rest}>
      <Skeleton width={44} />
      <Skeleton shape="circle" width={14} />
      <Skeleton className="skel-row-title" width={titleWidth} />
      <span className="skel-row-trail">
        <Skeleton shape="rect" width={64} height={20} radius={9999} />
        <Skeleton shape="circle" width={18} />
        <Skeleton width={36} />
      </span>
    </div>
  )
}

export interface SkeletonCardProps extends HTMLAttributes<HTMLDivElement> {
  titleWidth?: SkeletonLength
  className?: string
}

export function SkeletonCard({ titleWidth = '72%', className = '', ...rest }: SkeletonCardProps) {
  return (
    <div className={`skel-card ${className}`} aria-hidden="true" {...rest}>
      <div className="skel-card-line"><Skeleton width="38%" /><span className="skel-card-spacer" /><Skeleton shape="circle" width={16} /></div>
      <div className="skel-card-line"><Skeleton shape="circle" width={14} /><Skeleton width={titleWidth} /></div>
      <div className="skel-card-line"><Skeleton shape="rect" width={22} height={22} radius={9999} /><Skeleton shape="rect" width={84} height={22} radius={9999} /></div>
      <Skeleton width="30%" />
    </div>
  )
}
