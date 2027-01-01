import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, DataTable, Select, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { getState } from '../../lib/store.ts'
import { countsLater } from './countsLater.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { beganText, countText, figure, noneText, requestCount, tokenTable, weekText, weeksSince, type Choice, type Grouping, type TokenRow, type Week, type Words } from './hubTokens.ts'
import { jobWeek } from './jobTokens.ts'
import './hub.css'

type Answer = { from: string; tries: number; week: Week | null; error: string | null }

export type WeekRead = { answer: Answer | null; busy: boolean; again: () => void }

const READ = {
  usage: (id: string, from: string): Promise<Week | null> => hubCalls.usage(id, from),
  used: (id: string, from: string): Promise<Week | null> => hubCalls.used(id, from),
  jobs: async (_id: string, from: string): Promise<Week | null> => {
    const week = await hubCalls.jobs(from)
    return week && jobWeek(week, getState().computers ?? [])
  },
}

type Call = keyof typeof READ

export function useHubWeek(id: string, from: string | null, call: Call = 'usage', newest = ''): WeekRead {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (from === null) return
    let here = true
    const put = (week: Week | null, error: string | null) => { if (here) setAnswer({ from, tries, week, error }) }
    READ[call](id, from).then(week => put(week, null), (error: unknown) => put(null, failedText(error, 'Legan couldn’t load the token counts. Try again.')))
    return () => { here = false }
  }, [id, from, call, newest, tries])
  return { answer, busy: answer?.from !== from || answer?.tries !== tries, again: () => setTries(n => n + 1) }
}

export function useCountsAfter(newest: string): number {
  const [asks, setAsks] = useState(0)
  const seen = useRef(newest)
  const later = useRef<ReturnType<typeof countsLater> | null>(null)
  useEffect(() => {
    if (seen.current === newest) return
    seen.current = newest
    later.current ??= countsLater(() => setAsks(n => n + 1), hubCalls.countsAfterMs)
    later.current.used()
  }, [newest])
  useEffect(() => () => {
    later.current?.stop()
    later.current = null
  }, [])
  return asks
}

const NUMBERS = [
  { key: 'total', label: 'Total', width: '19%' },
  { key: 'fresh', label: 'New input', width: '12%' },
  { key: 'cached', label: 'Cached input', width: '19%' },
  { key: 'written', label: 'Saved to cache', width: '16%' },
  { key: 'output', label: 'Output', width: '12%' },
] as const

const notCounted = (n: number, unit: Words['unit']): string => `${countText(n, unit)} not counted`

const Name = ({ row, strong, unit }: { row: TokenRow; strong: boolean; unit: Words['unit'] }) => (
  <span className="pc-line" style={{ whiteSpace: 'normal', paddingBlock: 'var(--space-2)' }}>
    {strong ? <strong>{row.name}</strong> : row.name}
    {!strong && row.notCounted > 0 && <span className="setlist-note" style={{ display: 'block' }}>{notCounted(row.notCounted, unit)}</span>}
  </span>
)

function Table({ week, by, column, label, unit }: { week: Week; by: Grouping; column: string; label: string; unit: Words['unit'] }) {
  const { rows, week: all } = tokenTable(week, by)
  const cell = (row: TokenRow, key: typeof NUMBERS[number]['key']): ReactNode => {
    if (!row.numbers) return <><span aria-hidden="true">–</span><span className="sr-only">Not counted</span></>
    const text = figure(row.numbers[key])
    return row === all ? <strong>{text}</strong> : text
  }
  return (
    <DataTable className="hub-tokens" label={label} stackOnNarrow rows={rows.length > 1 ? [...rows, all] : rows} columns={[
      { key: 'name', label: column, render: row => <Name row={row} strong={row === all} unit={unit} /> },
      ...NUMBERS.map(({ key, label: words, width }) => ({ key, label: words, width, align: 'right' as const, render: (row: TokenRow) => cell(row, key) })),
    ]} />
  )
}

type TokensProps = { id: string; call?: Call; groupings: readonly Choice[]; words: Words; current: string; now: WeekRead; newest?: string; description: ReactNode }

export function Tokens({ id, call = 'usage', groupings, words, current, now, newest, description }: TokensProps) {
  const [from, setFrom] = useState(current)
  const [by, setBy] = useState<Grouping>('day')
  const other = useHubWeek(id, from === current ? null : from, call, newest)
  const { busy, again } = from === current ? now : other
  const answer = from === current ? now.answer : other.answer ?? now.answer
  if (now.answer && !now.answer.week && !now.answer.error) return null
  const first = now.answer?.week?.first ?? null
  const weeks = weeksSince(first, current)
  const week = answer?.week
  const lost = week?.rows.reduce((sum, row) => sum + row.notCounted, 0) ?? 0
  const own = week ? tokenTable(week, 'tool').ownTools : 0
  const began = week && call === 'jobs' ? beganText(week) : null
  const { unit, never } = words
  const { label, column } = groupings.find(({ value }) => value === by)!
  return (
    <SettingsSection className="s-section" data-part="tokens" title="Tokens" aria-busy={busy} description={description}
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
          <SettingsRow {...(first ? { label: noneText(unit, from, current), description: weeks.length > 1 && 'Choose another week to see its token counts.' } : never)} />
        </SettingsCard>
      )}
      {week && week.rows.length > 0 && (
        <SettingsCard flush style={busy ? { opacity: 0.5 } : undefined}>
          <SettingsRow className="pc-row" label="Group tokens" description={own > 0 && `Includes ${requestCount(own)} from your own tools.`}>
            <Select variant="field" align="end" ariaLabel="Group tokens" value={by} options={[...groupings]} onChange={value => setBy(value as Grouping)} />
          </SettingsRow>
          <Table week={week} by={by} column={column} unit={unit} label={`Tokens ${label.toLowerCase()}, ${weekText(week.from, current)}`} />
          {lost > 0 && <SettingsRow label={notCounted(lost, unit)} description={`${words.lost(lost)}, so the totals leave ${lost === 1 ? 'it' : 'them'} out.`} />}
          {began && <SettingsRow label={began} description="Earlier jobs aren’t in these numbers." />}
          <SettingsRow label="What the numbers mean" description="Cached input is text the AI had already read. Saved to cache is text it keeps to read again. Most of a total is often cached input." />
        </SettingsCard>
      )}
    </SettingsSection>
  )
}
