// Skeleton: gray placeholders that hold the shape of content while it loads, so nothing jumps when it arrives.
import './Skeleton.css'

const px = v => typeof v === 'number' ? v + 'px' : v

// shape: 'line' (text, 8px tall, rounded), 'circle' (avatar or status icon) or 'rect' (any block, card radius).
export function Skeleton({ shape = 'line', width, height, radius, className = '', style, ...rest }) {
  const size = shape === 'circle' ? (width ?? height ?? 14) : undefined
  return (
    <span className={`skel skel-${shape} ${className}`} aria-hidden="true"
      style={{ width: px(size ?? width), height: px(size ?? height), borderRadius: px(radius), ...style }} {...rest} />
  )
}

// A list row placeholder on the 44px .row rhythm: id, status, title, chip, avatar, date.
export function SkeletonRow({ titleWidth = '48%', className = '', ...rest }) {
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

// A board card placeholder matching .board-card: id line, status and title, chips, created date.
export function SkeletonCard({ titleWidth = '72%', className = '', ...rest }) {
  return (
    <div className={`skel-card ${className}`} aria-hidden="true" {...rest}>
      <div className="skel-card-line"><Skeleton width="38%" /><span className="skel-card-spacer" /><Skeleton shape="circle" width={16} /></div>
      <div className="skel-card-line"><Skeleton shape="circle" width={14} /><Skeleton width={titleWidth} /></div>
      <div className="skel-card-line"><Skeleton shape="rect" width={22} height={22} radius={9999} /><Skeleton shape="rect" width={84} height={22} radius={9999} /></div>
      <Skeleton width="30%" />
    </div>
  )
}
