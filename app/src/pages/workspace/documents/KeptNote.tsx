import { Banner } from '../../../design-system/index.ts'
import { update, useStore } from '../../../lib/store.ts'
import type { Doc } from '../../../../../shared/index.ts'
import { isDeck } from './deckModel.ts'

const without = (map: Record<string, number> | undefined, id: string) => Object.fromEntries(Object.entries(map ?? {}).filter(([key]) => key !== id))

type Props = {
  doc: Doc
  onCompare: (kept: number) => void
  className?: string
}

export function KeptNote({ doc, onCompare, className = '' }: Props) {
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
