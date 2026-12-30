import { useId, useMemo, useState, type ReactNode } from 'react'
import { Checkbox, choices, findsIn, Input, SettingsCard, SettingsRow, Text } from '../../design-system/signin.ts'
import './agentChoices.css'

type Level = 'read' | 'suggest' | 'act' | 'full'
type Chosen = 'all' | readonly string[]
type Place = { id: string; name: string }
type Option<Id extends string> = { id: Id; label: string; note: string; disabled?: boolean }

export const LEVELS: readonly { id: Level; label: string; note: string }[] = [
  { id: 'read', label: 'Read', note: 'Finds and reads your work. Changes nothing.' },
  { id: 'suggest', label: 'Suggest', note: 'Everything in Read. Also comments, adds issues to triage and suggests changes in Factory.' },
  { id: 'act', label: 'Act', note: 'Everything in Suggest. Also creates and changes issues, projects, documents and Factory records, runs agents and builds.' },
  { id: 'full', label: 'Full control', note: 'Everything in Act. Also approves blueprints, reviews work, delivers pull requests and deletes things you can restore.' },
]

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const sorted = (places: readonly Place[]): Place[] => places.toSorted((a, b) => byName.compare(a.name, b.name))

const SEARCH_FROM = 9
const PLURAL = { project: 'projects', repository: 'repositories' }

type ChoicesProps<Id extends string> = {
  label: string
  lead?: ReactNode
  options: readonly Option<Id>[]
  value: Id | null
  onChange: (id: Id) => void
  children?: ReactNode
}

export function Choices<Id extends string>({ label, lead, options, value, onChange, children }: ChoicesProps<Id>) {
  const id = useId()
  const group = choices(options, value ?? undefined, next => onChange(next as Id), true)
  return (
    <section className="agent-choice" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      {lead && <Text as="p" size="sm" weight="regular" tone="muted" id={id + 'lead'}>{lead}</Text>}
      <SettingsCard flush role="radiogroup" aria-labelledby={id} aria-describedby={lead ? id + 'lead' : undefined} onKeyDown={group.onKeyDown}>
        {options.map(option => {
          const { disabled = false, ...props } = group.propsFor(option)
          return (
            <SettingsRow key={option.id} {...props} disabled={disabled} role="radio" aria-checked={option.id === value}
              aria-label={option.label} aria-describedby={id + option.id} label={<bdi>{option.label}</bdi>}
              description={<span id={id + option.id}>{option.note}</span>} control={<span className="agent-dot" aria-hidden="true" />} />
          )
        })}
      </SettingsCard>
      {children}
    </section>
  )
}

type PlacesProps = {
  label: string
  noun: keyof typeof PLURAL
  places: readonly Place[]
  chosen: Chosen
  onChange: (chosen: Chosen) => void
  all: { label: string; note: string }
  some: { label: string; note: string }
  none?: string
  isLoading: boolean
}

function Places({ label, noun, places, chosen, onChange, all, some, none, isLoading }: PlacesProps) {
  const id = useId()
  const [search, setSearch] = useState('')
  const isAll = chosen === 'all'
  const found = search.trim() ? places.filter(findsBy(search.trim())) : places
  const toggle = (place: string) => {
    if (!isAll) onChange(chosen.includes(place) ? chosen.filter(one => one !== place) : [...chosen, place])
  }
  return (
    <Choices label={label} value={isAll ? 'all' : 'some'} onChange={next => { if ((next === 'all') !== isAll) onChange(next === 'all' ? 'all' : []) }}
      options={[{ id: 'all', ...all }, { id: 'some', ...some, disabled: !places.length && !none && !isLoading }]}>
      {!isAll && places.length >= SEARCH_FROM && <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={`Search ${PLURAL[noun]}`} aria-label={`Search ${PLURAL[noun]}`} />}
      {!isAll && places.length > 0 && (
        <div className="agent-list" role="group" aria-label={`Chosen ${PLURAL[noun]}`}>
          <SettingsCard flush>
            {found.map((place, n) => (
              <SettingsRow key={place.id} size="sm" htmlFor={`${id}${n}`} label={<bdi>{place.name}</bdi>}
                control={<Checkbox id={`${id}${n}`} checked={chosen.includes(place.id)} onChange={() => toggle(place.id)} />} />
            ))}
            {!found.length && <SettingsRow size="sm" label={`No ${PLURAL[noun]} match “${search.trim()}”`} />}
          </SettingsCard>
        </div>
      )}
      <Text as="p" size="sm" weight="regular" tone="muted" role="status">{isAll ? '' : isLoading ? `Loading ${PLURAL[noun]}…` : chosen.length || !none ? `${chosen.length} of ${places.length} chosen` : none}</Text>
    </Choices>
  )
}

function findsBy(search: string): (place: Place) => boolean {
  const finds = findsIn(search)
  return ({ name }) => finds(name)
}

type AgentChoicesProps = {
  lead?: ReactNode
  level: Level | null
  projects: Chosen
  repositories: Chosen
  places: { projects: readonly Place[]; repositories: readonly Place[] }
  isLoading?: boolean
  onLevel: (level: Level) => void
  onProjects: (chosen: Chosen) => void
  onRepositories: (chosen: Chosen) => void
}

export function AgentChoices({ lead, level, projects, repositories, places, isLoading = false, onLevel, onProjects, onRepositories }: AgentChoicesProps) {
  const known = useMemo(() => ({ projects: sorted(places.projects), repositories: sorted(places.repositories) }), [places])
  return (
    <>
      <Choices label="What the app may do" options={LEVELS} value={level} onChange={onLevel} lead={lead}>
        <Text as="p" size="sm" weight="regular" tone="muted">At no level can it merge, manage members, see passwords or keys, or delete for good.</Text>
      </Choices>
      <Places label="Projects" noun="project" isLoading={isLoading} places={known.projects} chosen={projects} onChange={onProjects}
        all={{ label: 'All projects', note: 'Also projects added later.' }}
        some={{ label: 'Only chosen projects', note: known.projects.length || isLoading ? 'It can’t see or change anything in other projects.' : 'This workspace has no projects yet.' }} />
      <Places label="Repositories" noun="repository" isLoading={isLoading} places={known.repositories} chosen={repositories} onChange={onRepositories}
        all={{ label: 'All repositories', note: 'Also repositories added later.' }}
        some={{ label: 'Only chosen repositories', note: 'It can’t build in other repositories.' }}
        none={known.repositories.length ? 'Building needs a repository. With none chosen, this app can’t build.' : 'No repositories yet. Building needs one, so this app can’t build.'} />
    </>
  )
}
