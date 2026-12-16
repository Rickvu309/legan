import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Icon, LeganLogo, Textarea, Tooltip } from '../../design-system'
import { block } from './demo.js'
import { listNumbers, TEXT_TYPES } from './docModel.js'

const SLASH = [
  { id: 'h', label: 'Heading', icon: 'iHeading' },
  { id: 'li', label: 'Bulleted list', icon: 'issues' },
  { id: 'ol', label: 'Numbered list', icon: 'views' },
  { id: 'table', label: 'Table', icon: 'iTable' },
  { id: 'legan', label: 'Ask Legan to edit', icon: 'vessel' },
]

function caret(el) {
  const sel = getSelection()
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return { at: 0, end: el.textContent.length, collapsed: true }
  const r = sel.getRangeAt(0)
  const pre = r.cloneRange()
  pre.selectNodeContents(el)
  pre.setEnd(r.startContainer, r.startOffset)
  const at = pre.toString().length
  return { at, end: el.textContent.length, collapsed: sel.isCollapsed, length: r.toString().length }
}

function placeCaret(el, pos) {
  el.focus()
  const sel = getSelection()
  const range = document.createRange()
  const node = el.firstChild
  if (!node || pos === 'end' || pos === 'start') { range.selectNodeContents(el); range.collapse(pos === 'start') }
  else { range.setStart(node, Math.min(pos, node.textContent.length)); range.collapse(true) }
  sel.removeAllRanges()
  sel.addRange(range)
}

// Legan-written blocks carry a mark in the gutter while attribution is shown.
export function Author({ by, show }) {
  if (!show || by !== 'legan') return null
  return (
    <Tooltip label="Written by Legan">
      <span className="bd-author" role="img" aria-label="Written by Legan"><LeganLogo size={12} /></span>
    </Tooltip>
  )
}

export function StaticTable({ rows }) {
  return (
    <table className="bd-table">
      <tbody>
        {rows.map((row, r) => <tr key={r}>{row.map((cell, c) => r === 0 ? <th key={c}>{cell}</th> : <td key={c}>{cell}</td>)}</tr>)}
      </tbody>
    </table>
  )
}

// A read-only block, used for review and for drafts.
export function StaticBlock({ b, number, showAuthors, className = '' }) {
  if (b.type === 'table') return <div className={'bd-block bd-table-wrap ' + className}><Author by={b.by} show={showAuthors} /><StaticTable rows={b.rows} /></div>
  const cls = b.type === 'h' ? 'type-editor-heading bd-h' : 'type-reading'
  return (
    <div className={`bd-block bd-${b.type} ${className}`}>
      <Author by={b.by} show={showAuthors} />
      {b.type === 'li' && <span className="bd-mark bd-dot" aria-hidden="true" />}
      {b.type === 'ol' && <span className="bd-mark type-reading" aria-hidden="true">{number}.</span>}
      <div className={'bd-text ' + cls}>{b.text}</div>
    </div>
  )
}

// The app's single-key shortcuts (C, G then I, [) skip fields they recognize as typing, which misses
// contenteditable="plaintext-only". Keep plain keystrokes in the block so typing never opens a dialog.
const keepTyping = e => {
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation()
}

function TextBlock({ b, number, reg, ph, lone, showAuthors, readOnly, onInput, onKey, onPaste }) {
  const ref = useRef(null)
  useLayoutEffect(() => { const el = ref.current; if (el && el.textContent !== b.text) el.textContent = b.text }, [b.text, b.type])
  const label = { h: 'Heading', li: 'List item', ol: 'Numbered item', p: 'Paragraph' }[b.type]
  return (
    <div className={`bd-block bd-${b.type}`}>
      <Author by={b.by} show={showAuthors} />
      {b.type === 'li' && <span className="bd-mark bd-dot" aria-hidden="true" />}
      {b.type === 'ol' && <span className="bd-mark type-reading" aria-hidden="true">{number}.</span>}
      <div ref={el => { ref.current = el; reg(b.id, el) }} data-block={b.id} data-ph={ph}
        className={'bd-text ' + (b.type === 'h' ? 'type-editor-heading bd-h' : 'type-reading') + (lone ? ' is-lone' : '')}
        contentEditable={readOnly ? 'false' : 'plaintext-only'} suppressContentEditableWarning
        role="textbox" aria-multiline="false" aria-label={label} aria-readonly={readOnly || undefined}
        onInput={readOnly ? undefined : e => onInput(b, e.currentTarget)}
        onKeyDown={readOnly ? undefined : e => { keepTyping(e); onKey(e, b, e.currentTarget) }}
        onPaste={readOnly ? undefined : e => onPaste(e, b)} />
    </div>
  )
}

