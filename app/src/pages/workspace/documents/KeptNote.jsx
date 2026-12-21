import { Banner } from '../../../design-system'
import { update, useStore } from '../../../lib/store.ts'
import { isDeck } from './deckModel.js'

const without = (map, id) => Object.fromEntries(Object.entries(map ?? {}).filter(([key]) => key !== id))

export function KeptNote({ doc, onCompare, className = '' }) {
  const kept = useStore(s => s.keptEdits?.[doc.id])
  if (!kept) return null
  const forget = () => update(s => ({ keptEdits: without(s.keptEdits, doc.id) }))
  const compare = () => {
    update(s => ({ keptEdits: without(s.keptEdits, doc.id), historyAsk: { ...s.historyAsk, [doc.id]: kept } }))
    onCompare(kept)
  }
  return (
    <div className={'ws-kept ' + className}>
      <Banner tone="pending" actionLabel="Compare" dismissLabel="Dismiss note" onDismiss={forget} onAction={compare}>
        Your last edits weren’t applied because this {isDeck(doc) ? 'deck' : 'document'} changed elsewhere. They’re kept as <b>version {kept}</b>.
      </Banner>
    </div>
  )
}
