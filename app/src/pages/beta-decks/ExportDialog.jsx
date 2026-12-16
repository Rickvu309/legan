import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Dialog, Icon, SegmentedControl, Text, Toggle, toast } from '../../design-system'
import { SlideView, sectionNumber } from './SlideView.jsx'

const FORMATS = [
  { id: 'pdf', label: 'PDF', icon: 'dkNotes', text: 'Opens the print dialog. Choose Save as PDF.' },
  { id: 'pptx', label: 'PowerPoint (.pptx)', icon: 'dkDeck', text: 'Uses the existing PPTX engine, which is not connected in this beta preview yet.', disabled: true },
]

export function ExportDialog({ deck, current, onClose }) {
  const [format, setFormat] = useState('pdf')
  const [range, setRange] = useState('all')
  const [notes, setNotes] = useState(false)
  const [printing, setPrinting] = useState(null)
  const slides = range === 'all' ? deck.slides : [deck.slides[current]]

  return (
    <>
      <Dialog title="Export deck" onClose={onClose} width={480} footer={<>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={format !== 'pdf'} onClick={() => setPrinting({ slides, notes })}>Export PDF</Button>
      </>}>
        <div className="dialog-body dk-export">
          <div className="dk-export-formats" role="radiogroup" aria-label="Format">
            {FORMATS.map(f => (
              <button key={f.id} type="button" role="radio" aria-checked={format === f.id} aria-disabled={f.disabled || undefined}
                className="dk-export-format" onClick={() => { if (!f.disabled) setFormat(f.id) }}>
                <Icon name={f.icon} size={16} />
                <span className="dk-export-format-text">
                  <Text tone="heading" weight="medium">{f.label}</Text>
                  <Text tone="muted" size="xs" as="span">{f.text}</Text>
                </span>
                {f.disabled && <span className="dk-export-badge">Not connected</span>}
              </button>
            ))}
          </div>
          {deck.slides.length > 1 && <div className="dk-export-row">
            <Text tone="heading">Slides</Text>
            <SegmentedControl label="Slides" value={range} onChange={setRange}
              options={[{ id: 'all', label: `All ${deck.slides.length}` }, { id: 'current', label: `Slide ${current + 1}` }]} />
          </div>}
          <div className="dk-export-row">
            <Text tone="heading">Include speaker notes</Text>
            <Toggle checked={notes} onChange={setNotes} label="Include speaker notes" />
          </div>
        </div>
      </Dialog>
      {printing && <PrintCopy {...printing} title={deck.title} onDone={() => { setPrinting(null); onClose() }} />}
    </>
  )
}

// A print-only copy of the slides, one per landscape page. The browser's print dialog saves it as PDF.
function PrintCopy({ slides, notes, title, onDone }) {
  useEffect(() => {
    const before = document.title
    document.title = title
    const id = requestAnimationFrame(() => {
      try { window.print() } catch { toast('Could not open the print dialog. Try again.', { tone: 'error' }) }
      document.title = before
      onDone()
    })
    return () => { cancelAnimationFrame(id); document.title = before }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div className="dk-print" aria-hidden="true">
      {slides.map((s, i) => (
        <section key={s.id} className="dk-print-page">
          <SlideView slide={s} number={i + 1} section={sectionNumber(slides, i)} label="" />
          {notes && s.notes && <p className="dk-print-notes">{s.notes}</p>}
        </section>
      ))}
    </div>,
    document.body,
  )
}
