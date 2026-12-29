import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button, Collection, EmptyState, Icon, IconButton, Input, keepFound } from '../../design-system/index.ts'
import { may } from '../../lib/rights/rights.ts'
import { getRoute, hrefTo, navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { askInAgents } from './AgentPanel.tsx'
import { highlightParts } from './match.ts'
import { hitWords, searchElsewhere, searchProject, several, type ProjectHit } from './records.ts'

const ALL = 'all'
const PAUSE = 150
const RECENT = 12
const DRAWN = 100

const Marked = ({ text, words }: { text: string; words: string }) => <>{highlightParts(text, words).map((part, i) => part.hit ? <mark key={i}>{part.t}</mark> : part.t)}</>

export function ProjectResults({ project, query }: { project: string; query: { q?: string; type?: string } }) {
  const state = useStore(s => s)
  const path = getRoute().path
  const found = useMemo(() => actions.finding?.(state, path) ?? null, [state, path])
  const name = state.projects.find(one => one.id === project)?.name ?? ''
  const asked = (query.q ?? '').trim()
  const [text, setText] = useState(asked)
  const term = asked
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const typed = text.trim()

  const here = useMemo(() => found && term ? searchProject(found, term, null, Infinity) : [], [found, term])
  const elsewhere = useMemo(() => found && term ? searchElsewhere(found, term) : [], [found, term])
  const kinds = useMemo(() => [...new Set((found?.records ?? []).filter(one => one.project === project).map(one => one.kind))], [found, project])
  const kind = kinds.includes(query.type ?? '') ? query.type! : ALL
  const ofKind = (hits: ProjectHit[]) => kind === ALL ? hits : hits.filter(hit => hit.record.kind === kind)
  const recent = useMemo((): ProjectHit[] => (found?.records ?? []).filter(one => one.project === project)
    .toSorted((a, b) => b.updated.localeCompare(a.updated)).map(record => ({ record, line: null })), [found, project])
  const groups = (term
    ? [{ label: '', hits: ofKind(here) }, { label: 'In other projects', hits: ofKind(elsewhere) }]
    : [{ label: 'Recently updated', hits: ofKind(recent).slice(0, RECENT) }]).filter(group => group.hits.length)
  const all = groups.flatMap(group => group.hits)
  const [drawn, setDrawn] = useState(DRAWN)
  const rows = keepFound(all.slice(0, drawn).map(hit => ({ ...hit, label: hit.record.title, keywords: hitWords(hit) })), term)
  const count = (of: string) => {
    if (!term) return {}
    const found = here.filter(hit => of === ALL || hit.record.kind === of).length
    return { count: found, quiet: !found }
  }

  const show = (q: string, type: string, replace = true) => navigate(found?.results?.(q, type === ALL ? null : type) ?? path, { replace })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const type = (value: string) => {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => show(value.trim(), kind), value.trim() ? PAUSE : 0)
  }
  useEffect(() => { setText(now => now.trim() === asked ? now : asked) }, [asked])
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { setActive(-1); setDrawn(DRAWN) }, [term, kind])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.as-s-row.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step) {
      event.preventDefault()
      setActive(at => Math.max(0, Math.min(rows.length - 1, at + step)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const hit = rows[active] ?? rows.find(row => row.starts)
      if (hit && typed === term) navigate(hit.record.to)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }
  const clear = () => {
    type('')
    input.current?.focus()
  }
  const inAll = here.length + elsewhere.length
  let index = -1
  return (
    <Collection className="as-search as-project" label="Search in" value={kind} onChange={next => show(term, next)} resultsRef={list}
      tabs={[{ id: ALL, label: 'All', ...count(ALL) }, ...kinds.map(one => ({ id: one, label: several(one), ...count(one) }))]}
      title={<>
        <Icon name="asSearch14" />
        <Input bare ref={input} value={text} placeholder={`Search ${name}`} aria-label={`Search ${name}`} role="combobox" aria-expanded={rows.length > 0} aria-autocomplete="list"
          aria-controls={rows.length ? id : undefined} aria-activedescendant={rows[active] ? `${id}-${active}` : undefined} onChange={event => type(event.target.value)} onKeyDown={onKey} />
        {text && <IconButton icon="close" label="Clear search" onClick={clear} />}
      </>}>
      <p className="sr-only" role="status">{term && typed === term ? `${all.length} ${all.length === 1 ? 'result' : 'results'}` : ''}</p>
      <div className="as-s-body">
        {!rows.length && (term
          ? <EmptyState variant="inline" title={`Nothing matches “${term}”`} text={inAll ? undefined : 'Check the spelling or try fewer words.'}
              action={<>
                {inAll > 0 && <Button size="sm" onClick={() => show(term, ALL)}>{`Show ${inAll} of every kind`}</Button>}
                <Button size="sm" onClick={() => askInAgents(term)}>Ask Legan about it</Button>
              </>} />
          : <EmptyState variant="inline" title="Nothing to search yet" text={may('feedback', 'change', state) ? 'Requirements, blueprints, work orders, tests and feedback show here.' : 'Requirements, blueprints, work orders and tests show here.'} />)}
        {rows.length > 0 && (
          <div id={id} role="listbox" aria-label={term ? 'Search results' : 'Recently updated'}>
            {groups.map(({ label, hits }, i) => ({ label, hits: hits.slice(0, Math.max(0, drawn - groups.slice(0, i).reduce((sum, one) => sum + one.hits.length, 0))) })).filter(group => group.hits.length).map(({ label, hits }) => (
              <div key={label} role="group" aria-label={label || name}>
                {label && <div className="as-s-head" aria-hidden="true">{label}</div>}
                {hits.map(({ record, line }) => {
                  const at = ++index
                  return (
                    <a key={record.id} id={`${id}-${at}`} role="option" aria-selected={at === active} tabIndex={-1} href={hrefTo(record.to)}
                      className={['as-s-row', line && 'has-match', at === active && 'active'].filter(Boolean).join(' ')} onMouseMove={() => { if (at !== active) setActive(at) }}>
                      <span className="as-s-kind">{record.kind}</span>
                      <span className="as-s-icon"><Icon name={record.icon} /></span>
                      <span className="as-s-main">
                        <span className="as-s-title">
                          <span className="as-s-name"><Marked text={record.title} words={term} /></span>
                          <span className="as-s-ctx excerpt"><span className="as-s-ctx-text">{[record.key, record.words(), record.project !== project && record.place].filter(Boolean).join(', ')}</span></span>
                        </span>
                        {line && <span className="as-s-match"><Marked text={line} words={term} /></span>}
                      </span>
                      <span className="as-s-time">{record.when()}</span>
                    </a>
                  )
                })}
              </div>
            ))}
          </div>
        )}
        {all.length > rows.length && <Button kind="ghost" size="sm" className="as-s-more" onClick={() => setDrawn(drawn + DRAWN)}>{`Show ${Math.min(DRAWN, all.length - rows.length)} more of ${all.length.toLocaleString('en-US')}`}</Button>}
      </div>
    </Collection>
  )
}
