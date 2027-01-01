import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { PaintedDeck, PaintedSlide, SlideEdit } from '../../../../../shared/index.ts'
import { Button, Icon, Textarea, toast } from '../../../design-system/index.ts'
import { askBeforeClosing } from '../../../lib/closing/askBeforeClosing.ts'
import { cutText } from '../../../lib/cutText.ts'
import { localeOf } from './deckSlides.ts'
import { EditNotice } from './EditNotice.tsx'
import { holdEdits, unsavedSlides } from './openEdits.ts'
import type { slideServer } from './paintedDeck.ts'
import { PaintedChartData, type ChartEntry } from './PaintedChartData.tsx'
import { createSlideEdits, editOf, moved, NOT_A_NUMBER, saidOr, type OpenEdit, type SlideEdits } from './slideEdits.ts'
import { boxOf, linesOf, pageIn, percent, textPlace, type Box, type TextPlace } from './slidePlace.ts'
import './SlideEditor.css'

type Point = { node: string; x: number; y: number }

type Places = { texts: Map<string, TextPlace>; charts: Map<string, Box> }

const SLOW_SAVE = 600

const NOWHERE: Places = { texts: new Map(), charts: new Map() }

const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

const shortened = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line ? cutText(line, 80) : 'empty'
}

function usePlaces(root: RefObject<HTMLElement | null>, slide: PaintedSlide) {
  const [places, setPlaces] = useState(NOWHERE)
  useLayoutEffect(() => {
    const canvas = root.current!.closest('.dk-canvas')
    const measure = () => {
      const page = pageIn(canvas)
      if (!page?.getBoundingClientRect().width) return false
      const texts = new Map<string, TextPlace>()
      const charts = new Map<string, Box>()
      for (const { node } of slide.texts ?? []) {
        const place = textPlace(page, node)
        if (place) texts.set(node, place)
      }
      for (const { node } of slide.charts ?? []) {
        const place = boxOf(page, node)
        if (place) charts.set(node, place)
      }
      setPlaces({ texts, charts })
      return true
    }
    if (measure()) return undefined
    const observer = new ResizeObserver(() => { if (measure()) observer.disconnect() })
    observer.observe(canvas!)
    return () => observer.disconnect()
  }, [root, slide.html, slide.texts, slide.charts])
  return places
}

const isLow = (box: Box) => box.y + box.height > 860

const TooLong = ({ node }: { node: string }) => <span id={'se-over-' + node} className="se-over"><Icon name="info" />Too long for its box</span>

function Saving() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_SAVE)
    return () => clearTimeout(timer)
  }, [])
  return <span role="status" className={slow ? 'se-saving' : undefined}>{slow && 'Saving'}</span>
}

type TextBoxProps = {
  entry: OpenEdit
  edits: SlideEdits
  place: TextPlace
  title: boolean
  gone: boolean
  over: boolean
  html: string
  point: Point | null
  onFocusLeft: (node: string | null) => void
}

