import { useLayoutEffect, useRef, useState } from 'react'
import { Checkbox, Input, Icon, StatusIcon, Menu } from '../../../design-system'
import { uid, useStore } from '../../../lib/store.js'

export const newBlock = (type = 'p', text = '', extra) => ({ id: uid('b'), type, text, ...extra })
const TEXTUAL = ['p', 'h', 'li', 'ol', 'check']

const SLASH = [
  { id: 'heading', label: 'Heading', icon: 'iHeading' },
  { id: 'checklist', label: 'Checklist', icon: 'checkSel' },
  { id: 'table', label: 'Table', icon: 'iTable' },
  { id: 'issue', label: 'Link an issue', icon: 'issue' },
  { id: 'doc', label: 'Link a document', icon: 'docRow' },
  { id: 'legan', label: 'Ask Legan to draft', icon: 'vessel' },
]

function caretOffset(el) {
  const sel = getSelection()
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return { at: 0, end: 0, collapsed: true }
  const r = sel.getRangeAt(0)
  const pre = r.cloneRange()
  pre.selectNodeContents(el)
  pre.setEnd(r.startContainer, r.startOffset)
  const at = pre.toString().length
  return { at, end: el.textContent.length, collapsed: sel.isCollapsed }
}

function placeCaret(el, pos) {
  el.focus()
  const sel = getSelection()
  const range = document.createRange()
  const node = el.firstChild
  if (!node || pos === 'end' || pos === undefined) { range.selectNodeContents(el); range.collapse(pos !== 'start' && pos !== 0) }
  else if (pos === 'start') { range.selectNodeContents(el); range.collapse(true) }
  else range.setStart(node, Math.min(pos, node.textContent.length)), range.collapse(true)
  sel.removeAllRanges()
  sel.addRange(range)
}

function TextBlock({ b, n, ph, reg, onInput, onKey, onPaste, onToggle, readOnly }) {
  const ref = useRef(null)
  useLayoutEffect(() => { const el = ref.current; if (el && el.textContent !== b.text) el.textContent = b.text }, [b.text, b.type])
  const body = (
    <div ref={el => { ref.current = el; reg(b.id, el) }} className={'ws-b ' + (b.type === 'h' ? 'wx-h type-editor-heading' : 'type-reading ' + b.type) + (b.done ? ' wx-done' : '')} data-ph={ph} data-block={b.id} aria-readonly={readOnly}
      contentEditable={readOnly ? 'false' : 'plaintext-only'} suppressContentEditableWarning role="textbox" aria-multiline="false" aria-label={b.type === 'h' ? 'Heading' : 'Text'}
      onInput={readOnly ? undefined : e => onInput(b, e.currentTarget)} onKeyDown={readOnly ? undefined : e => onKey(e, b, e.currentTarget)} onPaste={readOnly ? undefined : e => onPaste(e, b)} />
  )
  if (b.type === 'check') {
    return (
      <div className="ws-check">
        <Checkbox disabled={readOnly} checked={b.done} label="Done" onChange={() => onToggle(b)} />
        {body}
      </div>
    )
  }
  if (b.type === 'li') return <div className="ws-li-row"><span className="wx-dot" />{body}</div>
  if (b.type === 'ol') return <div className="ws-li-row"><span className="wx-num">{n}.</span>{body}</div>
  return body
}

function TableBlock({ b, onChange, onRemove, readOnly }) {
  const set = (r, c, v) => onChange({ ...b, rows: b.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) })
  return (
    <div data-block={b.id} className="ws-table-wrap">
      <table className="ws-table">
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r}>{row.map((cell, c) => (
              <td key={c} className={r === 0 ? 'wx-head' : ''}><Input bare value={cell} readOnly={readOnly} aria-label={`Row ${r + 1}, column ${c + 1}`} placeholder={r === 0 ? 'Column' : ''} onChange={e => set(r, c, e.target.value)} /></td>
            ))}</tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="ws-table-tools">
          <button onClick={() => onChange({ ...b, rows: [...b.rows, b.rows[0].map(() => '')] })}>Add row</button>
          <button onClick={() => onChange({ ...b, rows: b.rows.map(r => [...r, '']) })}>Add column</button>
          <button onClick={onRemove}>Remove table</button>
        </div>
      )}
    </div>
  )
}

