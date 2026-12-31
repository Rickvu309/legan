import { cut } from '../../platform/index.ts'
import type { Level } from '../grants/index.ts'
import { named } from './names.ts'
import type { ReadTool, Tools } from './types.ts'

const MOST = { projects: 50, repositories: 50, computers: 20, ofComputer: 10 }
const LONGEST = 80

const LEVELS: Record<Level, string> = {
  read: 'Read only',
  suggest: 'Read and suggest',
  act: 'Read, suggest and act',
  full: 'Full control',
}

function lineOf(names: readonly string[], total: number): string {
  if (!total) return 'none'
  return names.map(named).join(', ') + (total > names.length ? ` and ${total - names.length} more` : '')
}

export const status: Tools = ({ platform: { config, db }, identity, machines, factory }) => {
  const tool: ReadTool = {
    name: 'status',
    title: 'Show this connection',
    words: 'Says who and which workspace this connection works for, what it may do and in which projects and repositories, whether the Factory is on and may build, and which computers are online. Call it first.',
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
        const projects = await scope.list('projects', { fields: ['name'] })
        const computers = await machines.list(workspace, tx)
        return { grant: scope.grant, projects, computers, factory: await identity.opensOwn(tx, actor) ? await factory.read.access(tx, actor) : null }
      })
      const { level, repositories } = now.grant
      const isOpen = (key: string) => repositories === 'all' || repositories.includes(key)
      const name = workspaces.find(({ id }) => id === workspace)?.name ?? ''
      const projects = now.projects.slice(0, MOST.projects).map(({ id, data }) => ({ id, name: cut(data?.name || 'Untitled', LONGEST) }))
      const areAll = now.grant.projects === 'all'
      const chosen = repositories === 'all' ? [] : repositories
      const own = now.computers.filter(({ owner }) => owner === person).toSorted((a, b) => Number(b.status === 'online') - Number(a.status === 'online'))
      const online = own.filter(one => one.status === 'online').length
      const computers = own.slice(0, MOST.computers).map(({ name: called, status: state, pausedAt, repos }) => {
        const open = (repos ?? []).map(({ key }) => key).filter(isOpen)
        return { name: cut(called, LONGEST), online: state === 'online', paused: pausedAt !== null, repositories: { total: open.length, named: open.slice(0, MOST.ofComputer) } }
      })
      const inFactory = now.factory && { on: now.factory.enabled, mayBuild: now.factory.enabled && now.factory.mayBuild }
      const lines = [
        `Person: ${account?.email ?? ''}`,
        `Workspace: ${named(name)}`,
        `Level: ${LEVELS[level]}`,
        `Projects: ${areAll ? 'all' : 'only the chosen ones'}, ${now.projects.length} now`,
        `Repositories: ${repositories === 'all' ? 'all' : `only the chosen ones, ${chosen.length}`}`,
        `Factory: ${!inFactory ? 'not for this connection, only for one of the workspace’s Owner' : !inFactory.on ? 'off' : inFactory.mayBuild ? 'on, building is open' : 'on, building isn’t open for this account yet'}`,
        `Computers: ${own.length}, ${online} online`,
        `Legan ${config.version}`,
        '',
        `Project names: ${lineOf(projects.map(one => one.name), now.projects.length)}`,
        ...(repositories === 'all' ? [] : [`Repository names: ${lineOf(chosen.slice(0, MOST.repositories), chosen.length)}`]),
        ...computers.map(one => `Computer ${named(one.name)}: ${one.online ? 'online' : 'offline'}${one.paused ? ', paused' : ''}. Repositories: ${lineOf(one.repositories.named, one.repositories.total)}`),
      ]
      return {
        text: lines.join('\n'),
        data: {
          person: account?.email ?? null,
          workspace: { id: workspace, name: cut(name, LONGEST) },
          level,
          projects: { all: areAll, total: now.projects.length, named: projects },
          repositories: { all: repositories === 'all', total: chosen.length, named: chosen.slice(0, MOST.repositories) },
          factory: inFactory,
          computers: { total: own.length, online, named: computers },
          version: config.version,
        },
      }
    },
  }
  return [tool]
}
