import type { WorkspaceRecord } from '../workspace/index.ts'

export type Collection = 'issues' | 'documents' | 'projects'

export type Link = readonly [Collection, id: string]

type Rule = { links(value: unknown): readonly Link[]; without(value: unknown, isOpen: (link: Link) => boolean): unknown }

type DataOf<C extends Collection> = NonNullable<WorkspaceRecord<C>['data']>

const items = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isAddress = (value: string) => /^[a-z][a-z\d+.-]*:/i.test(value)

function each(linkOf: (item: unknown) => Link | null): Rule {
  const isKept = (item: unknown, isOpen: (link: Link) => boolean) => {
    const link = linkOf(item)
    return !link || isOpen(link)
  }
  return {
    links: value => items(value).flatMap(item => {
      const link = linkOf(item)
      return link ? [link] : []
    }),
    without: (value, isOpen) => items(value).filter(item => isKept(item, isOpen)),
  }
}

function one(collection: Collection): Rule {
  const links = (value: unknown): readonly Link[] => (typeof value === 'string' && value ? [[collection, value]] : [])
  return { links, without: (value, isOpen) => (links(value).every(isOpen) ? value : undefined) }
}

const own: Rule = { links: () => [], without: value => value }
const web: Rule = {
  links: () => [],
  without(value) {
    const { by, at } = (typeof value === 'object' && value !== null ? value : {}) as { by?: unknown; at?: unknown }
    return value && { by, at }
  },
}
const withheld = { links: () => [], without: () => undefined, isWithheld: true } satisfies Rule & { isWithheld: true }
const addresses = each(item => (typeof item === 'string' && !isAddress(item) ? ['documents', item] : null))
const blocks = each(item => {
  const { type, ref } = (typeof item === 'object' && item !== null ? item : {}) as { type?: unknown; ref?: unknown }
  if (typeof ref !== 'string') return null
  return type === 'issue' ? ['issues', ref] : type === 'doc' ? ['documents', ref] : null
})

const FIELDS = {
  issues: {
    id: own, team: own, title: own, description: own, status: own, priority: own, assignee: own, creator: own, labels: own, due: own, dueFull: own, dueSort: own, dueDate: own,
    subscribed: own, created: own, createdAt: own, changedAt: own, finishedAt: own, draft: own, reviewers: own, files: own, reactions: own, build: own, delegate: own, importedPrivate: own,
    declined: own, source: own, outside: own, web, agentWords: own,
    project: one('projects'), parent: one('issues'), document: one('documents'), links: addresses, drafts: withheld,
  },
  documents: {
    id: own, title: own, owner: own, kind: own, slides: own, design: own, autoTitle: own, pinned: own, draft: own, sample: own, outside: own, web, agentWords: own, visibility: own, team: own, access: own,
    template: own, fields: own, guidelines: own, createdBy: own, createdAt: own, creator: own, updatedAt: own, updatedBy: own, updated: own, group: own, touched: own, saved: own, editor: own,
    viewed: own, restoredAt: own, movedAt: own, revision: own, starred: own, unsubscribed: own, unlisted: own, pinnedToTeam: own, reminder: own, props: own, historyShow: own,
    body: blocks, project: one('projects'), issue: one('issues'), parent: one('documents'), copiedFor: each(item => (typeof item === 'string' ? ['issues', item] : null)),
    revisions: withheld, versions: withheld, usedBy: withheld,
  },
  projects: {
    id: own, name: own, team: own, health: own, priority: own, lead: own, target: own, status: own, creator: own, start: own, summary: own, description: own, members: own, labels: own, color: own,
    milestones: own, activity: own, files: own, repository: own, starred: own, unsubscribed: own, reminder: own, reviewLimit: own, factoryModules: own, outside: own, agentWords: own,
    descriptionBody: blocks, resources: addresses, issues: withheld, progress: withheld, counts: withheld, initiative: withheld,
  },
} satisfies { [C in Collection]: { [F in keyof Required<DataOf<C>>]: Rule } }

type Fields<C extends Collection> = (typeof FIELDS)[C]
type Withheld<C extends Collection> = { [F in keyof Fields<C>]: Fields<C>[F] extends { isWithheld: true } ? F : never }[keyof Fields<C>]

export type Shown<C extends Collection> = Omit<WorkspaceRecord<C>, 'data'> & { data: Omit<DataOf<C>, Withheld<C>> }

export function linksIn(collection: Collection, data: Readonly<Record<string, unknown>> | null): Link[] {
  return data ? Object.entries<Rule>(FIELDS[collection]).flatMap(([field, rule]) => [...rule.links(data[field])]) : []
}

export function shown<C extends Collection>(record: WorkspaceRecord<C>, isOpen: (link: Link) => boolean): Shown<C> {
  const data = record.data as Readonly<Record<string, unknown>>
  const left = Object.entries<Rule>(FIELDS[record.collection]).map(([field, rule]) => [field, field in data ? rule.without(data[field], isOpen) : undefined] as const)
  return { ...record, data: Object.fromEntries(left.filter(([, value]) => value !== undefined)) as unknown as Shown<C>['data'] }
}
