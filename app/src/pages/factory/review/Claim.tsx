import { useState } from 'react'
import { Button } from '../../../design-system/index.ts'
import { VisibleText } from './changes/parts.tsx'
import { plainText } from './words.ts'

const LONG = 280
const LINES = 5

export function Claim({ text, lead }: { text: string; lead?: string }) {
  const [open, setOpen] = useState(false)
  const plain = plainText(text)
  const long = plain.length > LONG || plain.split('\n').length > LINES
  return (
    <div className="fac-rv-claim">
      <p className={'fac-rv-pre' + (long && !open ? ' is-folded' : '')}>{lead}<VisibleText text={plain} /></p>
      {long && <Button kind="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</Button>}
    </div>
  )
}
