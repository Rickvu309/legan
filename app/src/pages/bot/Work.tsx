import { Button, Icon, Inline, Row, Stack, StatusIcon, Text, WorkSessionMark } from '../../design-system/index.ts'
import { hrefTo } from '../../lib/router.ts'
import { GROUPS, type Work, type WorkState } from './work.ts'

const MARKS = { 'Needs you': 'needs-review', Due: 'needs-review', Failed: 'failed', Working: 'running', Queued: 'waiting', Finished: 'done' } as const

const SHOWN = 3

function Mark({ state }: { state: WorkState }) {
  if (state === 'Stopped') return <span className="bot-mark"><StatusIcon status="canceled" /></span>
  return <span className="bot-mark" aria-hidden="true"><WorkSessionMark status={MARKS[state]} done={state === 'Finished'} /></span>
}

const Word = ({ state }: { state: WorkState }) => (state === 'Needs you' || state === 'Due' ? <Text weight="medium" tone="heading">{state}</Text> : <Text tone="muted">{state}</Text>)

export function WorkRow({ work: { title, state, to } }: { work: Work }) {
  return (
    <Row className="bot-row" {...(to && { to })} leading={state && <Mark state={state} />}
      title={<>{title}{state && <span className="sr-only">, {state}</span>}</>} trailing={state && <span aria-hidden="true"><Word state={state} /></span>} />
  )
}

export function WorkHead({ work: { title, state, to } }: { work: Work }) {
  const words = <>{title}{state && <span className="sr-only">, {state}</span>}</>
  return (
    <div className="bot-work">
      {state && <Mark state={state} />}
      {to ? <a className="bot-work-title" href={hrefTo(to)}>{words}</a> : <span className="bot-work-title">{words}</span>}
      {state && <span aria-hidden="true"><Word state={state} /></span>}
    </div>
  )
}

function countsOf(rows: readonly Work[]) {
  const [needs = 0, working = 0, done = 0] = GROUPS.map(({ states }) => rows.filter(row => row.state && states.includes(row.state)).length)
  return {
    needs: needs > 0 && `${needs} ${needs === 1 ? 'needs' : 'need'} you`,
    rest: [working > 0 && `${working} ${rows.some(row => row.state === 'Working') ? 'working' : 'queued'}`, done > 0 && `${done} done lately`].filter(Boolean),
    one: needs === 1 ? rows[0] : undefined,
  }
}

export function Now({ rows, failed, all }: { rows: readonly Work[] | null; failed: boolean; all: () => void }) {
  if (!rows?.length) return (
    <section className="bot-now" aria-label="Now" aria-busy={!rows && !failed}>
      <div className="bot-column"><Text tone="muted">{rows ? 'Nothing needs you right now.' : failed ? 'Couldn’t load your work.' : ' '}</Text></div>
    </section>
  )
  const { needs, rest, one } = countsOf(rows)
  return (
    <section className="bot-now" aria-label="Now">
      <div className="bot-column bot-now-list">
        <Inline justify="between" className="bot-now-head">
          <Text as="h2" weight="medium" tone="muted">Now</Text>
          {rows.length > SHOWN && <Button variant="ghost" size="sm" onClick={all}>Show all {rows.length}</Button>}
        </Inline>
        {rows.slice(0, SHOWN).map(row => <WorkRow key={row.id} work={row} />)}
      </div>
      <Button variant="ghost" className="bot-now-line" onClick={all}>
        {rows[0]?.state && <Mark state={rows[0].state} />}
        <span className="bot-now-words">
          {one ? <><Text tone="heading" className="bot-now-title">{one.title}</Text>{one.state && <Word state={one.state} />}</> : <>
            {needs && <Text weight="medium" tone="heading">{needs}</Text>}
            <Text tone="muted">{rest.slice(0, needs ? 1 : 2).join(', ')}</Text>
          </>}
        </span>
        <Icon name="caretRight" />
      </Button>
    </section>
  )
}

export function AllWork({ rows }: { rows: readonly Work[] }) {
  return (
    <Stack gap={5} padding={3}>
      {!rows.length && <Text tone="muted">Nothing needs you right now.</Text>}
      {GROUPS.map(({ title, states }) => {
        const here = rows.filter(row => row.state && states.includes(row.state))
        return here.length > 0 && (
          <section key={title} aria-label={title}>
            <Text as="h3" weight="medium" tone="muted" className="bot-group">{title} <span className="bot-count">{here.length}</span></Text>
            {here.map(row => <WorkRow key={row.id} work={row} />)}
          </section>
        )
      })}
    </Stack>
  )
}
