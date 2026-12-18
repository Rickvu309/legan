import { useEffect, useRef, useState } from 'react'
import { Button, Tooltip } from '../../../design-system'

const GAP = 6
const HEIGHT = 24
const ROOM = 116

function blockOf(range) {
  const node = range.startContainer
  const start = node.nodeType === Node.ELEMENT_NODE ? node.childNodes[range.startOffset] ?? node : node
  const el = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement
  return el?.closest('[data-block]')?.dataset.block ?? null
}

function selectedText(root, range) {
  const blocks = [...root.querySelectorAll('[data-block]')].filter(b => range.intersectsNode(b))
  if (blocks.length < 2) return range.toString()
  return blocks.map(b => {
    const part = document.createRange()
    part.selectNodeContents(b)
    if (b.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset)
    if (b.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset)
    return part.toString()
  }).filter(t => t.trim()).join('\n')
}

function visibleTop(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(node).overflowY)) return Math.max(0, node.getBoundingClientRect().top)
  }
  return 0
}

export function readSelection(root) {
  const sel = getSelection()
  if (!root || !sel?.rangeCount || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const text = selectedText(root, range)
  if (!text.replace(/[\s\u200b]/g, '')) return null
  const box = root.getBoundingClientRect()
  const rects = [...range.getClientRects()].filter(r => r.width || r.height)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects.at(-1) ?? first
  const fits = first.top - HEIGHT - GAP >= visibleTop(root)
  return {
    text,
    blockId: blockOf(range),
    range: range.cloneRange(),
    top: Math.round(fits ? first.top - box.top - HEIGHT - GAP : last.bottom - box.top + GAP),
    left: Math.round(Math.max(0, Math.min(first.left - box.left, box.width - ROOM))),
  }
}

const isAskKey = e => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j'

export function AskSelection({ root, onAsk }) {
  const [at, setAt] = useState(null)
  const button = useRef(null)
  const shown = useRef(null)
  shown.current = at
  const ask = useRef(null)
  ask.current = picked => {
    const chosen = picked ?? readSelection(root.current) ?? shown.current
    if (!chosen) return
    setAt(null)
    onAsk({ blockId: chosen.blockId, text: chosen.text })
  }

  useEffect(() => {
    const el = root.current
    if (!el) return undefined
    let held = false
    const onButton = () => !!button.current && button.current === document.activeElement
    const read = () => { if (!held && !onButton()) setAt(readSelection(el)) }
    const down = e => {
      if (button.current?.contains(e.target)) return
      held = true
      setAt(null)
    }
    const up = () => {
      if (!held) return
      held = false
      requestAnimationFrame(read)
    }
    const back = () => {
      const range = shown.current?.range
      const field = range?.startContainer.parentElement?.closest('[contenteditable]')
      field?.focus({ preventScroll: true })
      if (range) {
        const sel = getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
      }
    }
    const key = e => {
      if (e.defaultPrevented || e.isComposing) return
      if (isAskKey(e)) {
        const picked = onButton() ? shown.current : readSelection(el)
        if (!picked) return
        e.preventDefault()
        ask.current(picked)
        return
      }
      if (!shown.current) return
      if (onButton() && (e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey))) {
        e.preventDefault()
        e.stopPropagation()
        back()
      } else if (!onButton() && e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        button.current?.focus()
      }
    }
    document.addEventListener('selectionchange', read)
    window.addEventListener('resize', read)
    el.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    el.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('selectionchange', read)
      window.removeEventListener('resize', read)
      el.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
      el.removeEventListener('keydown', key)
    }
  }, [root])

  if (!at) return null
  return (
    <div className="ed-ask fade-in" style={{ top: at.top, left: at.left }}>
      <Tooltip label="Ask Legan about this" keys="Mod J" side="top">
        <Button ref={button} size="sm" icon="agent" aria-keyshortcuts="Meta+J Control+J"
          onMouseDown={e => e.preventDefault()} onBlur={() => requestAnimationFrame(() => { if (!button.current?.contains(document.activeElement) && !readSelection(root.current)) setAt(null) })}
          onClick={() => ask.current(shown.current)}>Ask Legan</Button>
      </Tooltip>
    </div>
  )
}
