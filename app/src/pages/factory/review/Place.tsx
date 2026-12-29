import { createContext, use, useState } from 'react'
import type { SaidPlace } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { FilePath, RenamedFrom, shortPath, VisibleText } from './changes/parts.tsx'
import { visibleText } from './changes/parse.ts'
import { besideFile } from './said.ts'

export const ShowFile = createContext<(path: string) => void>(() => {})
export const ChangedPaths = createContext<ReadonlySet<string>>(new Set())
export const OldNames = createContext<ReadonlyMap<string, string>>(new Map())

const AT_ONCE = 3

export function PathLink({ path }: { path: string }) {
  const show = use(ShowFile)
  const from = use(OldNames).get(path)
  const title = [...(from ? [from] : []), path].map(name => visibleText(shortPath(name))).join(' → ')
  return <Button kind="ghost" size="sm" className="fac-rv-path" title={title} onClick={() => show(path)}>{from && <RenamedFrom path={from} />}<FilePath path={path} /></Button>
}

export function Place({ place }: { place: SaidPlace }) {
  const changed = use(ChangedPaths).has(place.path)
  const beside = besideFile(place)
  return (
    <span className="fac-rv-place">
      {changed ? <PathLink path={place.path} /> : <span className="fac-rv-path is-text"><FilePath path={place.path} /></span>}
      {!changed && <span data-found={place.found}>{place.found ? 'not changed' : 'not found'}</span>}
      {beside && <span><VisibleText text={beside} /></span>}
    </span>
  )
}

export function Places({ places }: { places: readonly SaidPlace[] }) {
  const [all, setAll] = useState(false)
  const more = places.length - AT_ONCE
  return (
    <div className="fac-rv-places">
      {(all ? places : places.slice(0, AT_ONCE)).map((place, i) => <Place key={i} place={place} />)}
      {more > 0 && <Button kind="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${more} more`}</Button>}
    </div>
  )
}
