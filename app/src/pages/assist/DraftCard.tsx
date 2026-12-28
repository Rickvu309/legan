import { useStore } from '../../lib/store.ts'
import { readableDocuments } from './access.ts'
import { Markdown } from './kit/Markdown.tsx'
import { CardHead } from './ResultCard.tsx'
import { kindOf } from './resultCard.ts'
import { builtSize, draftSize, draftTitle, finishedSlides, slideTitles } from './resultDraft.ts'
import type { ResultDraft } from './resultDraft.ts'
import { useReveal } from './useReveal.ts'
import { SlideRow } from '../workspace/documents/index.ts'
import { useRunDeck } from './work/buildingDeck.ts'
import { writingTail } from './writingTail.ts'

function Growing({ draft }: { draft: ResultDraft }) {
  const shown = useReveal(draft.text)
  return draft.kind === 'deck'
    ? <ol className="ses-doc-outline">{slideTitles(shown).map((title, i) => <li key={i}>{title}</li>)}</ol>
    : <Markdown text={writingTail(shown)} />
}

type Props = { draft: ResultDraft | null; documents?: readonly string[]; writing?: boolean; saving?: string | null }

const TextDraft = ({ draft }: { draft: ResultDraft }) => <div className="ses-doc-sheet"><div className="ses-doc-text"><Growing key={draft.step} draft={draft} /></div></div>

export function DraftCard({ draft, documents = [], writing = false, saving = null }: Props) {
  const known = useStore(s => draft && readableDocuments(s.documents.filter(d => documents.includes(d.id)), s.session.me).find(d => (d.kind === 'deck' ? 'deck' : 'document') === draft.kind)?.title)
  const built = draft?.steps !== undefined
  const deck = useRunDeck(built ? draft.run : null, draft?.steps ?? 0)
  const slides = deck ? finishedSlides(deck.slides) : []
  const size = !draft ? null : built ? builtSize(deck, known != null) : writing ? draftSize(draft) : 'Draft'
  const line = draft ? [kindOf(draft.kind).label, saving ?? size].filter((x): x is string => Boolean(x)) : []
  return (
    <div className={'ses-doc is-card' + (saving ? ' is-saving' : ' is-writing')}>
      <CardHead icon={kindOf(draft?.kind ?? 'document').icon} title={draft ? known || deck?.slides[0]?.title || draftTitle(draft) : saving ?? ''} line={line} />
      <div className={'ses-doc-page ' + (built ? 'is-slides' : 'is-growing')} aria-hidden="true" inert>{built ? <SlideRow slides={slides} latest={!saving} /> : draft && <TextDraft draft={draft} />}</div>
    </div>
  )
}
