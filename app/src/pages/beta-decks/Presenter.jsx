import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton, useLayer } from '../../design-system'
import { SlideView, sectionNumber } from './SlideView.jsx'

// Present mode: the deck full screen on black. → ↓ Space and Page Down advance, ← ↑ and Page Up go back,
// N shows speaker notes and Esc ends the show (the browser's own Esc leaves full screen and ends it too).
// Advancing past the last slide shows a black end screen, as PowerPoint does; one more advance ends the show.
export function Presenter({ slides, start = 0, showNotes = false, onClose }) {
  const root = useRef(null)
  const [at, setAt] = useState(Math.min(Math.max(0, start), slides.length))
  const [notes, setNotes] = useState(showNotes)
  const fullscreen = useRef(false)
  useLayer(root, { modal: true, onDismiss: onClose })

  useEffect(() => {
    const node = root.current
    node.requestFullscreen?.().then(() => { fullscreen.current = true }, () => {})
    const left = () => { if (fullscreen.current && !document.fullscreenElement) onClose() }
    document.addEventListener('fullscreenchange', left)
    return () => {
      document.removeEventListener('fullscreenchange', left)
      if (document.fullscreenElement === node) document.exitFullscreen?.().catch(() => {})
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const end = at >= slides.length
  // Previous and Next disable at the ends, and a disabled button drops focus to the page, so the show keeps it.
  const go = to => { root.current.focus(); setAt(Math.min(slides.length, Math.max(0, to))) }
  const next = () => { if (end) onClose(); else go(at + 1) }
  const keyDown = e => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); next() }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(at - 1) }
    else if (e.key === 'Home') { e.preventDefault(); go(0) }
    else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1) }
    else if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey) setNotes(v => !v)
  }
  const slide = slides[at]
  const position = slides.length ? Math.min(at + 1, slides.length) : 0

  return createPortal(
    <div ref={root} className={'dk-present' + (notes && !end ? ' with-notes' : '')} role="dialog" aria-modal="true" aria-label="Presenting"
      tabIndex={-1} onKeyDown={keyDown}>
      <div className="dk-present-stage" onClick={e => { if (!e.target.closest('button')) next() }}>
        {end ? (
          <div className="dk-present-end" role="status">
            <p className="dk-present-end-title">{slides.length ? 'End of show' : 'This deck has no slides yet'}</p>
            <p>Click or press Esc to exit.</p>
          </div>
        ) : (
          <div className="dk-present-slide">
            <SlideView slide={slide} number={at + 1} section={sectionNumber(slides, at)} />
          </div>
        )}
      </div>
      {notes && !end && (
        <aside className="dk-present-notes" aria-label="Speaker notes">
          <p className="dk-present-notes-h">Speaker notes</p>
          {slide.notes ? <p>{slide.notes}</p> : <p className="dk-present-notes-empty">No notes for this slide.</p>}
        </aside>
      )}
      <div className="dk-present-bar">
        <IconButton icon="arrowLeft" label="Previous slide" keys="←" className="on-fill" disabled={at === 0} onClick={() => go(at - 1)} />
        <span className="dk-present-count" aria-live="polite">{position} / {slides.length}</span>
        <IconButton icon="arrowRight" label="Next slide" keys="→" className="on-fill" disabled={end} onClick={() => go(at + 1)} />
        <span className="dk-present-sep" />
        <Button kind="ghost" size="sm" className="dk-present-btn" aria-pressed={notes} onClick={() => setNotes(v => !v)}>Notes</Button>
        <Button kind="ghost" size="sm" className="dk-present-btn" kbd="Esc" onClick={onClose}>End show</Button>
      </div>
    </div>,
    document.body,
  )
}
