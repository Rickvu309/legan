import type { ReactNode } from 'react'
import { breakParts } from '../../../foundations/breakPoints.ts'

export function breakable(text: ReactNode, long?: number): ReactNode {
  if (typeof text !== 'string') return text
  const parts = breakParts(text, long)
  if (parts.every(part => typeof part === 'string')) return text
  return <span>{parts.map((part, i) => (typeof part === 'string' ? part : 'wbr' in part ? <wbr key={i} aria-hidden="true" /> : <span key={i} className="txt-glue">{part.glue}</span>))}</span>
}
