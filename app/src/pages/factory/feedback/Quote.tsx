import type { Feedback } from '../../../../../shared/index.ts'
import { Avatar } from '../../../design-system/index.ts'
import { dayText } from '../kit/kinds.ts'
import { quoteOf } from './words.ts'

export const whoOf = (from: string) => ({ name: from || 'No name', initials: (from || '?').slice(0, 2).toUpperCase() })

export const Quote = ({ item }: { item: Feedback }) => (
  <span className="fb-quote">
    <span className="fb-quote-who"><Avatar person={whoOf(item.from)} size={18} /><span className="fb-quote-name">{item.from || 'No name'}</span><span className="type-id">{item.key}</span><span>{dayText(item.receivedAt)}</span></span>
    <span className="fb-quote-text" dir="auto">{quoteOf(item)}</span>
  </span>
)
