import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ActionMenu, Button, ContextMenu, Icon, IconButton, Input, Menu, openDialog, Textarea, toast, Tooltip, useLayer, usePopover } from '../../../design-system'
import { saveDocument } from '../../../lib/remote/index.ts'
import { WsDialog } from '../kit/WsDialog.jsx'
import { LAYOUTS, changeLayout, cloneSlides, getDeck, isDirty, layoutLabel, makeSlide, saveVersion, setSlides, versionsOf } from './deckModel.js'
import { ChartData } from './ChartData.jsx'
import { TableData } from './TableData.jsx'
import { rowsOff, splitTableSlide } from './tableEdits.js'
import { SlideView, sectionNumber } from './SlideView.jsx'
import { isAutosave, localDeckVersions, localVersions } from './historyRows.js'
import { useServerVersions, useVersionContent } from './serverVersions.js'
import { contentOf, headerState, localDocumentHeader, newestApplied, refusalText, savedText, saveStatus } from './versionHistory.js'
import './DeckDoc.css'
import { available } from '../../../lib/available.js'
import { getState, patch } from '../../../lib/store.js'
import { timeNow, todayLong } from './documentDates.js'

const layoutItems = (slide, onLayout) => LAYOUTS.map(l => ({
  id: l.id, label: l.label, icon: l.icon, radio: true, checked: slide.layout === l.id, onSelect: () => onLayout(slide.id, l.id),
}))

const STEPS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const BACK = ['ArrowUp', 'ArrowLeft']
const NARROW = 560

function keepInView(list, item) {
  if (!list || !item) return
  const box = list.getBoundingClientRect(), at = item.getBoundingClientRect()
  if (at.left < box.left) list.scrollLeft -= box.left - at.left
  else if (at.right > box.right) list.scrollLeft += at.right - box.right
  if (at.top < box.top) list.scrollTop -= box.top - at.top
  else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom
}