function TextBox({ entry, edits, place, title, gone, over, html, point, onFocusLeft }: TextBoxProps) {
  const { node } = entry.edit
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const beside = useRef<HTMLDivElement>(null)
  const mixing = useRef(false)
  const leftMixing = useRef(false)
  const saving = entry.status === 'saving'
  const tried = entry.status === 'failed' && entry.edit.kind === 'text' ? entry.edit.text : null
  const [first] = useState(() => {
    const draft = edits.draft(node)
    return draft?.kind === 'text' ? draft.text : ''
  })

  useLayoutEffect(() => {
    const lines = linesOf(pageIn(box.current!.closest('.dk-canvas'))!, node)
    for (const line of lines) line.style.visibility = 'hidden'
    return () => { for (const line of lines) line.style.visibility = '' }
  }, [node, html])

  useLayoutEffect(() => {
    const [area, whole] = [field.current!, box.current!]
    onFocusLeft(null)
    area.focus({ preventScroll: true })
    const at = point && document.caretPositionFromPoint?.(point.x, point.y)
    const offset = at?.offsetNode === area ? at.offset : area.value.length
    area.setSelectionRange(offset, offset)
    return () => { if (whole.contains(document.activeElement)) onFocusLeft(node) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const below = field.current!.getBoundingClientRect().bottom - box.current!.getBoundingClientRect().bottom
    beside.current!.style.marginTop = isLow(place) ? '' : Math.max(0, below) + 'px'
  }, [entry.status, place])

  const save = () => { void edits.save(node) }
  const write = () => {
    const area = field.current!
    if (title && !mixing.current && /\n/.test(area.value)) {
      const { selectionStart, selectionEnd } = area
      area.value = area.value.replace(/\r?\n/g, ' ')
      area.setSelectionRange(selectionStart, selectionEnd)
    }
    if (entry.edit.kind === 'text') edits.write(node, { ...entry.edit, text: area.value })
  }
  const leave = (e: FocusEvent) => {
    if (box.current!.contains(e.relatedTarget) || document.activeElement === field.current) return
    if (mixing.current) leftMixing.current = true
    else if (entry.status === 'open' || (tried !== null && tried !== field.current!.value)) save()
  }
  const mixed = () => {
    mixing.current = false
    write()
    if (!leftMixing.current) return
    leftMixing.current = false
    save()
  }
  const keyDown = (e: KeyboardEvent) => {
    if (composing(e) || mixing.current) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!saving) edits.close(node)
    } else if (e.key === 'Enter' && e.target === field.current && (title || e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      save()
    }
  }
  const style: CSSProperties = { ...place.look, width: place.text.width, marginInlineStart: place.text.x - place.x }
  return (
    <div ref={box} className="se-box" data-status={entry.status} style={percent(place)} onBlur={leave} onKeyDown={keyDown}>
      <div className={'se-page is-' + place.align} style={{ width: place.width, minHeight: place.height, paddingTop: place.align === 'start' ? Math.max(0, place.text.y - place.y) : 0 }}>
        <Textarea ref={field} bare autoSize rows={1} className="se-field" style={style} defaultValue={first} readOnly={saving} aria-busy={saving || undefined} spellCheck={false} aria-describedby={over && !gone ? 'se-over-' + node : undefined}
          aria-label={title ? 'Slide title' : 'Slide text'} onChange={write} onCompositionStart={() => { mixing.current = true }} onCompositionEnd={mixed} />
      </div>
      {over && !gone && <TooLong node={node} />}
      <div ref={beside} className={'se-beside' + (isLow(place) ? ' is-above' : '')}>
        {saving && <Saving />}
        <EditNotice entry={entry} gone={gone} noun="text" onSave={save} onClose={() => edits.close(node)} />
      </div>
    </div>
  )
}

type Server = typeof slideServer

type Props = {
  id: string
  server: Server
  slides: readonly PaintedSlide[]
  slide: PaintedSlide
  below: HTMLElement | null
  onDeck: (deck: PaintedDeck) => void
  onSelect: (slideId: string) => void
}

export function SlideEditor({ id, server, slides, slide, below, onDeck, onSelect }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef({ onDeck, onSelect, slides, slide })
  useLayoutEffect(() => { latest.current = { onDeck, onSelect, slides, slide } })
  const [edits] = useState(() => createEdits(id, server, latest))
  const entries = useSyncExternalStore(edits.subscribe, edits.entries)
  const editing = entries.length > 0
  const places = usePlaces(root, slide)
  const [point, setPoint] = useState<Point | null>(null)
  const focusLeft = useRef<string | null>(null)
  const kept = useRef(new Map<string, TextPlace>())

  useEffect(() => {
    edits.enter()
    const release = holdEdits({ id: () => id, flush: () => edits.flush(), settled: edits.settled, left: () => unsavedSlides(edits, latest.current.slides) })
    const hidden = () => { if (document.visibilityState === 'hidden') edits.flush(true) }
    const leave = () => edits.flush(true)
    document.addEventListener('visibilitychange', hidden)
    addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      removeEventListener('pagehide', leave)
      edits.leave()
      void edits.settled().then(release)
    }
  }, [edits, id])
  useEffect(() => (editing ? askBeforeClosing(edits.unsaved) : undefined), [edits, editing])
  useEffect(() => () => edits.flush(), [edits, slide.id])
  useLayoutEffect(() => {
    if (!focusLeft.current) return
    root.current!.querySelector<HTMLElement>(`[data-edit="${CSS.escape(focusLeft.current)}"]`)?.focus({ preventScroll: true })
    focusLeft.current = null
  }, [entries])

  const here = entries.filter(e => e.slide === slide.id)
  const onFocusLeft = (node: string | null) => { focusLeft.current = node }
  const texts = slide.texts ?? []
  const lost = here.filter(e => e.edit.kind === 'text' && !texts.some(t => t.node === e.edit.node)).map(e => ({ node: e.edit.node, text: '', title: false, over: false, gone: true }))
  const items = [...texts.map(t => ({ ...t, gone: false })), ...lost]
  for (const { edit } of here) {
    const place = places.texts.get(edit.node)
    if (place) kept.current.set(edit.node, place)
  }
  const locale = localeOf(texts.map(t => t.text))
  return (
    <div ref={root} className="se" role="group" aria-label="Edit this slide">
      {(slide.charts ?? []).map((chart, i) => {
        const place = places.charts.get(chart.node)
        if (!place) return null
        const open = here.some(e => e.edit.node === chart.node)
        return (
          <Button key={chart.node} className="se-hit is-chart" data-edit={chart.node} data-open={open || undefined} aria-expanded={open} style={percent(place)}
            aria-label={slide.charts!.length > 1 ? `Edit chart data, chart ${i + 1}` : 'Edit chart data'}
            onClick={() => edits.open(slide.id, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: chart.series })}>
            <span className="se-chip" aria-hidden="true"><Icon name="dkLayoutChart" />Edit chart data</span>
          </Button>
        )
      })}
      {items.map(({ node, text, title = false, over = false, gone }) => {
        const entry = here.find(e => e.edit.node === node)
        const place = places.texts.get(node) ?? kept.current.get(node)
        if (!place) return null
        if (entry) return <TextBox key={node} entry={entry} edits={edits} place={place} title={title} gone={gone} over={over} html={slide.html} point={point?.node === node ? point : null} onFocusLeft={onFocusLeft} />
        return (
          <div key={node} className="se-text" style={percent(place)}>
            <Button className="se-hit" data-edit={node} aria-label={`Edit ${title ? 'title' : 'text'}: ${shortened(text)}`} aria-describedby={over ? 'se-over-' + node : undefined}
              onClick={e => {
                setPoint(e.detail ? { node, x: e.clientX, y: e.clientY } : null)
                edits.open(slide.id, { kind: 'text', node, was: text, text })
              }} />
            {over && <TooLong node={node} />}
          </div>
        )
      })}
      {below && entries.filter((e): e is ChartEntry => e.edit.kind === 'chart').map(entry => {
        const chart = slides.find(s => s.id === entry.slide)?.charts?.find(c => c.node === entry.edit.node)
        return createPortal(
          <PaintedChartData entry={entry} edits={edits} chart={chart} locale={locale} hidden={entry.slide !== slide.id} onFocusLeft={onFocusLeft} />,
          below, entry.edit.node,
        )
      })}
    </div>
  )
}

