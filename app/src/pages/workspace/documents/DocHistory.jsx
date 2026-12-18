import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Avatar, Button, Callout, Dialog, EmptyState, Icon, IconButton, Spinner, Toggle, reduced, toast } from '../../../design-system'
import { available } from '../../../lib/available.js'
import { flushDocument } from '../../../lib/remote/index.js'
import { patch, useStore } from '../../../lib/store.js'
import { daysSinceDate, timeNow, todayLong } from './documentDates.js'
import { cloneBlocks, touch } from './DocumentActions.jsx'
import { blockText, changeCount, diffBlocks } from './docDiff.js'
import { dayText, timeText } from './calendar.js'
import { restoreServerVersion, useServerVersions, useVersionContent } from './serverVersions.js'
import { authorOf, contentOf, newestApplied, reasonText, refusalText } from './versionHistory.js'
import './DocHistory.css'

const dayLabel = date => {
  const short = String(date).replace(/, \d{4}$/, '')
  const days = daysSinceDate(date)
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

export function DocHistory(props) {
  return available('localDocuments') ? <LocalDocHistory {...props} /> : <ServerDocHistory {...props} />
}

export function scrollToChange(root, i, instant = false) {
  root?.querySelector(`[data-change="${i}"]`)?.scrollIntoView({ block: 'center', behavior: instant || reduced() ? 'instant' : 'smooth' })
}

export function ChangeSteps({ total, at, onGo }) {
  return (
    <>
      <span className="ws-vh-count" aria-live="polite">{total ? at + 1 : 0}<span> of {total}</span></span>
      <IconButton icon="chevronDown" className="ws-vh-up" label="Previous change" disabled={at <= 0} onClick={() => onGo(at - 1)} />
      <IconButton icon="chevronDown" label="Next change" disabled={at >= total - 1} onClick={() => onGo(at + 1)} />
    </>
  )
}

export function HistoryView({ doc, entries, highlight, setHighlight, pane, bar, label = 'History', lead, focusFirst = false }) {
  const toggleId = useId()
  const [at, setAt] = useState(0)
  const total = highlight ? changeCount(entries) : 0
  let count = 0, change = -1
  const numbers = entries.map(e => (e.block.type === 'ol' && e.kind !== 'removed' ? ++count : (count = 0)))
  useLayoutEffect(() => {
    setAt(0)
    if (!pane.current) return
    pane.current.scrollTop = 0
    if (focusFirst) scrollToChange(pane.current, 0, true)
  }, [entries]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = i => {
    setAt(i)
    scrollToChange(pane.current, i)
  }
  return (
    <div className="ws-vh-main">
      <div className="ws-vh-doc" ref={pane} tabIndex={-1}>
        <h1 className="ws-vh-title type-title">{doc.title}</h1>
        {lead}
        {bar.state ?? entries.map((entry, i) => {
          if (entry.kind !== 'same' && highlight) change++
          return <Block key={entry.kind + i} entry={entry} highlight={highlight} number={numbers[i]}
            change={entry.kind !== 'same' && highlight ? change : undefined} active={entry.kind !== 'same' && change === at} />
        })}
      </div>
      <div className="ws-vh-bar" role="toolbar" aria-label={label}>
        {setHighlight && <>
          <Toggle id={toggleId} size="lg" checked={highlight} onChange={setHighlight} />
          <label htmlFor={toggleId}>Highlight changes</label>
        </>}
        <ChangeSteps total={total} at={at} onGo={go} />
        {bar.restore}
      </div>
    </div>
  )
}

export function restoreLocalBody(doc, body, me) {
  const revs = doc.revisions ?? []
  const n = (revs[0]?.n ?? 0) + 1
  patch('documents', doc.id, { revision: n, body: cloneBlocks(body), revisions: [{ n, who: me, date: todayLong(), time: timeNow(), body: cloneBlocks(body) }, ...revs], restoredAt: Date.now(), ...touch() })
}

const serverDay = iso => {
  const at = Date.parse(iso) || 0
  const days = daysSinceDate(iso)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : dayText(at)
}

function ServerDocHistory({ doc, readOnly, onClose }) {
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const versions = useServerVersions(doc.id)
  const [selected, setSelected] = useState(null)
  const [highlight, setHighlight] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const pane = useRef(null)
  const current = newestApplied(versions)?.n
  const rev = versions.find(v => v.n === selected) || versions[0]
  const prev = rev ? versions[versions.indexOf(rev) + 1] : undefined
  const mine = useVersionContent(doc.id, rev)
  const before = useVersionContent(doc.id, prev)
  const failed = mine.status === 'error' ? mine : before.status === 'error' ? before : null
  const ready = mine.status === 'ready' && (!prev || before.status === 'ready')
  const entries = useMemo(() => {
    if (!ready) return []
    const list = diffBlocks(prev ? contentOf('document', before.version) : [], contentOf('document', mine.version))
    return highlight ? list : list.filter(e => e.kind !== 'removed')
  }, [ready, mine.version, before.version, prev, highlight])
  const nameOf = id => (id === 'legan' ? 'Legan' : people.find(p => p.id === id)?.name || 'Former member')

  if (!rev) {
    return (
      <Dialog className="ws-vh" width={1020} top={59} onClose={onClose} label={'History for ' + doc.title}
        title={<span className="ws-vh-head">History for <Icon name="docRow" /><b>{doc.title}</b></span>}>
        <EmptyState title="No saved versions yet" text="A version appears here once your edits are saved." />
      </Dialog>
    )
  }

  const restore = async () => {
    setRestoring(true)
    try {
      await flushDocument(doc.id)
      await restoreServerVersion(doc.id, rev.n)
      toast('Version restored')
      onClose()
    } catch (error) {
      toast(refusalText(error, 'restore'), { tone: 'error' })
      setRestoring(false)
    }
  }
  const state = failed
    ? <Callout tone="error" title={`Couldn’t load version ${failed === mine ? rev.n : prev.n}`}>{refusalText(failed.error, 'load it')} <Button kind="secondary" size="sm" onClick={failed.retry}>Try again</Button></Callout>
    : !ready ? <Spinner size="sm" delayed label={`Loading version ${rev.n}`} /> : null
  const days = versions.reduce((out, r) => {
    const label = serverDay(r.at)
    if (out.at(-1)?.label !== label) out.push({ label, revs: [] })
    out.at(-1).revs.push(r)
    return out
  }, [])
  const moveSelection = e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const i = versions.indexOf(rev) + (e.key === 'ArrowDown' ? 1 : -1)
    if (versions[i]) setSelected(versions[i].n)
    requestAnimationFrame(() => e.currentTarget.querySelector('[aria-selected=true]')?.focus())
  }
  const restoreButton = !readOnly && <>
    <i />
    <Button kind="primary" size="sm" disabled={rev.n === current || restoring || !ready} onClick={restore}
      title={rev.n === current ? 'This is the current version' : undefined}>Restore version</Button>
  </>
  const rail = (
    <div className="ws-vh-rail" role="listbox" aria-label="Versions" onKeyDown={moveSelection}>
      {days.map(day => (
        <div key={day.label} role="group" aria-label={day.label}>
          <div className="ws-vh-day" aria-hidden="true">{day.label}</div>
          {day.revs.map(r => {
            const author = authorOf(r, me)
            const who = author && author !== 'legan' ? people.find(p => p.id === author) : null
            return (
              // oxlint-disable-next-line outtrue/no-rebuilt-primitives
              <button key={r.n} role="option" aria-selected={r.n === rev.n} tabIndex={r.n === rev.n ? 0 : -1}
                className="ws-vh-rev" onClick={() => setSelected(r.n)}>
                <span className="ws-vh-when"><b>{dayText(Date.parse(r.at) || 0)}</b><span>{timeText(Date.parse(r.at) || 0)}</span>{r.n === current && <i>Current</i>}</span>
                <span className="ws-vh-who">{author === 'legan' ? <Avatar id="legan" size={18} /> : <Avatar person={who} size={18} />}<span>{reasonText(r, author && nameOf(author))}</span></span>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
  return (
    <Dialog className="ws-vh" width={1020} top={59} onClose={onClose} label={'History for ' + doc.title}
      title={<span className="ws-vh-head">History for <Icon name="docRow" /><b>{doc.title}</b></span>}>
      <div className="ws-vh-body">
        <HistoryView doc={doc} entries={entries} highlight={highlight} setHighlight={setHighlight} pane={pane}
          bar={{ state, restore: restoreButton }} />
        {rail}
      </div>
    </Dialog>
  )
}

function LocalDocHistory({ doc, readOnly, onClose }) {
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
    restoreLocalBody(doc, rev.body, me)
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
                  // oxlint-disable-next-line outtrue/no-rebuilt-primitives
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
