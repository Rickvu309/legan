import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TestStep } from '../../../../../shared/index.ts'
import { Icon, IconButton, Tag, Textarea, toast } from '../../../design-system/index.ts'
import { same } from '../../../lib/remote/index.ts'
import { uid } from '../../../lib/store.ts'
import { isWritten, movedStep, pastedSteps, withLastEmpty, written } from './steps.ts'
import './tests.css'

const newId = () => uid('stp')

type Part = 'action' | 'expected'

export function StepsEditor({ value, onChange }: { value: readonly TestStep[]; onChange: (steps: TestStep[]) => void }) {
  const [rows, setRows] = useState(() => withLastEmpty(value, newId))
  const latest = useRef({ rows, value })
  latest.current.value = value
  const list = useRef<HTMLOListElement>(null)
  const focusNext = useRef<string | null>(null)
  const show = (next: readonly TestStep[]) => {
    const shown = withLastEmpty(next, newId)
    latest.current.rows = shown
    setRows(shown)
  }
  useEffect(() => {
    if (!same(written(latest.current.rows), value)) show(value)
  }, [value])
  const field = (id: string, part: Part) => list.current?.querySelector<HTMLTextAreaElement>(`[data-field="${CSS.escape(`${id}:${part}`)}"]`)
  useLayoutEffect(() => {
    if (!focusNext.current) return
    const [id = '', part = 'action'] = focusNext.current.split(':')
    focusNext.current = null
    field(id, part as Part)?.focus()
  })
  const change = (next: readonly TestStep[], focus?: string) => {
    if (focus) focusNext.current = focus
    show(next)
    const kept = written(next)
    if (!same(kept, latest.current.value)) onChange(kept)
  }
  const type = (id: string, part: Part, text: string) => change(rows.map(one => one.id === id ? { ...one, [part]: text.replace(/\n/g, ' ') } : one))
  const drop = (step: TestStep, i: number) => {
    change(rows.toSpliced(i, 1), `${rows[i + 1]?.id ?? rows[i - 1]?.id}:action`)
    toast('Step removed', { action: 'Undo', onAction: () => {
      const now = latest.current.value
      if (!now.some(one => one.id === step.id)) onChange(now.toSpliced(Math.min(i, now.length), 0, step))
    } })
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>, step: TestStep, i: number, part: Part) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (part === 'action' && step.action.trim()) field(step.id, 'expected')?.focus()
      else if (part === 'expected' && isWritten(step)) {
        const next = rows[i + 1]
        if (next && !isWritten(next)) return field(next.id, 'action')?.focus()
        const made = { id: newId(), action: '', expected: '' }
        change(rows.toSpliced(i + 1, 0, made), `${made.id}:action`)
      }
    } else if (e.key === 'Backspace' && !e.currentTarget.value) {
      e.preventDefault()
      if (part === 'expected') return field(step.id, 'action')?.focus()
      const before = rows[i - 1]
      if (!isWritten(step) && i < rows.length - 1) change(rows.toSpliced(i, 1), before ? `${before.id}:expected` : undefined)
      else if (before) field(before.id, 'expected')?.focus()
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const next = movedStep(rows, step.id, e.key === 'ArrowUp' ? -1 : 1)
      if (next) change(next, `${step.id}:${part}`)
    }
  }
  return (
    <div className="tst-steps-box">
    {rows.length > 1 && <StepsHead />}
    <ol ref={list} className="tst-steps">
      {rows.map((step, i) => {
        const last = i === rows.length - 1
        const n = i + 1
        return (
          <li key={step.id} className="tst-step" data-new={last || undefined}>
            <span className="tst-step-n" aria-hidden="true">{last ? <Icon name="plus" /> : n}</span>
            <div className="tst-step-text">
              <Textarea bare autoSize rows={1} className="tst-action" data-field={`${step.id}:action`} aria-label={last ? 'Add a step' : `Step ${n}`} placeholder={last ? 'Add a step…' : 'What to do'} value={step.action}
                onChange={e => type(step.id, 'action', e.target.value)} onKeyDown={e => keys(e, step, i, 'action')}
                onPaste={e => {
                  const made = pastedSteps(e.clipboardData.getData('text'), newId)
                  if (made.length < 2) return
                  e.preventDefault()
                  change(rows.toSpliced(isWritten(step) ? i + 1 : i, isWritten(step) ? 0 : 1, ...made), `${made.at(-1)!.id}:expected`)
                }} />
              {(!last || isWritten(step)) && (
                <div className="tst-expected">
                  <span aria-hidden="true">Expected</span>
                  <Textarea bare autoSize rows={1} data-field={`${step.id}:expected`} aria-label={`Expected result of step ${n}`} placeholder="Add what should happen" value={step.expected}
                    onChange={e => type(step.id, 'expected', e.target.value)} onKeyDown={e => keys(e, step, i, 'expected')} />
                </div>
              )}
            </div>
            {!last && <IconButton size="sm" icon="close" label={`Remove step ${n}`} className="tst-step-x" onClick={() => drop(step, i)} />}
          </li>
        )
      })}
    </ol>
    </div>
  )
}

const StepsHead = () => <div className="tst-steps-head" aria-hidden="true"><span>What to do</span><span>What should happen</span></div>

type StepsListProps = { steps: readonly TestStep[]; failed?: string | null; onFail?: ((id: string | null) => void) | undefined }

export function StepsList({ steps, failed = null, onFail }: StepsListProps) {
  if (!steps.length) return <p className="tst-none">No steps written.</p>
  return (
    <div className="tst-steps-box">
    <StepsHead />
    <ol className="tst-steps">
      {steps.map((step, i) => (
        <li key={step.id} className="tst-step" data-failed={step.id === failed || undefined}>
          <span className="tst-step-n" aria-hidden="true">{i + 1}</span>
          <div className="tst-step-text">
            <p className="tst-action">{step.action}</p>
            {step.expected && <p className="tst-expected"><span>Expected</span><span>{step.expected}</span></p>}
          </div>
          {(onFail || step.id === failed) && (
            <span className="tst-step-end">
              {onFail
                ? <Tag as="button" tone={step.id === failed ? 'danger' : 'neutral'} aria-pressed={step.id === failed} aria-label={`${step.id === failed ? 'Failed here' : 'It failed here'}, step ${i + 1}`} onClick={() => onFail(step.id === failed ? null : step.id)}>{step.id === failed ? 'Failed here' : 'It failed here'}</Tag>
                : <Tag tone="danger" icon="tstFailed">Failed here</Tag>}
            </span>
          )}
        </li>
      ))}
    </ol>
    </div>
  )
}
