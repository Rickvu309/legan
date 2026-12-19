import { Icon, ResourceLink } from '../../design-system'
import { splitQuote, titledBy } from './quote.js'
import './quoted-text.css'

export function QuotedText({ text }) {
  const asked = splitQuote(text)
  if (!asked) return text
  const { quote, message } = asked
  const whole = titledBy(quote)
  return (
    <>
      <figure className="as-quoted" aria-label={`Quote from ${quote.label}`}>
        <figcaption className={'as-quoted-label' + (whole ? ' is-whole' : '')}><span aria-hidden="true">❝ </span>{whole ? quote.text : quote.label}</figcaption>
        {quote.text && !whole && <blockquote className="as-quoted-text">{quote.text}</blockquote>}
      </figure>
      {message}
    </>
  )
}

export function QuoteChip({ quote, onRemove }) {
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

export function removeQuoteOnBackspace(e, { quote, value, onRemove }) {
  if (!quote || e.key !== 'Backspace' || e.target.tagName !== 'TEXTAREA' || value) return
  if (e.target.selectionStart !== 0 || e.target.selectionEnd !== 0) return
  e.preventDefault()
  onRemove()
}
