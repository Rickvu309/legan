import type { KeyboardEvent, MouseEventHandler } from 'react'
import { Icon, ResourceLink } from '../../../design-system/index.ts'
import { splitQuote } from './quote.ts'
import { titledBy } from './titledBy.ts'
import { RecordText } from './RecordText.tsx'
import './quoted-text.css'

type Quote = { label: string; text: string }

export function QuotedText({ text }: { text: string }) {
  const asked = splitQuote(text)
  if (!asked) return <RecordText text={text} />
  const { quote, message } = asked
  const whole = titledBy(quote)
  return (
    <>
      <figure className="as-quoted" aria-label={`Quote from ${quote.label}`}>
        <figcaption className={'as-quoted-label' + (whole ? ' is-whole' : '')}><span aria-hidden="true">❝ </span>{whole ? quote.text : quote.label}</figcaption>
        {quote.text && !whole && <blockquote className="as-quoted-text">{quote.text}</blockquote>}
      </figure>
      <RecordText text={message} />
    </>
  )
}

export function QuoteChip({ quote, onRemove }: { quote: Quote | null | undefined; onRemove: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <>
      <span className="sr-only" role="status">{quote ? `Asking about ${quote.label}` : ''}</span>
      {quote && (
        <div key={quote.label + quote.text} className="as-sources fade-in" role="group" aria-label="Asking about">
          <ResourceLink title={quote.label} icon={<Icon name="quote" />} onRemove={onRemove} />
        </div>
      )}
    </>
  )
}

export function removeQuoteOnBackspace(e: KeyboardEvent, { quote, value, onRemove }: { quote: Quote | null | undefined; value: string; onRemove: () => void }) {
  const target = e.target as HTMLTextAreaElement
  if (!quote || e.key !== 'Backspace' || target.tagName !== 'TEXTAREA' || value) return
  if (target.selectionStart !== 0 || target.selectionEnd !== 0) return
  e.preventDefault()
  onRemove()
}
