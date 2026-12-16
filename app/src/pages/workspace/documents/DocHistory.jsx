import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Avatar, Button, Dialog, Icon, IconButton, Toggle, toast } from '../../../design-system'
import { patch, useStore } from '../../../lib/store.js'
import { TODAY_SHORT, dayOf, longDate, nowTime } from '../common.jsx'
import { cloneBlocks, touch } from './DocumentActions.jsx'
import { blockText, changeCount, diffBlocks } from './docDiff.js'

// "Jan 12, 2027" heads its day in the rail as Today, Yesterday or the date.
const dayLabel = date => {
  const short = String(date).replace(/, \d{4}$/, '')
  const days = dayOf(TODAY_SHORT) - dayOf(short)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : short
}

function Text({ entry, highlight }) {
  if (entry.kind !== 'changed' || !highlight) return blockText(entry.block)
  return entry.parts.map((part, i) => part.kind === 'ins' ? <ins key={i}>{part.text}</ins>
    : part.kind === 'del' ? <del key={i}>{part.text}</del> : part.text)
}

function Block({ entry, highlight, number, change, active }) {
  const b = entry.block
  const mark = highlight && entry.kind !== 'same' ? ' is-' + entry.kind : ''
  const props = { className: 'ws-vh-b' + mark + (active ? ' is-active' : ''), 'data-change': change }
  if (b.type === 'table') {
    return (
      <div {...props}>
        <table className="ws-vh-table"><tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => r ? <td key={c}>{cell}</td> : <th key={c}>{cell}</th>)}</tr>)}</tbody></table>
      </div>
    )
  }
  if (b.type === 'issue' || b.type === 'doc') {
    return <div {...props}><span className="ws-vh-link"><Icon name={b.type === 'issue' ? 'issue' : 'docRow'} />{b.ref}</span></div>
  }
  const text = <Text entry={entry} highlight={highlight} />
  if (b.type === 'h') return <div {...props}><h2 className="type-editor-heading">{text}</h2></div>
  const lead = b.type === 'li' ? <span className="ws-vh-dot" /> : b.type === 'ol' ? <span className="ws-vh-num">{number}.</span>
    : b.type === 'check' ? <span className={'ws-vh-check' + (b.done ? ' done' : '')}>{b.done && <Icon name="check" />}</span> : null
  return <div {...props}><p className={'type-reading' + (lead ? ' ws-vh-item' : '')}>{lead}<span>{text}</span></p></div>
}

// Linear's document history: the whole body with inline changes, a version rail by day,
// and a floating bar to step through changes and restore.
export function DocHistory({ doc, readOnly, onClose }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const revs = doc.revisions
  const current = revs[0].n
  const [selected, setSelected] = useState(current)
  const [highlight, setHighlight] = useState(true)
  const [at, setAt] = useState(0)
  const pane = useRef(null)
  const toggleId = useId()
  const rev = revs.find(r => r.n === selected) || revs[0]
  const prev = revs[revs.indexOf(rev) + 1]
  const entries = useMemo(() => {
    const list = diffBlocks(prev?.body || [], rev.body)
    return highlight ? list : list.filter(e => e.kind !== 'removed')
  }, [rev, prev, highlight])
  const total = highlight ? changeCount(entries) : 0
  let count = 0, change = -1
  const numbers = entries.map(e => (e.block.type === 'ol' && e.kind !== 'removed' ? ++count : (count = 0)))

  useLayoutEffect(() => { setAt(0); if (pane.current) pane.current.scrollTop = 0 }, [selected])
  const go = i => {
    setAt(i)
    pane.current?.querySelector(`[data-change="${i}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  const restore = () => {
    const n = current + 1
    patch('documents', doc.id, { revision: n, body: cloneBlocks(rev.body), revisions: [{ n, who: me, date: longDate(TODAY_SHORT), time: nowTime(), body: cloneBlocks(rev.body) }, ...revs], restoredAt: Date.now(), ...touch() })
    toast('Version restored')
    onClose()
  }
  const days = revs.reduce((out, r) => {
    const label = dayLabel(r.date)
    if (out.at(-1)?.label !== label) out.push({ label, revs: [] })
    out.at(-1).revs.push(r)
    return out
  }, [])
  const moveSelection = e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const i = revs.indexOf(rev) + (e.key === 'ArrowDown' ? 1 : -1)
    if (revs[i]) setSelected(revs[i].n)
    requestAnimationFrame(() => e.currentTarget.querySelector('[aria-selected=true]')?.focus())
  }

  return (
    <Dialog className="ws-vh" width={1020} top={59} onClose={onClose} label={'History for ' + doc.title}
      title={<span className="ws-vh-head">History for <Icon name="docRow" /><b>{doc.title}</b></span>}>
      <div className="ws-vh-body">
        <div className="ws-vh-main">
          <div className="ws-vh-doc" ref={pane} tabIndex={-1}>
            <h1 className="ws-vh-title type-title">{doc.title}</h1>
            {entries.map((entry, i) => {
              if (entry.kind !== 'same' && highlight) change++
              return <Block key={entry.kind + i} entry={entry} highlight={highlight} number={numbers[i]}
                change={entry.kind !== 'same' && highlight ? change : undefined} active={entry.kind !== 'same' && change === at} />
            })}
          </div>
          <div className="ws-vh-bar" role="toolbar" aria-label="History">
            <Toggle id={toggleId} size="lg" checked={highlight} onChange={setHighlight} />
            <label htmlFor={toggleId}>Highlight changes</label>
            <span className="ws-vh-count">{total ? at + 1 : 0}<span> of {total}</span></span>
            <IconButton icon="chevronDown" className="ws-vh-up" label="Previous change" disabled={at <= 0} onClick={() => go(at - 1)} />
            <IconButton icon="chevronDown" label="Next change" disabled={at >= total - 1} onClick={() => go(at + 1)} />
            {!readOnly && <>
              <i />
              <Button kind="primary" size="sm" disabled={rev.n === current} onClick={restore}
                title={rev.n === current ? 'This is the current version' : undefined}>Restore version</Button>
            </>}
          </div>
        </div>
        <div className="ws-vh-rail" role="listbox" aria-label="Versions" onKeyDown={moveSelection}>
          {days.map(day => (
            <div key={day.label} role="group" aria-label={day.label}>
              <div className="ws-vh-day" aria-hidden="true">{day.label}</div>
              {day.revs.map(r => {
                const who = people.find(p => p.id === r.who)
                return (
                  <button key={r.n} role="option" aria-selected={r.n === rev.n} tabIndex={r.n === rev.n ? 0 : -1}
                    className="ws-vh-rev" onClick={() => setSelected(r.n)}>
                    <span className="ws-vh-when"><b>{r.date}</b>{r.time && <span>{r.time}</span>}{r.n === current && <i>Current</i>}</span>
                    <span className="ws-vh-who"><Avatar person={who} size={18} /><span>{who?.name || 'Former member'}</span></span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
