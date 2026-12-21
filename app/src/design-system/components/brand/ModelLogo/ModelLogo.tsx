import { useEffect, useId, useState, type HTMLAttributes } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import type * as ModelMarks from '../../../foundations/modelMarks.ts'

let marks: typeof ModelMarks | null = null
let loading: Promise<typeof ModelMarks> | null = null
const loadMarks = () => (loading ??= import('../../../foundations/modelMarks.ts').then(m => (marks = m)))

function useMarks() {
  const [, setLoaded] = useState(!!marks)
  useEffect(() => {
    if (!marks) loadMarks().then(() => setLoaded(true))
  }, [])
  return marks
}

export interface ModelLogoProps {
  model?: string
  agent?: string
  size?: number
  named?: boolean
}

export function ModelLogo({ model, agent, size = 14, named = false }: ModelLogoProps) {
  const uid = useId().replace(/[^\w-]/g, '')
  const loaded = useMarks()
  if (!loaded) return <span className="ico" aria-hidden="true" style={{ width: size, height: size }} />
  const maker = loaded.modelMaker(model, agent)
  const mark = maker === null ? undefined : loaded.MARKS[maker]
  if (!mark) return <Icon name="asModel" size={size} />
  const gradientId = (i: number) => `model-logo-${uid}-${i}`
  const a11y: HTMLAttributes<HTMLSpanElement> = named ? { role: 'img', 'aria-label': mark.name } : { 'aria-hidden': 'true' }
  return (
    <span className="ico" {...a11y} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 24 24">
        {mark.gradients && <defs>{mark.gradients.map((g, i) => (
          <linearGradient key={i} id={gradientId(i)} gradientUnits="userSpaceOnUse" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2}>
            {g.stops.map(([offset, color, opacity]) => <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />)}
          </linearGradient>
        ))}</defs>}
        {mark.paths.map((p, i) => (
          <path key={i} d={p.d} fillRule={p.rule} clipRule={p.rule} fill={typeof p.fill === 'number' ? `url(#${gradientId(p.fill)})` : p.fill} />
        ))}
      </svg>
    </span>
  )
}
