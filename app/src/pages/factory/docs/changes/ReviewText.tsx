import { useMemo, type ReactNode } from 'react'
import type { Block, Criterion } from '../../../../../../shared/index.ts'
import { Button, Icon, IconButton } from '../../../../design-system/index.ts'
import { ChangedText } from '../../../workspace/documents/index.ts'
import { withChanges, withCriteria, type Row } from '../../suggest/index.ts'
import type { DocContent } from '../../kit/spec.ts'
import { counted, textOf, wordsFor } from './steps.ts'
import type { Review } from './useReview.ts'
import { AGENT_ICON } from '../../../../lib/byline/byline.tsx'
import { StepName } from '../../kit/Step.tsx'
import '../../kit/kit.css'
import './changes.css'

const asBlock = ({ id, text }: Criterion): Block => ({ id, type: 'p', text })

const asBlocks = (row: Row<Criterion>): Row => {
  switch (row.state) {
    case 'same': return { state: 'same', item: asBlock(row.item) }
    case 'changed': return { ...row, before: asBlock(row.before), after: asBlock(row.after) }
    case 'added': return { ...row, after: asBlock(row.after) }
    case 'removed': return { ...row, before: asBlock(row.before) }
  }
}

function titleRow(title: string, fitting: Review['fitting']): Row {
  const change = fitting.map(one => one.change).find(one => one.part === 'title')
  const line = (text: string) => asBlock({ id: 'title', text })
  return change?.part === 'title' ? { state: 'changed', change: change.id, before: line(title), after: line(change.after) } : { state: 'same', item: line(title) }
}

export function ReviewText({ review, value, children }: { review: Review; value: DocContent; children?: ReactNode }) {
  const { fitting, active, pick, decideOne } = review
  const body = useMemo(() => withChanges(value, fitting), [value, fitting])
  const criteria = useMemo(() => withCriteria(value, fitting).map(asBlocks), [value, fitting])
  const title = useMemo(() => [titleRow(value.title, fitting)], [value.title, fitting])
  const shared = {
    active: active?.change.id ?? null,
    onPick: pick,
    aside: (id: string) => {
      const change = fitting.find(one => one.change.id === id)?.change
      if (!change) return null
      const words = wordsFor(change)
      return (
        <span className="doc-gutter">
          <IconButton size="sm" icon="check" label={words.accept} className="doc-accept" data-act="gutter-accept" onClick={() => void decideOne('accept', id)} />
          <IconButton size="sm" icon="close" label={words.reject} data-act="gutter-reject" onClick={() => void decideOne('reject', id)} />
        </span>
      )
    },
  }
  return (
    <div className="doc-review" tabIndex={-1}>
      <ChangedText {...shared} rows={title} frame={(text, { key, mark, aside }) => <h1 key={key} className="doc-title type-title doc-review-title" {...mark} data-block={undefined}>{text}{aside}</h1>} />
      {children}
      <Note review={review} />
      <Stale review={review} />
      <div className="fac-body"><ChangedText {...shared} rows={body} /></div>
      {criteria.length > 0 && (
        <section className="fac-criteria" aria-label="Acceptance criteria">
          <h2 className="fac-head">Acceptance criteria <span className="fac-count">{value.criteria.length}</span></h2>
          <ol className="fac-crit-list">
            <ChangedText {...shared} rows={criteria} frame={(text, { key, mark: { 'data-block': id, ...mark }, number, aside }) => (
              <li key={key} className="fac-crit" data-criterion={id} {...mark}><span className="fac-crit-n">{number}</span><p className="fac-crit-text type-reading">{text}</p>{aside}</li>
            )} />
          </ol>
        </section>
      )}
    </div>
  )
}

function Note({ review: { fitting, active } }: { review: Review }) {
  if (!active) return null
  const whys = new Map(fitting.map(({ suggestion }) => [suggestion.id, suggestion]))
  const isSigned = fitting.some(({ suggestion }) => suggestion.from)
  const count = (id: string) => (isSigned ? fitting.filter(one => one.suggestion.id === id).length : fitting.length)
  return (
    <div className="doc-review-note">
      <Icon name={active.suggestion.from ? AGENT_ICON : 'agent'} />
      <div>
        {[...whys].map(([id, { why, from }]) => (
          <p key={id} data-off={id === active.suggestion.id ? undefined : ''}><b>{from && !from ? <StepName step={from} /> : 'The agent'} suggests {counted(count(id), 'change')}.</b> {why}</p>
        ))}
      </div>
    </div>
  )
}

function Stale({ review: { stale, decideOne } }: { review: Review }) {
  if (!stale.length) return null
  return (
    <section className="doc-stale" aria-label="Written for older text">
      <h2>Written for older text</h2>
      <p>The text changed after {stale.length === 1 ? 'this was' : 'these were'} suggested, so {stale.length === 1 ? 'it doesn’t' : 'they don’t'} fit any more. Copy what you need, then reject.</p>
      <ul>
        {stale.map(({ change }, i) => {
          const removes = change.part !== 'title' && !change.after
          return (
            <li key={change.id}>
              <span className="doc-stale-text">{removes && 'Remove: '}{textOf(change) || 'An empty line'}</span>
              <Button size="sm" kind="ghost" aria-label={`Reject${stale.length > 1 ? ` ${i + 1} of ${stale.length}` : ''}: ${textOf(change).slice(0, 60)}`} data-act="stale" onClick={() => void decideOne('reject', change.id)}>Reject</Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