function LinkBlock({ b, onRemove, readOnly }) {
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  if (b.type === 'issue') {
    const i = issues.find(x => x.id === b.ref)
    return (
      <div data-block={b.id} className="ws-linkblock">
        <a href={'#/issue/' + b.ref}><Icon name="issue" />{i && <StatusIcon status={i.status} />}<span className="wx-id">{b.ref}</span><span>{i?.title || 'Issue'}</span></a>
        {!readOnly && <button aria-label="Remove link" onClick={onRemove}><Icon name="close" /></button>}
      </div>
    )
  }
  const d = documents.find(x => x.id === b.ref)
  return (
    <div data-block={b.id} className="ws-linkblock">
      <a href={'#/document/' + b.ref}><Icon name="docRow" /><span>{d?.title || 'Document'}</span></a>
      {!readOnly && <button aria-label="Remove link" onClick={onRemove}><Icon name="close" /></button>}
    </div>
  )
}

// Block editor. `initial` is the starting list; `onChange` receives every new list. Remount (key) to load another body.
export function Editor({ initial, onChange, onAskLegan, readOnly, placeholder = 'Type / for commands' }) {
  const [blocks, setBlocks] = useState(initial.length ? initial : [newBlock()])
  const [slash, setSlash] = useState(null)
  const [picker, setPicker] = useState(null)
  const refs = useRef({})
  const focusReq = useRef(null)
  const wrap = useRef(null)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)

  const commit = next => { setBlocks(next); onChange?.(next) }
  const reg = (id, el) => { refs.current[id] = el }
  const focus = (id, pos) => { focusReq.current = { id, pos } }
  useLayoutEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    const el = refs.current[f.id]
    if (el) placeCaret(el, f.pos)
  })

  const idx = id => blocks.findIndex(b => b.id === id)
  const replace = (id, nb) => commit(blocks.map(b => (b.id === id ? nb : b)))
  const insertAfter = (id, ...nbs) => { const i = idx(id); commit([...blocks.slice(0, i + 1), ...nbs, ...blocks.slice(i + 1)]) }
  const remove = id => { const next = blocks.filter(b => b.id !== id); commit(next.length ? next : [newBlock()]) }

  const slashItems = slash ? SLASH.filter(s => s.label.toLowerCase().includes(slash.q.toLowerCase())) : []
  const slashActive = slash ? Math.min(slash.i ?? (slash.q ? 0 : SLASH.length - 1), Math.max(0, slashItems.length - 1)) : 0

  const pick = (item, b) => {
    setSlash(null)
    if (!item) return
    if (item.id === 'heading') { replace(b.id, { ...b, type: 'h', text: '' }); focus(b.id, 'start') }
    else if (item.id === 'checklist') { replace(b.id, { ...b, type: 'check', text: '', done: false }); focus(b.id, 'start') }
    else if (item.id === 'table') {
      const t = { id: b.id, type: 'table', rows: [['', '', ''], ['', '', ''], ['', '', '']] }
      const after = newBlock()
      commit(blocks.flatMap(x => (x.id === b.id ? [t, after] : [x])))
      focus(after.id, 'start')
    } else if (item.id === 'legan') { replace(b.id, { ...b, text: '' }); focus(b.id, 'start'); onAskLegan?.() }
    else { replace(b.id, { ...b, text: '' }); setPicker({ id: b.id, kind: item.id }) }
  }

  const onInput = (b, el) => {
    let text = el.textContent
    let next = { ...b, text }
    if (b.type === 'p') {
      if (text.startsWith('# ')) { next = { ...b, type: 'h', text: text.slice(2) }; focus(b.id, 'start') }
      else if (/^[-*] /.test(text)) { next = { ...b, type: 'li', text: text.slice(2) }; focus(b.id, 'start') }
      else if (/^1[.)] /.test(text)) { next = { ...b, type: 'ol', text: text.slice(3) }; focus(b.id, 'start') }
      else if (text.startsWith('[] ')) { next = { ...b, type: 'check', text: text.slice(3), done: false }; focus(b.id, 'start') }
    }
    if (next.type === 'p' && text.startsWith('/') && !text.includes(' ')) setSlash({ id: b.id, q: text.slice(1) })
    else setSlash(null)
    commit(blocks.map(x => (x.id === b.id ? next : x)))
  }

  const onKey = (e, b, el) => {
    if (slash && slash.id === b.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = slashItems.length || 1
        setSlash({ ...slash, i: (slashActive + (e.key === 'ArrowDown' ? 1 : n - 1)) % n })
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(slashItems[slashActive], b); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlash(null); return }
    }
    if ((e.metaKey || e.ctrlKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); return }
    const i = idx(b.id)
    const c = caretOffset(el)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if ((b.type === 'li' || b.type === 'ol') && !b.text) { replace(b.id, { ...b, type: 'p' }); focus(b.id, 'start'); return }
      if (b.type === 'check' && !b.text) { replace(b.id, { ...b, type: 'p', done: false }); focus(b.id, 'start'); return }
      const before = b.text.slice(0, c.at), after = b.text.slice(c.at)
      const nextType = b.type === 'h' ? 'p' : b.type
      const nb = newBlock(nextType, after, nextType === 'check' ? { done: false } : undefined)
      commit([...blocks.slice(0, i), { ...b, text: before }, nb, ...blocks.slice(i + 1)])
      focus(nb.id, 'start')
    } else if (e.key === 'Backspace' && c.collapsed && c.at === 0) {
      if (b.type !== 'p') { e.preventDefault(); replace(b.id, { ...b, type: 'p', done: undefined }); focus(b.id, 'start'); return }
      if (i > 0) {
        const prev = blocks[i - 1]
        e.preventDefault()
        if (TEXTUAL.includes(prev.type)) {
          const joined = { ...prev, text: prev.text + b.text }
          commit([...blocks.slice(0, i - 1), joined, ...blocks.slice(i + 1)])
          focus(prev.id, prev.text.length || 'start')
        } else if (!b.text) { remove(b.id) }
      }
    } else if (e.key === 'ArrowUp' && c.at === 0 && i > 0) {
      for (let j = i - 1; j >= 0; j--) if (TEXTUAL.includes(blocks[j].type)) { e.preventDefault(); placeCaret(refs.current[blocks[j].id], 'end'); break }
    } else if (e.key === 'ArrowDown' && c.at === c.end && i < blocks.length - 1) {
      for (let j = i + 1; j < blocks.length; j++) if (TEXTUAL.includes(blocks[j].type)) { e.preventDefault(); placeCaret(refs.current[blocks[j].id], 'start'); break }
    }
  }

  const onPaste = (e, b) => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '')
    if (!text.includes('\n')) { document.execCommand('insertText', false, text); return }
    const [first, ...rest] = text.split('\n').filter((l, i) => i === 0 || l.trim())
    const el = refs.current[b.id]
    const c = caretOffset(el)
    const merged = b.text.slice(0, c.at) + first
    const tail = b.text.slice(c.at)
    const added = rest.map(t => newBlock('p', t))
    if (added.length) added[added.length - 1] = { ...added[added.length - 1], text: added[added.length - 1].text + tail }
    const i = idx(b.id)
    commit([...blocks.slice(0, i), { ...b, text: merged }, ...added, ...blocks.slice(i + 1)])
    if (added.length) focus(added[added.length - 1].id, 'end')
  }

  const slashTop = () => {
    const el = slash && refs.current[slash.id]
    return el ? el.offsetTop + el.offsetHeight + 8 : 0
  }

  let count = 0
  const numbers = blocks.map(b => (b.type === 'ol' ? ++count : (count = 0)))
  const firstEmpty = blocks.length === 1 && blocks[0].type === 'p' && !blocks[0].text

  return (
    <div className="ws-editor" ref={wrap}>
      {blocks.map((b, i) => {
        if (b.type === 'table') return <TableBlock key={b.id} b={b} readOnly={readOnly} onChange={nb => replace(b.id, nb)} onRemove={() => remove(b.id)} />
        if (b.type === 'issue' || b.type === 'doc') return <LinkBlock key={b.id} b={b} readOnly={readOnly} onRemove={() => remove(b.id)} />
        return (
          <TextBlock key={b.id} b={b} n={numbers[i]} reg={reg} readOnly={readOnly} onInput={onInput} onKey={onKey} onPaste={onPaste}
            onToggle={x => replace(x.id, { ...x, done: !x.done })}
            ph={b.type === 'h' ? 'Heading' : firstEmpty && i === 0 ? placeholder : b.type === 'check' ? 'To do' : ''} />
        )
      })}
      {!readOnly && <div className="ws-editor-tail" onMouseDown={e => { e.preventDefault(); const last = [...blocks].reverse().find(x => TEXTUAL.includes(x.type)); if (last && last === blocks[blocks.length - 1] && !last.text) placeCaret(refs.current[last.id], 'end'); else { const nb = newBlock(); commit([...blocks, nb]); focus(nb.id, 'start') } }} />}
      {slash && slashItems.length > 0 && (
        <div className="ws-slash" style={{ top: slashTop() }} role="listbox" aria-label="Insert">
          <div className="ws-slash-head">Insert</div>
          <div className="ws-slash-list">
            {slashItems.map((s, k) => (
              <div key={s.id} role="option" aria-selected={k === slashActive} className={'ws-slash-item' + (k === slashActive ? ' active' : '')}
                onMouseDown={e => { e.preventDefault(); pick(s, blocks.find(x => x.id === slash.id)) }} onMouseEnter={() => setSlash(sl => ({ ...sl, i: k }))}>
                <Icon name={s.icon} size={s.icon === 'vessel' ? 18 : undefined} />{s.label}
              </div>
            ))}
          </div>
          <div className="ws-slash-foot">Review the draft before sharing.</div>
        </div>
      )}
      {picker && (
        <Menu anchor={refs.current[picker.id]} onClose={() => { setPicker(null); focus(picker.id, 'start') }} search placeholder={picker.kind === 'issue' ? 'Link an issue…' : 'Link a document…'} width={320}
          items={picker.kind === 'issue'
            ? issues.map(i => ({ id: i.id, label: i.id + '  ' + i.title, iconNode: <StatusIcon status={i.status} />, onSelect: () => { const b = blocks.find(x => x.id === picker.id); const after = newBlock(); commit(blocks.flatMap(x => (x.id === b.id ? [{ id: b.id, type: 'issue', ref: i.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))
            : documents.map(d => ({ id: d.id, label: d.title, icon: 'docRow', onSelect: () => { const b = blocks.find(x => x.id === picker.id); const after = newBlock(); commit(blocks.flatMap(x => (x.id === b.id ? [{ id: b.id, type: 'doc', ref: d.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))} />
      )}
    </div>
  )
}

export const blockLines = bl => {
  if (bl.type === 'table') return [bl.rows.map(r => r.join(' | ')).join(' / ')]
  if (bl.type === 'issue') return ['Linked ' + bl.ref]
  if (bl.type === 'doc') return ['Linked document ' + bl.ref]
  return bl.text ? [bl.text] : []
}

export function toSections(blocks) {
  const out = []
  let cur = null
  for (const b of blocks) {
    if (b.type === 'h') { cur = { title: b.text, lines: [] }; out.push(cur) }
    else { if (!cur) { cur = { title: '', lines: [] }; out.push(cur) } cur.lines.push(...blockLines(b)) }
  }
  return out
}
