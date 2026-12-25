import { useState } from 'react'
import { Button } from '../../../design-system/index.ts'
import { VisibleText } from './changes/parts.tsx'
import './changes/changes.css'
import './review.css'

const LONG = 280
const LINES = 5

export function Folded({ text, lead }: { text: string; lead?: string | undefined }) {
  const [open, setOpen] = useState(false)
  const shown = text.replaceAll('\r\n', '\n')
  const long = shown.length > LONG || shown.split('\n').length > LINES
  return (
    <div className="fac-rv-claim">
      <p className={'fac-rv-pre' + (long && !open ? ' is-folded' : '')}>{lead}<VisibleText lines text={shown} /></p>
      {long && <Button kind="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</Button>}
    </div>
  )
}
