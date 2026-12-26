import { useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { CommandMenu as Palette, LeganLogo, Tabs, Text, keepFound } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { actions } from '../../shell/actions.ts'
import { askInAgents } from './AgentPanel.tsx'
import { highlightParts } from './match.ts'
import { hitWords, searchElsewhere, searchProject, several, type Finding, type FoundRecord } from './records.ts'

type CommandItem = NonNullable<ComponentProps<typeof Palette>['items']>[number]

const ALL = 'All'
const RECENT = 5
const DRAWN = 50

const asked = new Map<string, string[]>()

const Marked = ({ text, words }: { text: string; words: string }) => <>{highlightParts(text, words).map((part, i): ReactNode => part.hit ? <mark key={i}>{part.t}</mark> : part.t)}</>

const later = (item: CommandItem): CommandItem => ({ ...item, onSelect: item.onSelect && (() => setTimeout(item.onSelect!, 0)), children: item.children?.map(later) })

export function ProjectSearch({ found, onClose }: { found: Finding; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState(ALL)
  const { records, recent, commands, results } = found
  const project = found.project ?? ''
  const here = useMemo(() => records.filter(one => !project || one.project === project), [records, project])
  const kinds = useMemo(() => [ALL, ...new Set(here.map(one => one.kind))], [here])
  const items = useMemo(() => {
    const words = query.trim()
    const kind = scope === ALL ? null : scope
    const about = (record: FoundRecord) => [record.key, !kind && record.kind, record.words(), record.project !== project && record.place].filter(Boolean).join(', ')
    const remember = () => {
      if (words) asked.set(project, [words, ...(asked.get(project) ?? []).filter(one => one !== words)].slice(0, RECENT))
    }
    const open = (record: FoundRecord) => () => {
      remember()
      navigate(record.to)
    }
    if (words) {
      const more = results && searchElsewhere(found, words).length
      const matches = searchProject(found, words, kind)
      const hits = keepFound(matches.slice(0, DRAWN).map(({ record, line }): CommandItem => ({
        id: record.to, group: 'Matches', label: record.title, keywords: hitWords({ record, line }), icon: record.icon, onSelect: open(record),
        content: <span className="cmdm-label has-lines"><Marked text={record.title} words={words} /><Text tone="muted">{about(record)}</Text>{line && <small><Marked text={line} words={words} /></small>}</span>,
      })), words)
      const all: CommandItem[] = results && (hits.length || more) ? [{
        id: 'results', group: 'Search', keywords: [words], icon: 'search', onSelect: () => { remember(); navigate(results(words, kind)) },
        label: hits.length ? matches.length > DRAWN ? `See all ${matches.length.toLocaleString('en-US')} results for “${words}”` : `See all results for “${words}”` : `See ${more} in other projects`,
      }] : []
      const offers: CommandItem[] = hits.length ? [] : [
        ...(kind ? [{ id: 'every-kind', label: `Search every kind for “${words}”`, icon: 'search', fillSearch: query, onSelect: () => setScope(ALL) }] : []),
        { id: 'ask-words', label: `Ask Legan about “${words}”`, iconNode: <span aria-hidden="true"><LeganLogo size={14} /></span>, onSelect: () => { remember(); askInAgents(words) } },
      ].map(offer => ({ ...offer, group: kind ? `Nothing matches in ${several(kind)}` : project ? 'No records match in this project' : 'No records match', keywords: [words] }))
      return (kind ? [...hits, ...offers, ...all] : [...hits, ...all, ...commands, ...offers]).map(later)
    }
    const ofKind = here.filter(one => !kind || one.kind === kind)
    const opened = recent.flatMap(id => ofKind.find(one => one.id === id) ?? [])
    const shown = opened.length ? opened : ofKind.toSorted((a, b) => b.updated.localeCompare(a.updated))
    return [
      ...(kind ? [] : (asked.get(project) ?? []).map((label): CommandItem => ({ id: `asked:${label}`, label, icon: 'clock', group: 'Recent searches', fillSearch: label }))),
      ...shown.slice(0, RECENT).map((record): CommandItem => ({ id: record.to, label: record.title, icon: record.icon, group: opened.length ? 'Recently opened' : 'Recently updated', onSelect: open(record) })),
      ...(kind ? [] : [...commands, { id: 'ask', group: 'Legan', label: 'Ask Legan…', iconNode: <LeganLogo size={14} />, onSelect: () => actions.askLegan?.() }]),
    ].map(later)
  }, [found, here, project, recent, commands, results, query, scope])
  return (
    <Palette open onClose={onClose} items={items} onQueryChange={setQuery} placeholder="Find a record or command…" emptyText={project ? 'Nothing matches in this project' : 'Nothing matches'} label={project ? 'Search this project' : 'Search the Factory'}
      toolbar={kinds.length > 2 && <Tabs className="cmdm-scopes" variant="line" label="Search in" tabs={kinds.map(one => ({ id: one, label: one === ALL ? one : several(one) }))} value={scope} onChange={setScope} />} />
  )
}
