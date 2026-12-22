import { useEffect, useRef, useState } from 'react'
import type { Doc, PaintedSlide } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { PaintedSlideView } from './PaintedSlideView.tsx'
import { usePaintedDeck } from './paintedDeck.ts'
import './SlideRow.css'

const SHOWN = 4
const counted = (n: number) => `${n} slide${n === 1 ? '' : 's'}`

function useSeen() {
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (seen || !box.current) return undefined
    const watch = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setSeen(true) }, { rootMargin: '200px' })
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [seen])
  return [box, seen] as const
}

const nameOf = (slides: readonly PaintedSlide[], of: number) => `${slides.length < of ? `First ${slides.length} of ${of} slides` : counted(of)}: ${slides.map(slide => slide.title || 'Untitled').join(', ')}`

function Slides({ slides, latest = false }: { slides: readonly PaintedSlide[]; latest?: boolean }) {
  const shown = latest ? slides.slice(-SHOWN) : slides.slice(0, SHOWN)
  return (
    <div className="sr-row" role={latest ? undefined : 'img'} aria-label={latest ? undefined : nameOf(shown, slides.length)}>
      {shown.map(slide => <div key={slide.id} className="sr-slide" aria-hidden="true" inert><PaintedSlideView slide={slide} /></div>)}
    </div>
  )
}

const Waiting = ({ count }: { count: number }) => (
  <div className="sr-row" aria-hidden="true">{Array.from({ length: count }, (_, i) => <span key={i} className="skel sr-slide" />)}</div>
)

function SavedSlides({ doc }: { doc: Pick<Doc, 'id' | 'design'> }) {
  const [box, seen] = useSeen()
  const painting = usePaintedDeck(seen ? doc : undefined)
  return (
    <div ref={box} className="sr">
      {painting?.status === 'ready' ? <>
        <Slides slides={painting.deck.slides} />
        <span className="sr-count">{counted(painting.deck.slides.length)}</span>
      </> : painting?.status === 'error'
        ? <p className="sr-error" role="status">Couldn’t show the slides. <Button size="sm" kind="ghost" onClick={painting.retry}>Try again</Button></p>
        : <Waiting count={SHOWN} />}
    </div>
  )
}

type Props = { doc: Pick<Doc, 'id' | 'design'>; slides?: undefined } | { doc?: undefined; slides: readonly PaintedSlide[]; latest?: boolean }

export function SlideRow(props: Props) {
  if (props.doc) return <SavedSlides doc={props.doc} />
  return <div className="sr">{props.slides.length > 0 ? <Slides slides={props.slides} latest={props.latest ?? false} /> : <Waiting count={1} />}</div>
}
