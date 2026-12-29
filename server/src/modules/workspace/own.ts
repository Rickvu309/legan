import type { Reader } from './index.ts'
import { personCollections, personSql, readsFor } from './policy.ts'

type Row = { collection: string; id: string }
type Person = Reader['person']

const MARK = '\u001f'

const VALUES = 'storeValues'
const OWN_VALUES: readonly string[] = ['settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred']
const OWN_KINDS: readonly string[] = ['homeDocumentViews', 'drafts']

export const isOwnKind = ({ collection, id }: Row) => OWN_KINDS.includes(collection) || (collection === VALUES && OWN_VALUES.includes(id))
export const holdsOwnKinds = (collection: string) => collection === VALUES || OWN_KINDS.includes(collection)
export const ownId = (id: string, person: Person) => `${id}${MARK}${person}`
export const isMarked = (id: string) => id.includes(MARK)
export const withOwn = (ids: readonly string[], person: Person) => ids.filter(id => !isMarked(id)).flatMap(id => [id, ownId(id, person)])

export function plainId<R extends Row>(row: R): R {
  const at = row.id.indexOf(MARK)
  return at < 0 ? row : { ...row, id: row.id.slice(0, at) }
}

export const isOwn = ({ collection, id }: Row, person: Person) => readsFor(collection) === 'owner' && id.endsWith(`${MARK}${person}`)

export function rowsSql(params: unknown[], person: Person | undefined): string {
  if (!person) return ' and position(chr(31) in id) = 0'
  const [kinds, reader] = [params.push(personCollections), params.push(person)]
  return ` and ${personSql(kinds, reader)} and (person is null or person = $${reader} or collection = any($${kinds}::text[]))`
}