function TableBlock({ b, showAuthors, readOnly, onChange, onRemove }) {
  const set = (r, c, v) => onChange({ ...b, by: 'me', rows: b.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) })
  return (
    <div className="bd-block bd-table-wrap" data-block={b.id}>
      <Author by={b.by} show={showAuthors} />
      <table className="bd-table">
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r}>{row.map((cell, c) => {
              const Cell = r === 0 ? 'th' : 'td'
              return (
                <Cell key={c}>
                  <Textarea bare autoSize rows={1} value={cell} readOnly={readOnly} aria-label={`Row ${r + 1}, column ${c + 1}`} placeholder={r === 0 ? 'Column' : ''}
                    onChange={e => set(r, c, e.target.value.replace(/\n/g, ' '))} />
                </Cell>
              )
            })}</tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="bd-table-tools">
          <Button kind="ghost" size="sm" onClick={() => onChange({ ...b, rows: [...b.rows, b.rows[0].map(() => '')] })}>Add row</Button>
          <Button kind="ghost" size="sm" onClick={() => onChange({ ...b, rows: b.rows.map(r => [...r, '']) })}>Add column</Button>
          <Button kind="ghost" size="sm" onClick={onRemove}>Remove table</Button>
        </div>
      )}
    </div>
  )
}

// Block editor for a beta document. `initial` seeds it; remount with a new key to load other content.
// onSelection receives { blockId, start, end, text, rect } for a selection inside one block, or null.
export function BlockEditor({ initial, onChange, readOnly, showAuthors, onSelection, onAskLegan }) {
  const [blocks, setBlocks] = useState(initial.length ? initial : [block('p')])
  const [slash, setSlash] = useState(null)
  const refs = useRef({})
  const wrap = useRef(null)
  const focusReq = useRef(null)
  const numbers = listNumbers(blocks)

  const commit = next => { setBlocks(next); onChange?.(next) }
  const reg = (id, el) => { refs.current[id] = el }
  const focus = (id, pos) => { focusReq.current = { id, pos } }
  useLayoutEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    if (refs.current[f.id]) placeCaret(refs.current[f.id], f.pos)
  })

  useEffect(() => {
    if (!onSelection) return
    const read = () => {
      const sel = getSelection()
      if (!sel.rangeCount || sel.isCollapsed) return onSelection(null)
      const range = sel.getRangeAt(0)
      const host = range.startContainer.parentElement?.closest('[data-block]')
      if (!host || !wrap.current?.contains(host) || !host.contains(range.endContainer)) return onSelection(null)
      const c = caret(host)
      const text = range.toString()
      if (!text.trim()) return onSelection(null)
      const box = range.getBoundingClientRect(), outer = wrap.current.getBoundingClientRect()
      onSelection({ blockId: host.dataset.block, start: c.at, end: c.at + text.length, text, top: box.top - outer.top, left: box.left - outer.left + box.width / 2 })
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [onSelection])

  const idx = id => blocks.findIndex(b => b.id === id)
  const replace = (id, nb) => commit(blocks.map(b => (b.id === id ? nb : b)))
  const remove = id => { const next = blocks.filter(b => b.id !== id); commit(next.length ? next : [block('p')]) }
  const slashItems = slash ? SLASH.filter(s => s.label.toLowerCase().includes(slash.q.toLowerCase())) : []
  const active = Math.min(slash?.i ?? 0, Math.max(0, slashItems.length - 1))

  const pick = (item, b) => {
    setSlash(null)
    if (!item) return
    if (item.id === 'table') {
      const after = block('p', '', { by: 'me' })
      commit(blocks.flatMap(x => (x.id === b.id ? [{ id: b.id, type: 'table', text: '', by: 'me', rows: [['', '', ''], ['', '', ''], ['', '', '']] }, after] : [x])))
      focus(after.id, 'start')
    } else if (item.id === 'legan') {
      replace(b.id, { ...b, text: '' })
      onAskLegan?.()
    } else {
      replace(b.id, { ...b, type: item.id, text: '', by: 'me' })
      focus(b.id, 'start')
    }
  }

  const onInput = (b, el) => {
    const text = el.textContent
    let next = { ...b, text, by: 'me' }
    if (b.type === 'p') {
      if (text.startsWith('# ')) { next = { ...next, type: 'h', text: text.slice(2) }; focus(b.id, 'start') }
      else if (/^[-*] /.test(text)) { next = { ...next, type: 'li', text: text.slice(2) }; focus(b.id, 'start') }
      else if (/^1[.)] /.test(text)) { next = { ...next, type: 'ol', text: text.slice(3) }; focus(b.id, 'start') }
    }
    setSlash(next.type === 'p' && text.startsWith('/') && !text.includes(' ') ? { id: b.id, q: text.slice(1), i: 0 } : null)
    commit(blocks.map(x => (x.id === b.id ? next : x)))
  }

  const onKey = (e, b, el) => {
    if (slash?.id === b.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = slashItems.length || 1
        setSlash({ ...slash, i: (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n })
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(slashItems[active], b); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlash(null); return }
    }
    const i = idx(b.id)
    const c = caret(el)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if ((b.type === 'li' || b.type === 'ol') && !b.text) { replace(b.id, { ...b, type: 'p' }); focus(b.id, 'start'); return }
      const nextType = b.type === 'h' ? 'p' : b.type
      const nb = block(nextType, b.text.slice(c.at), { by: 'me' })
      commit([...blocks.slice(0, i), { ...b, text: b.text.slice(0, c.at) }, nb, ...blocks.slice(i + 1)])
      focus(nb.id, 'start')
    } else if (e.key === 'Backspace' && c.collapsed && c.at === 0) {
      if (b.type !== 'p') { e.preventDefault(); replace(b.id, { ...b, type: 'p' }); focus(b.id, 'start'); return }
      const prev = blocks[i - 1]
      if (!prev) return
      e.preventDefault()
      if (TEXT_TYPES.includes(prev.type)) {
        commit([...blocks.slice(0, i - 1), { ...prev, text: prev.text + b.text }, ...blocks.slice(i + 1)])
        focus(prev.id, prev.text.length || 'start')
      } else if (!b.text) remove(b.id)
    } else if (e.key === 'ArrowUp' && c.at === 0) {
      const prev = blocks.slice(0, i).reverse().find(x => TEXT_TYPES.includes(x.type))
      if (prev) { e.preventDefault(); placeCaret(refs.current[prev.id], 'end') }
    } else if (e.key === 'ArrowDown' && c.at === c.end) {
      const next = blocks.slice(i + 1).find(x => TEXT_TYPES.includes(x.type))
      if (next) { e.preventDefault(); placeCaret(refs.current[next.id], 'start') }
    }
  }

  const onPaste = (e, b) => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '')
    if (!text.includes('\n')) { document.execCommand('insertText', false, text); return }
    const [first, ...rest] = text.split('\n').filter((l, k) => k === 0 || l.trim())
    const c = caret(refs.current[b.id])
    const added = rest.map(t => block('p', t, { by: 'me' }))
    const tail = b.text.slice(c.at)
    if (added.length) added[added.length - 1].text += tail
    const i = idx(b.id)
    commit([...blocks.slice(0, i), { ...b, text: b.text.slice(0, c.at) + first, by: 'me' }, ...added, ...blocks.slice(i + 1)])
    if (added.length) focus(added.at(-1).id, 'end')
  }

  const onlyEmpty = blocks.length === 1 && blocks[0].type === 'p' && !blocks[0].text
  const slashTop = () => {
    const el = slash && refs.current[slash.id]
    return el ? el.offsetTop + el.offsetHeight + 6 : 0
  }

  return (
    <div className={'bd-editor' + (showAuthors ? ' show-authors' : '')} ref={wrap}>
      {blocks.map((b, i) => b.type === 'table'
        ? <TableBlock key={b.id} b={b} showAuthors={showAuthors} readOnly={readOnly} onChange={nb => replace(b.id, nb)} onRemove={() => remove(b.id)} />
        : (
          <TextBlock key={b.id} b={b} number={numbers[i]} reg={reg} showAuthors={showAuthors} readOnly={readOnly}
            onInput={onInput} onKey={onKey} onPaste={onPaste}
            lone={onlyEmpty} ph={b.type === 'h' ? 'Heading' : onlyEmpty ? 'Type / for blocks, or ask Legan to draft' : b.type === 'p' ? 'Type / for blocks' : 'List item'} />
        ))}
      {!readOnly && (
        <div className="bd-editor-tail" onMouseDown={e => {
          e.preventDefault()
          const last = blocks.at(-1)
          if (TEXT_TYPES.includes(last.type) && !last.text) placeCaret(refs.current[last.id], 'end')
          else { const nb = block('p', '', { by: 'me' }); commit([...blocks, nb]); focus(nb.id, 'start') }
        }} />
      )}
      {slash && slashItems.length > 0 && (
        <div className="bd-slash" style={{ top: slashTop() }} role="listbox" aria-label="Insert block">
          {slashItems.map((s, k) => (
            <div key={s.id} role="option" aria-selected={k === active} className={'bd-slash-item' + (k === active ? ' active' : '')}
              onMouseDown={e => { e.preventDefault(); pick(s, blocks.find(x => x.id === slash.id)) }}
              onMouseEnter={() => setSlash(v => ({ ...v, i: k }))}>
              <Icon name={s.icon} />{s.label}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
