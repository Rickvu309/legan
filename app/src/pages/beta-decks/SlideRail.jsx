import { useRef, useState } from 'react'
import { Button, ContextMenu, Menu, usePopover } from '../../design-system'
import { LAYOUTS, layoutLabel } from './deckModel.js'
import { SlideView, sectionNumber } from './SlideView.jsx'

// The thumbnail column. Click or arrow keys select; ⌥↑ and ⌥↓ or dragging reorders;
// right-click opens the slide actions. Read-only while a version or a Legan proposal is shown.
export function SlideRail({ slides, selected, onSelect, onMove, onAdd, onDuplicate, onDelete, onLayout, readOnly }) {
  const list = useRef(null)
  const [drag, setDrag] = useState(null)
  const add = usePopover()
  const index = Math.max(0, slides.findIndex(s => s.id === selected))
  const focusAt = i => requestAnimationFrame(() => list.current?.querySelectorAll('[role=option]')[i]?.focus())

  const keyDown = e => {
    const i = index
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (readOnly) return
      e.preventDefault()
      const to = e.key === 'ArrowUp' ? i - 1 : i + 1
      if (to < 0 || to >= slides.length) return
      onMove(i, to)
      focusAt(to)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? slides.length - 1 : Math.min(slides.length - 1, Math.max(0, i + (e.key === 'ArrowUp' ? -1 : 1)))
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
    { id: 'up', label: 'Move up', shortcut: '⌥ ↑', disabled: i === 0, onSelect: () => onMove(i, i - 1) },
    { id: 'down', label: 'Move down', shortcut: '⌥ ↓', disabled: i === slides.length - 1, onSelect: () => onMove(i, i + 1) },
    { id: 'layout', label: 'Layout', icon: 'bdLayoutAction', submenu: LAYOUTS.map(l => ({
      id: l.id, label: l.label, icon: l.icon, radio: true, checked: slide.layout === l.id, onSelect: () => onLayout(slide.id, l.id),
    })) },
    { separator: true },
    { id: 'del', label: 'Delete slide', icon: 'trash', danger: true, shortcut: '⌫', disabled: slides.length === 1, onSelect: () => onDelete(slide.id) },
  ]

  const drop = to => {
    if (drag == null) return
    const from = drag.from
    const target = to > from ? to - 1 : to
    setDrag(null)
    if (target !== from) { onMove(from, target); onSelect(slides[from].id) }
  }

  return (
    <nav className="bd-rail" aria-label="Slides">
      <div ref={list} className="bd-rail-list" role="listbox" aria-label="Slides" aria-orientation="vertical"
        aria-activedescendant={undefined} onKeyDown={keyDown}
        onDragOver={e => { if (drag) e.preventDefault() }}
        onDrop={e => { e.preventDefault(); drop(drag?.over ?? slides.length) }}>
        {slides.map((slide, i) => {
          const current = slide.id === selected
          const thumb = (
            <div role="option" aria-selected={current} tabIndex={current ? 0 : -1}
              aria-label={`Slide ${i + 1}, ${layoutLabel(slide.layout)}: ${slide.title || 'Untitled'}`}
              className={'bd-thumb' + (current ? ' selected' : '') + (drag?.from === i ? ' dragging' : '')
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
                const over = e.clientY > box.top + box.height / 2 ? i + 1 : i
                if (over !== drag.over) setDrag({ ...drag, over })
              }}
              onDrop={e => { e.preventDefault(); e.stopPropagation(); drop(drag?.over ?? i) }}>
              <span className="bd-thumb-no" aria-hidden="true">{i + 1}</span>
              <SlideView slide={slide} number={i + 1} section={sectionNumber(slides, i)} className="bd-thumb-slide" label="" />
            </div>
          )
          return readOnly ? <div key={slide.id}>{thumb}</div> : (
            <ContextMenu key={slide.id} items={itemsFor(slide, i)} width={220}>{thumb}</ContextMenu>
          )
        })}
      </div>
      {!readOnly && (
        <div className="bd-rail-foot">
          <Button ref={add.ref} kind="ghost" icon="plus" className="bd-rail-add" aria-expanded={add.open} onClick={add.toggle}>New slide</Button>
          {add.open && (
            <Menu anchor={add.anchor} onClose={add.close} side="top" width={232} label="New slide"
              items={LAYOUTS.map(l => ({ id: l.id, label: l.label, icon: l.icon, trail: <span className="bd-menu-hint">{l.hint}</span>, onSelect: () => onAdd(l.id) }))} />
          )}
        </div>
      )}
    </nav>
  )
}
