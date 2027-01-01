import type { Reader } from './index.ts'
import { personCollections, personSql } from './policy.ts'

type Row = { collection: string; id: string }
type Person = Reader['person']

const MARK = '\u001f'

const VALUES = 'storeValues'
const OWN_VALUES: readonly string[] = ['settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred']
const OWN_KINDS: readonly string[] = ['homeDocumentViews', 'drafts', 'inbox']

export const isOwnKind = ({ collection, id }: Row) => (collection === 'storeOrder' && id === 'inbox') || OWN_KINDS.includes(collection) || (collection === VALUES && OWN_VALUES.includes(id))
export const holdsOwnKinds = (collection: string) => collection === 'storeOrder' || collection === VALUES || OWN_KINDS.includes(collection)
export const ownId = (id: string, person: Person) => `${id}${MARK}${person}`
export const isMarked = (id: string) => id.includes(MARK)
export const withOwn = (ids: readonly string[], person: Person) => ids.filter(id => !isMarked(id)).flatMap(id => [id, ownId(id, person)])

export function plainId<R extends Row>(row: R): R {
  const at = row.id.indexOf(MARK)
  return at < 0 ? row : { ...row, id: row.id.slice(0, at) }
}

export const isOwn = (row: Row, person: Person, use: 'write' | 'read' = 'write') => (use === 'write' || row.collection !== 'inbox') && holdsOwnKinds(row.collection) && row.id.endsWith(`${MARK}${person}`) && isOwnKind(plainId(row))

export function rowsSql(params: unknown[], person: Person | undefined, source: 'records' | 'changes' = 'records'): string {
  if (!person) return ' and position(chr(31) in id) = 0'
  const [kinds, reader] = [params.push(personCollections), params.push(person)]
  const retracted = source === 'changes' ? ` and (collection <> 'computers' or position(chr(31) in id) = 0 or op = 'delete' or exists (
    select from workspace_records r where r.account_id = workspace_changes.account_id and r.collection = workspace_changes.collection
      and r.id = workspace_changes.id and not r.deleted
  ))` : ''
  return ` and ${personSql(kinds, reader)} and (person is null or person = $${reader} or collection = any($${kinds}::text[]))${retracted}`
}

type Data = Record<string, unknown>
const fields = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}

export function sharedSettings(data: Data | null | undefined) {
  const value = fields(data?.['value'])
  const features = { ...fields(value['features']) }
  if (features['factory']) {
    const { accountsOnSeen: _seen, ...factory } = fields(features['factory'])
    if (Object.keys(factory).length) features['factory'] = factory
    else delete features['factory']
  }
  const enabled = fields(value['agent'])['enabled']
  const workspace = { fiscalMonth: 'January', timeZone: '', region: '', ...fields(value['workspace']) }
  return { workspace, features, enabled: typeof enabled === 'boolean' ? enabled : true }
}

export function ownSettings(data: Data, shared: ReturnType<typeof sharedSettings>) {
  const { username, preferences, notifications, features } = fields(data['value'])
  const seen = fields(fields(features)['factory'])['accountsOnSeen']
  const copy = { ...shared.features }
  if (typeof seen === 'boolean') copy['factory'] = { ...fields(copy['factory']), accountsOnSeen: seen }
  return { value: {
    username, preferences, notifications, workspace: shared.workspace, features: copy,
    agent: { enabled: shared.enabled, assigners: 'Team members', feedback: false, approver: 'Issue owner', teams: [], sources: 'Linked only', sendThrough: 'Drafts only', draftsUsed: 0 },
    security: { emailCode: true, google: true, domains: [], invite: 'Admins', session: '30 days' },
    billing: { plan: 'Free', paymentMethod: 'No card on file', billingEmail: '', renews: '' },
  } }
}
