import type { Level } from '../grants/index.ts'
import type { ReadTool, Tools } from './types.ts'

const NAMED = 50

const LEVELS: Record<Level, string> = {
  read: 'Read only',
  suggest: 'Read and suggest',
  act: 'Read, suggest and act',
  full: 'Full control',
}

const listed = (names: readonly string[], total = names.length): string => `${names.join(', ')}${total > names.length ? ` and ${total - names.length} more` : ''}`

export const status: Tools = ({ platform: { config, db }, identity, machines, factory }) => {
  const tool: ReadTool = {
    name: 'status',
    title: 'Show this connection',
    words: 'Says who and which workspace this connection works for, what it may do and in which projects and repositories, whether the Factory is on and may build, and which computers are online. Call it first.',
    app: 'office',
    level: 'read',
    writes: false,
    input: {},
    async use(_asked, { actor: { workspace, person }, scopeIn }) {
      const [account, workspaces] = await Promise.all([identity.account(person), identity.workspacesOf(person)])
      const now = await db.tx(async tx => {
        const scope = await scopeIn(tx)
        const projects = await scope.list('projects', { fields: ['name'] })
        const computers = await machines.list(workspace, tx)
        return { grant: scope.grant, projects, computers, factory: workspace === person ? await factory.read.access(tx, workspace) : null }
      })
      const { level, repositories } = now.grant
      const isOpen = (key: string) => repositories === 'all' || repositories.includes(key)
      const name = workspaces.find(({ id }) => id === workspace)?.name ?? ''
      const projects = now.projects.slice(0, NAMED).map(({ id, data }) => ({ id, name: data?.name || 'Untitled' }))
      const areAll = now.grant.projects === 'all'
      const computers = now.computers.filter(({ owner }) => owner === person).map(({ name: called, status: state, pausedAt, repos }) => ({
        name: called,
        online: state === 'online',
        paused: pausedAt !== null,
        repositories: (repos ?? []).map(({ key }) => key).filter(isOpen),
      }))
      const inFactory = now.factory && { on: now.factory.enabled, mayBuild: now.factory.enabled && now.factory.mayBuild }
      const lines = [
        `Person: ${account?.email ?? ''}`,
        `Workspace: ${name}`,
        `Level: ${LEVELS[level]}`,
        `Projects: ${areAll ? `all, ${now.projects.length} now` : now.projects.length ? 'only these' : 'none'}${projects.length ? `: ${listed(projects.map(one => one.name), now.projects.length)}` : ''}`,
        `Repositories: ${repositories === 'all' ? 'all' : listed(repositories) || 'none'}`,
        `Factory: ${!inFactory ? 'not for this connection, only for one of the workspace’s Owner' : !inFactory.on ? 'off' : inFactory.mayBuild ? 'on, building is open' : 'on, building isn’t open for this account yet'}`,
        ...(computers.length ? computers.map(one => `Computer ${one.name}: ${one.online ? 'online' : 'offline'}${one.paused ? ', paused' : ''}. Repositories: ${listed(one.repositories) || 'none'}`) : ['Computers: none']),
        `Legan ${config.version}`,
      ]
      return {
        text: lines.join('\n'),
        data: {
          person: account?.email ?? null,
          workspace: { id: workspace, name },
          level,
          projects: { all: areAll, total: now.projects.length, named: projects },
          repositories: { all: repositories === 'all', named: repositories === 'all' ? [] : repositories },
          factory: inFactory,
          computers,
          version: config.version,
        },
      }
    },
  }
  return [tool]
}
