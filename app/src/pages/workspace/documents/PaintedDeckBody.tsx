import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Button, EmptyState, Icon, Skeleton } from '../../../design-system/index.ts'
import { DeckFrame, slideName } from './DeckDoc.tsx'
import { PaintedSlideView } from './PaintedSlideView.tsx'
import { slideServer, type Painting } from './paintedDeck.ts'
import './PaintedDeckBody.css'

const HELD = [0, 1, 2, 3]

type Failed = Extract<Painting, { status: 'error' }>

function LoadError({ painting }: { painting: Failed }) {
  const offline = (painting.error as { code?: string } | null)?.code === 'network'
  return (
    <div role="alert">
      <EmptyState variant="compact" title="Couldn’t load the slides" text={offline ? 'Check your connection, then try again.' : 'Your deck is safe. Try again in a moment.'}>
        <Button kind="secondary" size="sm" onClick={painting.retry}>Try again</Button>
      </EmptyState>
    </div>
  )
}

function Held({ head }: { head: ReactNode }) {
  return (
    <div className="dk-doc pd-held" aria-busy="true">
      <div className="dk-strip pd-held-strip" aria-hidden="true">
        <div className="dk-strip-list">
          {HELD.map(i => <div key={i} className="dk-thumb"><span className="dk-thumb-no" /><Skeleton shape="rect" className="dk-thumb-slide pd-held-slide" /></div>)}
        </div>
      </div>
      <div className="dk-stage">
        {head}
        <div className="dk-slidebar"><span className="dk-slidebar-n" role="status">Loading slides</span></div>
        <div className="pd-held-row" aria-hidden="true" />
        <div className="dk-canvas-wrap"><div className="dk-canvas"><Skeleton shape="rect" className="pd-held-slide" /></div></div>
        <div className="dk-notes"><NotesLabel /><Skeleton width="40%" /></div>
      </div>
    </div>
  )
}

const NotesLabel = () => <span className="dk-notes-label"><Icon name="dkNotes" />Speaker notes</span>

export function PaintedReading({ painting }: { painting: Exclude<Painting, { status: 'ready' }> }) {
  if (painting.status === 'error') return <div className="dr"><LoadError painting={painting} /></div>
  return (
    <div className="dr" aria-busy="true">
      <span className="sr-only" role="status">Loading slides</span>
      {HELD.map(i => (
        <div key={i} className="dr-slide" aria-hidden="true">
          <div className="dr-meta"><Skeleton width={44} /></div>
          <Skeleton shape="rect" className="dr-painted pd-held-slide" />
        </div>
      ))}
    </div>
  )
}

type EditorCode = typeof import('./SlideEditor.tsx')
let editorCode: EditorCode | null = null

function useEditorCode(wanted: boolean) {
  const [code, setCode] = useState(editorCode)
  useEffect(() => {
    if (wanted && !code) import('./SlideEditor.tsx').then(m => { editorCode = m; setCode(m) }, () => {})
  }, [wanted, code])
  return wanted ? code?.SlideEditor : undefined
}

type Props = {
  painting: Painting
  editing?: string | undefined
  selected: string | null
  onSelect: (id: string) => void
  onAsk?: ((slideId: string) => void) | undefined
  head: ReactNode
  railRef?: Ref<HTMLElement> | undefined
  growing?: boolean
}

export function PaintedDeckBody({ painting, editing, selected, onSelect, onAsk, head, railRef, growing }: Props) {
  const SlideEditor = useEditorCode(!!editing && painting.status === 'ready' && painting.deck.slides.some(s => s.texts || s.charts))
  const [below, setBelow] = useState<HTMLDivElement | null>(null)
  if (painting.status === 'loading') return <Held head={head} />
  const slides = painting.deck?.slides ?? []
  const index = Math.max(0, slides.findIndex(s => s.id === selected))
  const slide = slides[index]
  if (painting.status === 'error' || !slide) {
    return (
      <div className="dk-doc pd-held">
        <div className="dk-strip pd-held-strip" />
        <div className="dk-stage">
          {head}
          <div className="dk-blank">{painting.status === 'error' ? <LoadError painting={painting} /> : <p>This deck has no slides.</p>}</div>
        </div>
      </div>
    )
  }
  return (
    <DeckFrame slides={slides} index={index} selected={selected} onSelect={onSelect} onAsk={onAsk} asking="secondary" head={head} railRef={railRef} growing={growing}>
      <div className="dk-canvas-wrap">
        <div className="dk-canvas">
          <PaintedSlideView slide={slide} label={slideName(slide, index)} />
          {SlideEditor && editing && <SlideEditor id={editing} server={slideServer} slides={slides} slide={slide} below={below} onDeck={painting.show} onSelect={onSelect} />}
        </div>
      </div>
      <div ref={setBelow} className="pd-below" />
      <div key={slide.id} className="dk-notes" tabIndex={0} role="note" aria-label={`Slide ${index + 1} speaker notes`}>
        <NotesLabel />
        <p className="pd-notes">{slide.notes.trim() || 'No notes for this slide.'}</p>
      </div>
    </DeckFrame>
  )
}