type Latest = RefObject<{ onDeck: (deck: PaintedDeck) => void; onSelect: (slideId: string) => void; slides: readonly PaintedSlide[]; slide: PaintedSlide }>

function createEdits(id: string, server: Server, latest: Latest): SlideEdits {
  const replaceKey = 'slide-edit-' + id
  const nameOf = (edit: SlideEdit) => (edit.kind === 'text' ? 'text' : 'chart')
  const undo = async (edit: SlideEdit, requestId = server.newId()) => {
    try {
      if (await edits.undo(edit, requestId) === 'changed') toast(`This ${nameOf(edit)} changed again, so it stays as it is.`, { replaceKey })
    } catch (error) {
      toast(saidOr(error, 'Couldn’t undo. Try again in a moment.'), { tone: 'error', replaceKey, action: 'Try again', onAction: () => void undo(edit, requestId) })
    }
  }
  const edits: SlideEdits = createSlideEdits({
    newId: server.newId,
    send: (edit, requestId, keepalive) => server.save(id, edit, { requestId, keepalive }),
    show: deck => flushSync(() => latest.current.onDeck(deck)),
    saved: (edit, deck, undoable) => {
      const over = edit.kind === 'text' && deck.slides.some(s => s.texts?.some(t => t.node === edit.node && t.over))
      const done = edit.kind === 'chart' ? 'Chart saved' : over ? 'Text saved. It’s too long for its box.' : 'Text saved'
      toast(done, { replaceKey, ...(undoable && { action: 'Undo', onAction: () => void undo(edit) }) })
    },
    stuck: (entry, left) => {
      const { slides, slide, onSelect } = latest.current
      if (!left && entry.slide === slide.id) return
      const { edit, status, reason } = entry
      const at = slides.findIndex(s => s.id === entry.slide)
      const now = editOf({ slides } as PaintedDeck, edit.kind, edit.node)
      const gone = at < 0 || !now
      const other = now?.kind === 'chart' && moved(now.categories, edit)
      const why = status === 'changed' ? `The ${nameOf(edit)} on slide ${at + 1} changed while you were editing, so yours isn’t saved.` : `Slide ${at + 1} isn’t saved. ${reason}`
      const message = gone ? `The ${nameOf(edit)} you edited is no longer in the deck.` : other ? `The chart on slide ${at + 1} has other categories now, so your numbers aren’t saved.` : why
      const act = left ? { action: status === 'changed' ? 'Save mine' : 'Try again', onAction: () => void edits.save(edit.node) } : { action: 'Show', onAction: () => onSelect(entry.slide) }
      toast(message, { tone: 'error', replaceKey: replaceKey + edit.node, ...(!gone && !(left && other) && !(left && reason === NOT_A_NUMBER) && act) })
    },
  })
  return edits
}
