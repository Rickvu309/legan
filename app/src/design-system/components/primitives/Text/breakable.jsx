import { breakParts } from '../../../foundations/breakPoints.js'

export function breakable(text, long) {
  if (typeof text !== 'string') return text
  const parts = breakParts(text, long)
  if (parts.every(part => typeof part === 'string')) return text
  return <span>{parts.map((part, i) => (part.wbr ? <wbr key={i} aria-hidden="true" /> : part.glue ? <span key={i} className="txt-glue">{part.glue}</span> : part))}</span>
}