function useNarrow(beforeFlip) {
  const [node, setNode] = useState(null)
  const [narrow, setNarrow] = useState(false)
  const now = useRef(false)
  const flip = useRef(beforeFlip)
  flip.current = beforeFlip
  useLayoutEffect(() => {
    if (!node) return undefined
    const check = () => {
      const next = node.getBoundingClientRect().width < NARROW
      if (next === now.current) return
      flip.current?.(node)
      now.current = next
      setNarrow(next)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return [setNode, narrow, node]
}

function focusPlace(root, menuOpen) {
  const active = document.activeElement
  if (menuOpen && active?.closest('[role=menu]')) return 'actions'
  if (!root?.contains(active)) return null
  if (active.closest('.dk-strip')) return 'strip'
  if (active.closest('[data-slide-action]')) return 'actions'
  return null
}

function useAskLabel() {
  const [node, setNode] = useState(null)
  const [hidden, setHidden] = useState(false)
  useLayoutEffect(() => {
    if (!node) return undefined
    const label = node.querySelector('.dk-slidebar-ask')
    const check = () => setHidden(!label || label.getClientRects().length === 0)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return [setNode, hidden]
}

function SlideStrip({ slides, selected, onSelect, onMove, onAdd, onDuplicate, onDelete, onLayout, readOnly, railRef, row = false }) {
  const list = useRef(null)
  const [drag, setDrag] = useState(null)
  const index = Math.max(0, slides.findIndex(s => s.id === selected))
  const focusAt = i => requestAnimationFrame(() => list.current?.querySelectorAll('[role=option]')[i]?.focus({ preventScroll: true }))
  const order = slides.map(s => s.id).join()
  useLayoutEffect(() => { keepInView(list.current, list.current?.querySelector('[aria-selected=true]')) }, [selected, order, row])

  const keyDown = e => {
    const i = index
    if (e.altKey && STEPS.includes(e.key)) {
      if (readOnly) return
      e.preventDefault()
      const to = BACK.includes(e.key) ? i - 1 : i + 1
      if (to < 0 || to >= slides.length) return
      onMove(i, to)
      focusAt(to)
    } else if ([...STEPS, 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? slides.length - 1 : Math.min(slides.length - 1, Math.max(0, i + (BACK.includes(e.key) ? -1 : 1)))
      onSelect(slides[to].id)
      focusAt(to)
    } else if (!readOnly && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault()
      onDelete(slides[i].id)
    } else if (!readOnly && e.key.toLowerCase() === 'd' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      onDuplicate(slides[i].id)
      focusAt(i + 1)
    }
  }

  const itemsFor = (slide, i) => [
    { id: 'dup', label: 'Duplicate slide', icon: 'copy', shortcut: '⌘ D', onSelect: () => onDuplicate(slide.id) },
    { id: 'up', label: row ? 'Move left' : 'Move up', shortcut: row ? '⌥ ←' : '⌥ ↑', disabled: i === 0, onSelect: () => onMove(i, i - 1) },
    { id: 'down', label: row ? 'Move right' : 'Move down', shortcut: row ? '⌥ →' : '⌥ ↓', disabled: i === slides.length - 1, onSelect: () => onMove(i, i + 1) },
    { id: 'layout', label: 'Layout', icon: 'dkLayoutAction', submenu: layoutItems(slide, onLayout), submenuWidth: 200 },
    { separator: true },
    { id: 'del', label: 'Delete slide', icon: 'trash', danger: true, shortcut: '⌫', disabled: slides.length === 1, onSelect: () => onDelete(slide.id) },
  ]

  const drop = to => {
    if (drag == null) return
    const from = drag.from
    const target = to > from ? to - 1 : to
    setDrag(null)
    if (target !== from) onMove(from, target)
  }

  return (
    <nav ref={railRef} className={'dk-strip' + (row ? ' is-row' : '')} aria-label="Slides">
      <div ref={list} className="dk-strip-list" role="listbox" aria-label="Slides" aria-orientation={row ? 'horizontal' : 'vertical'} onKeyDown={keyDown}
        onDragOver={e => { if (drag) e.preventDefault() }}
        onDrop={e => { e.preventDefault(); drop(drag?.over ?? slides.length) }}>
        {slides.map((slide, i) => {
          const current = slide.id === selected
          const thumb = (
            <div role="option" aria-selected={current} tabIndex={current ? 0 : -1}
              className={'dk-thumb' + (current ? ' selected' : '') + (drag?.from === i ? ' dragging' : '')
                + (drag && drag.over === i && drag.from !== i && drag.from !== i - 1 ? ' drop-before' : '')
                + (drag && drag.over === slides.length && i === slides.length - 1 && drag.from !== i ? ' drop-after' : '')}
              draggable={!readOnly}
              onClick={() => onSelect(slide.id)}
              onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); setDrag({ from: i, over: i }) }}
              onDragEnd={() => setDrag(null)}
              onDragOver={e => {
                if (!drag) return
                e.preventDefault()
                e.stopPropagation()
                const box = e.currentTarget.getBoundingClientRect()
                const past = row ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
                const over = past ? i + 1 : i
                if (over !== drag.over) setDrag({ ...drag, over })
              }}
              onDrop={e => { e.preventDefault(); e.stopPropagation(); drop(drag?.over ?? i) }}>
              <span className="sr-only">{`Slide ${i + 1}, ${layoutLabel(slide.layout)}: ${slide.title || 'Untitled'}`}</span>
              <span className="dk-thumb-no" aria-hidden="true">{i + 1}</span>
              <SlideView slide={slide} number={i + 1} section={sectionNumber(slides, i)} className="dk-thumb-slide" label="" skeleton />
            </div>
          )
          return readOnly ? <div key={slide.id}>{thumb}</div> : <ContextMenu key={slide.id} items={itemsFor(slide, i)} width={220}>{thumb}</ContextMenu>
        })}
      </div>
      {!readOnly && <div className="dk-strip-foot"><AddSlideButton onAdd={onAdd} compact={row} /></div>}
    </nav>
  )
}

function AddSlideButton({ onAdd, compact }) {
  const add = usePopover()
  return (
    <>
      {compact
        ? <IconButton ref={add.ref} icon="plus" size="sm" label="New slide" className="dk-strip-add" aria-expanded={add.open} onClick={add.toggle} />
        : <Button ref={add.ref} kind="ghost" size="sm" icon="plus" className="dk-strip-add" aria-expanded={add.open} onClick={add.toggle}>New slide</Button>}
      {add.open && (
        <Menu anchor={add.anchor} onClose={add.close} side={compact ? 'bottom' : 'top'} width={300} label="New slide"
          items={LAYOUTS.map(l => ({ id: l.id, label: l.label, icon: l.icon, trail: <span className="dk-menu-hint">{l.hint}</span>, onSelect: () => onAdd(l.id) }))} />
      )}
    </>
  )
}

export function DeckBody({ doc, readOnly, selected, onSelect, onAsk, head, railRef }) {
  const slides = doc.slides
  const index = Math.max(0, slides.findIndex(s => s.id === selected))
  const slide = slides[index]
  const layout = usePopover()
  const [over, setOver] = useState({ id: null, n: 0 })
  const pending = useRef(null)
  const slideMenu = useRef(false)
  const [root, narrow, rootNode] = useNarrow(node => { pending.current = focusPlace(node, slideMenu.current) })
  const [askRef, askHidden] = useAskLabel()
  useLayoutEffect(() => {
    const place = pending.current
    pending.current = null
    if (!narrow) slideMenu.current = false
    if (!place || !rootNode) return
    const target = place === 'strip'
      ? rootNode.querySelector('.dk-strip [role=option][aria-selected=true]')
      : rootNode.querySelector(narrow ? '.dk-slidebar [data-slide-action=menu]' : '.dk-slidebar [data-slide-action=duplicate]')
    target?.focus({ preventScroll: true })
  }, [narrow, rootNode])
  const [below, setBelow] = useState(null)
  const focusFirst = useRef(null)
  useLayoutEffect(() => {
    if (!slide || focusFirst.current !== slide.id) return
    focusFirst.current = null
    document.querySelector(`.dk-canvas [data-table="${slide.id}"] [data-cell="0,0"]`)?.focus({ preventScroll: true })
  }, [slide?.id])
  useEffect(() => { if (slide && slide.id !== selected) onSelect(slide.id) }, [slide?.id, selected]) // eslint-disable-line react-hooks/exhaustive-deps

  const write = next => setSlides(doc.id, next)
  const editSlide = (id, changes) => write(getDeck(doc.id).slides.map(s => s.id === id ? { ...s, ...changes } : s))
  const move = (from, to) => {
    const next = [...slides]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    write(next)
  }
  const add = kind => {
    const created = makeSlide({ layout: kind })
    write([...slides.slice(0, index + 1), created, ...slides.slice(index + 1)])
    onSelect(created.id)
  }
  const duplicate = id => {
    const i = slides.findIndex(s => s.id === id)
    const [copy] = cloneSlides([slides[i]])
    write([...slides.slice(0, i + 1), copy, ...slides.slice(i + 1)])
    onSelect(copy.id)
  }
  const remove = id => {
    if (slides.length === 1) return
    const before = slides
    const i = before.findIndex(s => s.id === id)
    write(before.filter(s => s.id !== id))
    onSelect(before[i + 1]?.id || before[i - 1]?.id)
    toast(`Deleted slide ${i + 1}`, { replaceKey: 'dk-delete', action: 'Undo', onAction: () => { write(before); onSelect(id) } })
  }
  const moveOver = id => {
    const before = slides
    const i = before.findIndex(s => s.id === id)
    const n = over.id === id ? over.n : 0
    if (i < 0 || !n) return
    const [kept, rest] = splitTableSlide(before[i], before[i].table.rows.length - n)
    const created = makeSlide(rest)
    focusFirst.current = created.id
    write([...before.slice(0, i), kept, created, ...before.slice(i + 1)])
    onSelect(created.id)
    toast(`Moved ${rowsOff(n)} to slide ${i + 2}`, { replaceKey: 'dk-move-rows', action: 'Undo', onAction: () => { write(before); onSelect(id) } })
  }
  const setLayout = (id, kind) => write(slides.map(s => s.id === id ? changeLayout(s, kind) : s))

  if (!slide) {
    return (
      <div ref={root} className="dk-doc">
        <div className="dk-stage">
          {head}
          <div className="dk-blank">
            <p>This deck has no slides.</p>
            {!readOnly && <Button kind="primary" onClick={() => write([makeSlide({ layout: 'title', title: doc.title })])}>Add a cover slide</Button>}
          </div>
        </div>
      </div>
    )
  }

  const strip = (
    <SlideStrip railRef={narrow ? undefined : railRef} row={narrow} slides={slides} selected={slide.id} onSelect={onSelect} readOnly={readOnly}
      onMove={move} onAdd={add} onDuplicate={duplicate} onDelete={remove} onLayout={setLayout} />
  )
  const slideItems = [
    { id: 'dup', label: 'Duplicate slide', icon: 'copy', shortcut: '⌘ D', onSelect: () => duplicate(slide.id) },
    { id: 'left', label: 'Move left', shortcut: '⌥ ←', disabled: index === 0, onSelect: () => move(index, index - 1) },
    { id: 'right', label: 'Move right', shortcut: '⌥ →', disabled: index === slides.length - 1, onSelect: () => move(index, index + 1) },
    { separator: true },
    { id: 'del', label: 'Delete slide', icon: 'trash', danger: true, shortcut: '⌫', disabled: slides.length === 1, onSelect: () => remove(slide.id) },
  ]

  return (
    <div ref={root} className={'dk-doc' + (narrow ? ' is-narrow' : '')}>
      {!narrow && strip}
      <div className="dk-stage">
        {head}
        <div className="dk-slidebar" role="toolbar" aria-label="Slide">
          <span className="dk-slidebar-n">Slide {index + 1} of {slides.length}</span>
          {readOnly
            ? <span className="dk-slidebar-layout wx-static"><Icon name={LAYOUTS.find(l => l.id === slide.layout)?.icon} /><span className="dk-slidebar-label">{layoutLabel(slide.layout)}</span></span>
            : <Button ref={layout.ref} kind="ghost" size="sm" className="dk-slidebar-layout" icon={LAYOUTS.find(l => l.id === slide.layout)?.icon}
              aria-haspopup="menu" aria-expanded={layout.open} aria-label={`Layout: ${layoutLabel(slide.layout)}`} onClick={layout.toggle}>
              {!narrow && <span className="dk-slidebar-label">{layoutLabel(slide.layout)}</span>}<Icon name="caretDown" />
            </Button>}
          {layout.open && <Menu anchor={layout.anchor} onClose={layout.close} width={220} label="Layout" items={layoutItems(slide, setLayout)} />}
          <span className="spacer" />
          {onAsk && <Tooltip side="top" label={askHidden ? `Ask Legan about slide ${index + 1}` : null}><Button ref={askRef} kind="ghost" size="sm" icon="agent" aria-label={`Ask Legan about slide ${index + 1}`} onClick={() => onAsk(slide.id)}><span className="dk-slidebar-ask">Ask Legan</span></Button></Tooltip>}
          {!readOnly && !narrow && <IconButton icon="copy" size="sm" label="Duplicate slide" keys="⌘ D" data-slide-action="duplicate" onClick={() => duplicate(slide.id)} />}
          {!readOnly && !narrow && <IconButton icon="trash" size="sm" label="Delete slide" data-slide-action="delete" disabled={slides.length === 1} onClick={() => remove(slide.id)} />}
          {!readOnly && narrow && <ActionMenu label={`Slide ${index + 1} actions`} size="sm" width={220} items={slideItems} data-slide-action="menu" onOpenChange={open => { slideMenu.current = open }} />}
        </div>
        {narrow && strip}
        <div className="dk-canvas-wrap">
          <div className="dk-canvas">
            <SlideView key={slide.id} slide={slide} number={index + 1} section={sectionNumber(slides, index)}
              label={`Slide ${index + 1} editor`} onChange={readOnly ? undefined : changes => editSlide(slide.id, changes)}
              onOverflow={n => setOver(o => o.id === slide.id && o.n === n ? o : { id: slide.id, n })} below={readOnly ? undefined : below} />
          </div>
          <div className="dk-below" ref={setBelow} />
        </div>
        {!readOnly && slide.layout === 'chart' && <ChartData key={slide.id} slide={slide} onChange={changes => editSlide(slide.id, changes)} />}
        {!readOnly && slide.layout === 'table' && slide.table && <TableData key={slide.id} slide={slide} over={over.id === slide.id ? over.n : 0} onChange={changes => editSlide(slide.id, changes)} onMove={() => moveOver(slide.id)} />}
        <div className="dk-notes">
          <label className="dk-notes-label" htmlFor={'dk-notes-' + doc.id}><Icon name="dkNotes" />Speaker notes</label>
          <Textarea id={'dk-notes-' + doc.id} bare autoSize rows={1} className="dk-notes-input" value={slide.notes || ''} readOnly={readOnly}
            placeholder="Add notes for the presenter" onChange={e => editSlide(slide.id, { notes: e.target.value })} />
        </div>
      </div>
    </div>
  )
}

export function DeckSaveControl({ status, saving, onSave }) {
  const text = useRef(null)
  const pressed = useRef(false)
  const shown = status?.text || ''
  useEffect(() => {
    if (!shown || !pressed.current) return undefined
    pressed.current = false
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) text.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [shown])
  return (
    <span className="dk-save-controls">
      <span ref={text} className="dk-save-state" role="status" tabIndex={-1}>{shown}</span>
      {status?.save && (
        <Button kind="secondary" icon="dkSaveVersion" loading={saving} title="Save version" onClick={onSave} onFocus={() => { pressed.current = true }}><span className="dk-save-word">Save version</span></Button>
      )}
    </span>
  )
}

const kindOf = doc => (doc.kind === 'deck' ? 'deck' : 'document')
const currentOf = doc => (doc.kind === 'deck' ? doc.slides : doc.body)
const blocksKey = blocks => JSON.stringify((blocks ?? []).map(({ id, ...rest }) => rest))

function useServerHeader(doc) {
  const versions = useServerVersions(doc.id)
  const shown = newestApplied(versions)
  const loaded = useVersionContent(doc.id, shown)
  const newest = loaded.status === 'ready' ? { n: loaded.version.n, content: contentOf(kindOf(doc), loaded.version) } : null
  return headerState(versions, newest, currentOf(doc))
}

function ServerSave({ doc, readOnly, onOpenHistory }) {
  const header = useServerHeader(doc)
  const [saving, setSaving] = useState(false)
  const [savedAs, setSavedAs] = useState(null)
  const save = async () => {
    setSaving(true)
    try {
      const result = await saveDocument(doc.id, { newVersion: true })
      if (!result) return
      if (result.status === 'conflict') toast(savedText(result, kindOf(doc)), { tone: 'error', action: 'Open history', onAction: onOpenHistory })
      else setSavedAs({ n: result.version.n, content: currentOf(doc) })
    } catch (error) {
      toast(refusalText(error, 'save'), { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }
  const fresh = !!savedAs && savedAs.content === currentOf(doc) && !(header?.edited === false && header.n >= savedAs.n)
  return <DeckSaveControl status={fresh ? { text: `Version ${savedAs.n} saved` } : saveStatus(header, readOnly)} saving={saving} onSave={save} />
}

export function localHeader(doc) {
  const saved = versionsOf(doc).filter(v => v.applied !== false)
  const versions = localDeckVersions(saved)
  if (!isAutosave(versions[0])) return { n: saved[0]?.n || 1, edited: isDirty({ ...doc, versions: saved }) }
  return headerState(versions, { n: saved[0].n, content: saved[0].slides }, doc.slides)
}

export function saveLocalDocument(doc) {
  const [top, ...rest] = doc.revisions ?? []
  if (top && isAutosave(localVersions([top])[0]) && blocksKey(top.body) === blocksKey(doc.body)) {
    patch('documents', doc.id, { revisions: [{ ...top, kept: true }, ...rest] })
    return top.n
  }
  const n = (top?.n ?? 0) + 1
  patch('documents', doc.id, { revision: n, revisions: [{ n, who: getState().session.me, date: todayLong(), time: timeNow(), body: structuredClone(doc.body ?? []) }, ...doc.revisions ?? []] })
  return n
}

export function SaveVersionControls({ doc, readOnly, onOpenHistory }) {
  if (!available('localDocuments')) return <ServerSave doc={doc} readOnly={readOnly} onOpenHistory={onOpenHistory} />
  if (doc.kind === 'deck') return <DeckSaveControl status={saveStatus(localHeader(doc), readOnly)} onSave={() => openSaveVersion(doc.id)} />
  return <DeckSaveControl status={saveStatus(localDocumentHeader(doc), readOnly)} onSave={() => saveLocalDocument(doc)} />
}

function SaveVersionDialog({ id, close }) {
  const [note, setNote] = useState('')
  const save = () => {
    saveVersion(id, note.trim() || 'Saved by you')
    close()
  }
  return (
    <WsDialog title="Save version" onClose={close} width={440}>
      <form className="dk-save" onSubmit={e => { e.preventDefault(); save() }}>
        <label className="dk-save-label" htmlFor="dk-save-note">What changed</label>
        <Input id="dk-save-note" autoFocus value={note} placeholder="For example, tightened the executive summary" onChange={e => setNote(e.target.value)} />
        <span className="dk-save-hint">Shown in version history. You can restore any version later.</span>
      </form>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={save}>Save version</Button>
      </div>
    </WsDialog>
  )
}

export const openSaveVersion = id => openDialog(close => <SaveVersionDialog id={id} close={close} />)


export function Presenter({ slides, start = 0, onClose }) {
  const root = useRef(null)
  const [at, setAt] = useState(Math.min(Math.max(0, start), slides.length))
  const [notes, setNotes] = useState(false)
  const fullscreen = useRef(false)
  useLayer(root, { modal: true, onDismiss: onClose })

  useEffect(() => {
    const node = root.current
    node.focus()
    node.requestFullscreen?.().then(() => { fullscreen.current = true }, () => {})
    const left = () => { if (fullscreen.current && !document.fullscreenElement) onClose() }
    document.addEventListener('fullscreenchange', left)
    return () => {
      document.removeEventListener('fullscreenchange', left)
      if (document.fullscreenElement === node) document.exitFullscreen?.().catch(() => {})
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const end = at >= slides.length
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

  return createPortal(
    <div ref={root} className={'dk-present' + (notes && !end ? ' with-notes' : '')} role="dialog" aria-modal="true" aria-label="Presenting"
      tabIndex={-1} onKeyDown={keyDown}>
      <div className="dk-present-stage" onClick={e => { if (!e.target.closest('button')) next() }}>
        {end ? (
          <div className="dk-present-end" role="status">
            <p className="dk-present-end-title">End of show</p>
            <p>Click or press Esc to exit.</p>
          </div>
        ) : (
          <div className="dk-present-slide"><SlideView slide={slide} number={at + 1} section={sectionNumber(slides, at)} /></div>
        )}
      </div>
      {notes && !end && (
        <aside className="dk-present-notes" aria-label="Speaker notes">
          {slide.notes ? <p>{slide.notes}</p> : <p className="dk-present-notes-empty">No notes for this slide.</p>}
        </aside>
      )}
      <div className="dk-present-bar">
        <IconButton icon="arrowLeft" label="Previous slide" keys="←" className="on-fill" disabled={at === 0} onClick={() => go(at - 1)} />
        <span className="dk-present-count" aria-live="polite">{Math.min(at + 1, slides.length)} / {slides.length}</span>
        <IconButton icon="arrowRight" label="Next slide" keys="→" className="on-fill" disabled={end} onClick={() => go(at + 1)} />
        <span className="dk-present-sep" />
        <Button kind="ghost" size="sm" className="dk-present-btn" aria-pressed={notes} onClick={() => setNotes(v => !v)}>Notes</Button>
        <Button kind="ghost" size="sm" className="dk-present-btn" kbd="Esc" onClick={onClose}>End show</Button>
      </div>
    </div>,
    document.body,
  )
}
