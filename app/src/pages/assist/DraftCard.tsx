import { useStore } from '../../lib/store.ts'
import { readableDocuments } from './access.ts'
import { Markdown } from './Markdown.tsx'
import { CardHead } from './ResultCard.tsx'
import { KIND } from './resultCard.ts'
import { draftSize, draftTitle, slideTitles } from './resultDraft.ts'
import type { ResultDraft } from './resultDraft.ts'
import { useReveal } from './useReveal.ts'
import { writingTail } from './writingTail.ts'

function Growing({ draft }: { draft: ResultDraft }) {
  const shown = useReveal(draft.text)
  return draft.kind === 'deck'
    ? <ol className="ses-doc-outline">{slideTitles(shown).map((title, i) => <li key={i}>{title}</li>)}</ol>
    : <Markdown text={writingTail(shown)} />
}

export function DraftCard({ draft, documents = [], writing = false, saving = null }: { draft: ResultDraft | null; documents?: readonly string[]; writing?: boolean; saving?: string | null }) {
  const known = useStore(s => draft && readableDocuments(s.documents.filter(d => documents.includes(d.id)), s.session.me).find(d => (d.kind === 'deck' ? 'deck' : 'document') === draft.kind)?.title)
  const line = draft ? [KIND[draft.kind].label, saving ?? (writing ? draftSize(draft) : 'Draft')].filter((x): x is string => Boolean(x)) : []
  return (
    <div className={'ses-doc is-card' + (saving ? ' is-saving' : ' is-writing')}>
      <CardHead icon={KIND[draft?.kind ?? 'document'].icon} title={draft ? known || draftTitle(draft) : saving ?? ''} line={line} />
      <div className="ses-doc-page is-growing" aria-hidden="true" inert>{draft && <div className="ses-doc-sheet"><div className="ses-doc-text"><Growing key={draft.step} draft={draft} /></div></div>}</div>
    </div>
  )
}
