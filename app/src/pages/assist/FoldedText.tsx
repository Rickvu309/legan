import { useId, useState } from 'react'
import { Button } from '../../design-system/index.ts'
import { visibleParts } from '../../lib/hiddenCharacters/hiddenCharacters.ts'
import './askFirst.css'

const partsShown = (parts: ReturnType<typeof visibleParts>) => parts.map((part, i) => (part.hidden ? <span key={i} className="ses-wish-hidden">{part.text}</span> : part.text))

export const VisibleText = ({ text }: { text: string }) => partsShown(visibleParts(text, { lines: true }))
export const HiddenShown = ({ text }: { text: string }) => partsShown(visibleParts(text))

export function FoldedText({ text, start }: { text: string; start: string | null }) {
  const [isWhole, setWhole] = useState(false)
  const id = useId()
  return (
    <>
      <p className="ses-wish-text" id={id} dir="auto"><VisibleText text={isWhole ? text : start ?? text} /></p>
      {start !== null && <div className="ses-wish-more"><Button size="sm" variant="ghost" aria-expanded={isWhole} aria-controls={id} onClick={() => setWhole(!isWhole)}>{isWhole ? 'Show less' : `Show all ${text.length.toLocaleString('en-US')} characters`}</Button></div>}
    </>
  )
}
