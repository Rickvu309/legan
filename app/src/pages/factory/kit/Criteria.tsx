import { useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { Criterion } from '../../../../../shared/index.ts'
import { Icon, IconButton, Textarea, toast } from '../../../design-system/index.ts'
import { same } from '../../../lib/remote/index.ts'
import { uid } from '../../../lib/store.ts'
import { moved, pasted, rowBelow, withLastEmpty, written } from './criteria.ts'
import { pastedLines } from '../../../lib/pastedLines/pastedLines.ts'
import './kit.css'

const newId = () => uid('crt')

type CriteriaProps = {
  value: readonly Criterion[]
  onChange?: ((next: Criterion[]) => void) | undefined
  end?: (criterion: Criterion, index: number) => ReactNode
}

export function Criteria({ value, onChange, end }: CriteriaProps) {
  const title = useId()
  return (
    <section className="fac-criteria" aria-labelledby={title}>
      <h2 id={title} className="fac-head">Acceptance criteria {value.length > 0 && <span className="fac-count">{value.length}</span>}</h2>
      {onChange ? <EditableRows value={value} onChange={onChange} end={end} /> : (
        <ol className="fac-crit-list">
          {value.map((c, i) => <li key={c.id} className="fac-crit" data-criterion={c.id}><span className="fac-crit-n">{i + 1}</span><p className="fac-crit-text type-reading">{c.text}</p>{end?.(c, i)}</li>)}
        </ol>
      )}
    </section>
  )
}

function EditableRows({ value, onChange, end }: { value: readonly Criterion[]; onChange: (next: Criterion[]) => void; end: CriteriaProps['end'] | undefined }) {
  const [rows, setRows] = useState(() => withLastEmpty(value, newId))
  const latest = useRef({ rows, value })
  latest.current.value = value
  const fields = useRef(new Map<string, HTMLTextAreaElement>())
  const focusNext = useRef<string | null>(null)
  const show = (next: readonly Criterion[]) => {
    const shown = withLastEmpty(next, newId)
    latest.current.rows = shown
    setRows(shown)
  }
  useEffect(() => {
    if (!same(written(latest.current.rows), value)) show(value)
  }, [value])
  useLayoutEffect(() => {
    const el = focusNext.current && fields.current.get(focusNext.current)
    focusNext.current = null
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })

  const change = (next: readonly Criterion[], focus?: string) => {
    if (focus) focusNext.current = focus
    show(next)
    const kept = written(next)
    if (!same(kept, latest.current.value)) onChange(kept)
  }
  const goTo = (i: number) => {
    const id = rows[i]?.id
    const el = id && fields.current.get(id)
    if (el) el.focus()
  }
  const remove = (row: Criterion, i: number) => {
    change(rows.toSpliced(i, 1), rows[i + 1]?.id)
    toast('Criterion removed', {
      action: 'Undo',
      onAction: () => {
        const now = latest.current.value
        if (!now.some(c => c.id === row.id)) onChange(now.toSpliced(Math.min(i, now.length), 0, row))
      },
    })
  }
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>, row: Criterion) => {
    const lines = pastedLines(e.clipboardData.getData('text'))
    if (lines.length < 2) return
    e.preventDefault()
    const next = pasted(rows, row.id, lines, newId)
    change(next.rows, next.focus)
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>, row: Criterion, i: number) => {
    const el = e.currentTarget
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      if (!row.text.trim()) return
      const next = rowBelow(rows, row.id, newId)
      change(next.rows, next.focus)
    } else if (e.key === 'Backspace' && !row.text) {
      e.preventDefault()
      const above = rows[i - 1]
      if (i < rows.length - 1) change(rows.toSpliced(i, 1), above?.id ?? rows[i + 1]?.id)
      else if (above) {
        const field = fields.current.get(above.id)
        field?.focus()
        field?.setSelectionRange(above.text.length, above.text.length)
      }
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const next = moved(rows, row.id, e.key === 'ArrowUp' ? -1 : 1)
      if (next) change(next, row.id)
    } else if (e.key === 'ArrowUp' && el.selectionStart === 0 && el.selectionEnd === 0 && i > 0) {
      e.preventDefault()
      goTo(i - 1)
    } else if (e.key === 'ArrowDown' && el.selectionStart === el.value.length && i < rows.length - 1) {
      e.preventDefault()
      goTo(i + 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      el.blur()
    }
  }
  const leave = (row: Criterion) => {
    if (row.text.trim() || latest.current.rows.at(-1)?.id === row.id) return
    show(latest.current.rows.filter(r => r.id !== row.id))
  }
  return (
    <>
      {!value.length && <p className="fac-hint">Write what a person can check when it’s built, one line each.</p>}
      <ol className="fac-crit-list">
        {rows.map((row, i) => {
          const last = i === rows.length - 1
          return (
            <li key={row.id} className={'fac-crit' + (last ? ' is-new' : '')} data-criterion={last ? undefined : row.id}>
              <span className="fac-crit-n" aria-hidden="true">{last ? <Icon name="plus" /> : i + 1}</span>
              <Textarea bare autoSize rows={1} className="fac-crit-text type-reading" value={row.text}
                ref={el => { if (el) fields.current.set(row.id, el); else fields.current.delete(row.id) }}
                aria-label={last ? 'Add a criterion' : `Criterion ${i + 1}`} placeholder={last ? 'Add a criterion…' : undefined}
                onChange={e => { const text = e.target.value.replace(/\n/g, ' '); change(rows.map(r => r.id === row.id ? { ...r, text } : r)) }}
                onKeyDown={e => keys(e, row, i)} onPaste={e => paste(e, row)} onBlur={() => leave(row)} />
              {!last && end?.(row, i)}
              {!last && <IconButton size="sm" icon="close" label={`Remove criterion ${i + 1}`} className="fac-crit-x" onClick={() => remove(row, i)} />}
            </li>
          )
        })}
      </ol>
    </>
  )
}
