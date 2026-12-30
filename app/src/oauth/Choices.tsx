import { useId, useState, type ReactNode } from 'react'
import { Checkbox, choices, findsIn, Input, SettingsCard, SettingsRow, Text } from '../design-system/signin.ts'

export type Place = { id: string; name: string }
type Option<Id extends string> = { id: Id; label: string; note: string; disabled?: boolean }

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
    <section className="consent-choice" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      {lead && <Text as="p" size="sm" weight="regular" tone="muted" id={id + 'lead'}>{lead}</Text>}
      <SettingsCard flush role="radiogroup" aria-labelledby={id} aria-describedby={lead ? id + 'lead' : undefined} onKeyDown={group.onKeyDown}>
        {options.map(option => {
          const { disabled = false, ...props } = group.propsFor(option)
          return (
            <SettingsRow key={option.id} {...props} disabled={disabled} role="radio" aria-checked={option.id === value}
              aria-label={option.label} aria-describedby={id + option.id} label={<bdi>{option.label}</bdi>}
              description={<span id={id + option.id}>{option.note}</span>} control={<span className="consent-dot" aria-hidden="true" />} />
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
  chosen: 'all' | readonly string[]
  onChange: (chosen: 'all' | readonly string[]) => void
  all: { label: string; note: string }
  some: { label: string; note: string }
  none?: string
  isLoading: boolean
}

export function Places({ label, noun, places, chosen, onChange, all, some, none, isLoading }: PlacesProps) {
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
        <div className="consent-list" role="group" aria-label={`Chosen ${PLURAL[noun]}`}>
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
