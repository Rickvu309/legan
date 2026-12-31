import type { Level } from '../grants/index.ts'
import { OUTSIDE, printed, printedName, shownFact, type Name } from './kinds/facts.ts'
import { oneLine } from './names.ts'
import { mayUse } from './scope.ts'
import type { AgentTool, ReadTool, ToolParts } from './types.ts'

const MOST = { projects: 50, repositories: 50, computers: 20, ofComputer: 10 }
const LONGEST = 80

const LEVELS: Record<Level, string> = {
  read: 'Read only',
  suggest: 'Read and suggest',
  act: 'Read, suggest and act',
  full: 'Full control',
}

const PLAIN_ADDRESS = /^[\w.~:-]+(?:\/[\w.~-]+)*$/

const outsideName = (name: string): Name => ({ name: oneLine(name, LONGEST), outside: true })

const repositoryOf = (key: string) => (PLAIN_ADDRESS.test(key) ? { own: key } : oneLine(key))

function lineOf(names: readonly string[], total: number): string {
  if (!total) return 'none'
  return names.join(', ') + (total > names.length ? ` and ${total - names.length} more` : '')
}

export function status({ platform: { config, db }, records, identity, machines, factory }: Pick<ToolParts, 'platform' | 'records' | 'identity' | 'machines' | 'factory'>): readonly AgentTool[] {
  const tool: ReadTool = {
    name: 'status',
    title: 'Show this connection',
    words: `Says who and which workspace this connection works for, what it may do and in which projects and repositories, whether the Factory is on and may build, and which computers are online. Call it first. ${OUTSIDE}`,
    app: 'office',
    level: 'read',
    writes: false,
    input: {},
    async use(_asked, { actor, scopeIn }) {
      const { workspace, person } = actor
      const account = await identity.account(person)
      const workspaces = await identity.workspacesOf(person)
      const now = await db.tx(async tx => {
        const scope = await scopeIn(tx)
        const projects = await scope.list('projects', { fields: ['name', 'outside', 'source'] })
        const computers = await machines.list(workspace, tx)
        return { grant: scope.grant, projects, computers, factory: await identity.opensOwn(tx, actor) ? await factory.read.access(tx, actor) : null }
      })
      const { level, repositories } = now.grant
      const isOpen = (key: string) => mayUse(now.grant, key)
      const place = outsideName(workspaces.find(({ id }) => id === workspace)?.name ?? '')
      const projects = now.projects.slice(0, MOST.projects).map(({ id, data }) => ({ id, name: oneLine(data?.name || 'Untitled', LONGEST), outside: records.isOutside(data ?? {}) }))
      const areAll = now.grant.projects === 'all'
      const chosen = repositories === 'all' ? [] : repositories
      const named = chosen.slice(0, MOST.repositories).map(repositoryOf)
      const own = now.computers.filter(({ owner }) => owner === person).toSorted((a, b) => Number(b.status === 'online') - Number(a.status === 'online'))
      const online = own.filter(one => one.status === 'online').length
      const computers = own.slice(0, MOST.computers).map(({ name: called, status: state, pausedAt, repos }) => {
        const open = (repos ?? []).map(({ key }) => key).filter(isOpen)
        return { ...outsideName(called), online: state === 'online', paused: pausedAt !== null, repositories: { total: open.length, named: open.slice(0, MOST.ofComputer).map(repositoryOf) } }
      })
      const inFactory = now.factory && { on: now.factory.enabled, mayBuild: now.factory.enabled && now.factory.mayBuild }
      const lines = [
        `Person: ${account?.email ?? ''}`,
        `Workspace: ${printedName(place)}`,
        `Level: ${LEVELS[level]}`,
        `Projects: ${areAll ? 'all' : 'only the chosen ones'}, ${now.projects.length} now`,
        `Repositories: ${repositories === 'all' ? 'all' : `only the chosen ones, ${chosen.length}`}`,
        `Factory: ${!inFactory ? 'not for this connection, only for one of the workspace’s Owner' : !inFactory.on ? 'off' : inFactory.mayBuild ? 'on, building is open' : 'on, building isn’t open for this account yet'}`,
        `Computers: ${own.length}, ${online} online`,
        `Legan ${config.version}`,
        '',
        `Project names: ${lineOf(projects.map(one => printedName(one)), now.projects.length)}`,
        ...(repositories === 'all' ? [] : [`Repository names: ${lineOf(named.map(printed), chosen.length)}`]),
        ...computers.map(one => `Computer ${printedName(one)}: ${one.online ? 'online' : 'offline'}${one.paused ? ', paused' : ''}. Repositories: ${lineOf(one.repositories.named.map(printed), one.repositories.total)}`),
      ]
      return {
        text: lines.join('\n'),
        data: {
          person: account?.email ?? null,
          workspace: { id: workspace, ...place },
          level,
          projects: { all: areAll, total: now.projects.length, named: projects },
          repositories: { all: repositories === 'all', total: chosen.length, named: named.map(shownFact) },
          factory: inFactory,
          computers: { total: own.length, online, named: computers.map(one => ({ ...one, repositories: { ...one.repositories, named: one.repositories.named.map(shownFact) } })) },
          version: config.version,
        },
      }
    },
  }
  return [tool]
}
