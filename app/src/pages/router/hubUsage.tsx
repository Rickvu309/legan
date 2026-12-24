import { useEffect, useState, type ReactNode } from 'react'
import type { HubUsageWeek } from '../../../../shared/index.ts'
import { Button, DataTable, Select, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { GROUPINGS, figure, requestCount, tokenTable, weekText, weeksSince, type Grouping, type TokenRow } from './hubTokens.ts'
import './hub.css'

type Answer = { from: string; tries: number; week: HubUsageWeek | null; error: string | null }

export type WeekRead = { answer: Answer | null; busy: boolean; again: () => void }

export function useHubWeek(hub: string, from: string | null): WeekRead {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (from === null) return
    let here = true
    const put = (week: HubUsageWeek | null, error: string | null) => { if (here) setAnswer({ from, tries, week, error }) }
    hubCalls.usage(hub, from).then(week => put(week, null), (error: unknown) => put(null, failedText(error, 'Legan couldn’t load the token counts. Try again.')))
    return () => { here = false }
  }, [hub, from, tries])
  return { answer, busy: answer?.from !== from || answer?.tries !== tries, again: () => setTries(n => n + 1) }
}

const NUMBERS = [
  { key: 'fresh', label: 'Fresh input', width: '16%' },
  { key: 'cached', label: 'Cached input', width: '20%' },
  { key: 'written', label: 'Cache written', width: '17%' },
  { key: 'output', label: 'Output', width: '16%' },
] as const

const notCounted = (n: number): string => `${requestCount(n)} not counted`

const Name = ({ row, strong }: { row: TokenRow; strong: boolean }) => (
  <span className="pc-line" style={{ whiteSpace: 'normal', paddingBlock: 'var(--space-2)' }}>
    {strong ? <strong>{row.name}</strong> : row.name}
    {!strong && row.notCounted > 0 && <span className="setlist-note" style={{ display: 'block' }}>{notCounted(row.notCounted)}</span>}
  </span>
)

function Table({ week, by, label }: { week: HubUsageWeek; by: Grouping; label: string }) {
  const { rows, week: all } = tokenTable(week, by)
  const { column } = GROUPINGS.find(({ value }) => value === by)!
  const cell = (row: TokenRow, key: typeof NUMBERS[number]['key']): ReactNode => {
    if (!row.numbers) return <><span aria-hidden="true">–</span><span className="sr-only">Not counted</span></>
    const text = figure(row.numbers[key])
    return row === all ? <strong>{text}</strong> : text
  }
  return (
    <DataTable className="hub-tokens" label={label} stackOnNarrow rows={rows.length > 1 ? [...rows, all] : rows} columns={[
      { key: 'name', label: column, render: row => <Name row={row} strong={row === all} /> },
      ...NUMBERS.map(({ key, label: words, width }) => ({ key, label: words, width, align: 'right' as const, render: (row: TokenRow) => cell(row, key) })),
    ]} />
  )
}

export function Tokens({ hub, current, now }: { hub: string; current: string; now: WeekRead }) {
  const [from, setFrom] = useState(current)
  const [by, setBy] = useState<Grouping>('day')
  const other = useHubWeek(hub, from === current ? null : from)
  const { busy, again } = from === current ? now : other
  const answer = from === current ? now.answer : other.answer ?? now.answer
  if (now.answer && !now.answer.week && !now.answer.error) return null
  const first = now.answer?.week?.first ?? null
  const weeks = weeksSince(first, current)
  const week = answer?.week
  const lost = week?.rows.reduce((sum, row) => sum + row.notCounted, 0) ?? 0
  const own = week ? tokenTable(week, 'tool').ownTools : 0
  return (
    <SettingsSection className="s-section" title="Tokens" aria-busy={busy} description="Every request through this hub is counted, also those from your own tools."
      actions={weeks.length > 1 && <Select size="sm" align="end" ariaLabel="Week" value={from} onChange={setFrom} options={weeks.map(one => ({ value: one, label: weekText(one, current), description: one === current ? 'This week' : undefined }))} />}>
      {!answer && <SettingsCard flush><SettingsRow label="Loading token counts…" /></SettingsCard>}
      {answer?.error && (
        <SettingsCard flush>
          <SettingsRow className="pc-row" label="Couldn’t load the token counts" description={<span role="alert">{answer.error}</span>}>
            <Button size="sm" disabledReason={busy ? 'Trying again…' : undefined} onClick={again}>Try again</Button>
          </SettingsRow>
        </SettingsCard>
      )}
      {week && !week.rows.length && (
        <SettingsCard flush>
          <SettingsRow label={from === current ? 'No requests this week' : 'No requests in this week'} description={first ? 'Choose another week to see its token counts.' : 'Counts show here a few minutes after a computer first uses the hub.'} />
        </SettingsCard>
      )}
      {week && week.rows.length > 0 && (
        <SettingsCard flush style={busy ? { opacity: 0.5 } : undefined}>
          <SettingsRow className="pc-row" label="Group tokens" description={own > 0 && `Includes ${requestCount(own)} from your own tools.`}>
            <Select variant="field" align="end" ariaLabel="Group tokens" value={by} options={[...GROUPINGS]} onChange={value => setBy(value as Grouping)} />
          </SettingsRow>
          <Table week={week} by={by} label={`Tokens ${GROUPINGS.find(({ value }) => value === by)!.label.toLowerCase()}, ${weekText(week.from, current)}`} />
          {lost > 0 && <SettingsRow label={notCounted(lost)} description={lost === 1 ? 'No token count arrived with this answer, so the totals leave it out.' : 'No token count arrived with these answers, so the totals leave them out.'} />}
        </SettingsCard>
      )}
    </SettingsSection>
  )
}
