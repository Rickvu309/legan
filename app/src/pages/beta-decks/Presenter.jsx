import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton, Text, useLayer } from '../../design-system'
import { SlideView, sectionNumber } from './SlideView.jsx'

// Present mode: the deck full screen on black. → ↓ Space and Page Down advance, ← ↑ and Page Up go back,
// N shows speaker notes and Esc ends the show (the browser's own Esc leaves full screen and ends it too).
export function Presenter({ slides, start = 0, showNotes = false, onClose }) {
  const root = useRef(null)
  const [at, setAt] = useState(start)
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

  const go = to => setAt(Math.min(slides.length - 1, Math.max(0, to)))
  const keyDown = e => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(at + 1) }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(at - 1) }
    else if (e.key === 'Home') { e.preventDefault(); go(0) }
    else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1) }
    else if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey) setNotes(v => !v)
  }
  const slide = slides[at]

  return createPortal(
    <div ref={root} className={'bd-present' + (notes ? ' with-notes' : '')} role="dialog" aria-modal="true" aria-label="Presenting"
      tabIndex={-1} onKeyDown={keyDown}>
      <div className="bd-present-stage" onClick={e => { if (!e.target.closest('button')) go(at + 1) }}>
        <div className="bd-present-slide">
          <SlideView slide={slide} number={at + 1} section={sectionNumber(slides, at)} />
        </div>
      </div>
      {notes && (
        <aside className="bd-present-notes" aria-label="Speaker notes">
          <Text as="p" size="xs" className="bd-present-notes-h">Speaker notes</Text>
          <p>{slide.notes || 'No notes for this slide.'}</p>
        </aside>
      )}
      <div className="bd-present-bar">
        <IconButton icon="arrowLeft" label="Previous slide" keys="←" className="on-fill" disabled={at === 0} onClick={() => go(at - 1)} />
        <span className="bd-present-count" aria-live="polite">{at + 1} / {slides.length}</span>
        <IconButton icon="arrowRight" label="Next slide" keys="→" className="on-fill" disabled={at === slides.length - 1} onClick={() => go(at + 1)} />
        <span className="bd-present-sep" />
        <Button kind="ghost" size="sm" className="bd-present-btn" aria-pressed={notes} onClick={() => setNotes(v => !v)}>Notes</Button>
        <Button kind="ghost" size="sm" className="bd-present-btn" kbd="Esc" onClick={onClose}>End show</Button>
      </div>
    </div>,
    document.body,
  )
}
