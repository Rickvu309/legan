const EVERY_PAGE = ['claude', 'codex']
const AGENT = /^[a-z][a-z0-9_-]{0,31}$/
const MAX_LENGTH = 256

type Asked = { req: { header(name: string): string | undefined; query(name: string): string | undefined } }

type Named = { id?: unknown; version?: unknown } | null

const OF_AN_AGENT = ['agent', 'model', 'requestedModel', 'choice']

const without = <T extends object>(work: T) => Object.fromEntries(Object.entries(work).filter(([field]) => !OF_AN_AGENT.includes(field))) as T

type Open = (agent: string) => boolean

export type PageAgents = { key: string | null; sameCopy: boolean; knows: (agent: unknown) => boolean; shows: (agent: Named) => boolean; work: <T extends object>(work: T) => T; run: <T extends object>(run: T) => T; closed: (open: Open) => string[]; open: (open: Open) => PageAgents }

const listed = (said = '') => (said.length > MAX_LENGTH ? [] : said.split(',').map(agent => agent.trim()).filter(agent => AGENT.test(agent)))

const keyOf = (named: string[]) => (named.length ? [...new Set(named)].toSorted().join() : null)

export function pageAgents({ req }: Asked): PageAgents {
  const named = listed(req.header('x-legan-agents') ?? req.query('agents'))
  const key = keyOf(named)
  const agents = new Set(named.length ? named : EVERY_PAGE)
  const knows = (agent: unknown) => typeof agent !== 'string' || agents.has(agent)
  const isLeftOut = (work: object) => 'agent' in work && !knows(work.agent)
  const page: PageAgents = {
    key,
    sameCopy: key !== null && key === keyOf(listed(req.header('x-legan-copy-agents'))),
    knows,
    shows: agent => knows(agent?.id) && (named.length > 0 || agent?.version !== ''),
    work: work => (isLeftOut(work) ? without(work) : work),
    run: run => (isLeftOut(run) ? { ...without(run), ...('machine' in run && { machine: null }), ...('machineId' in run && { machineId: null }) } : run),
    closed: open => (named.length ? [...agents].filter(agent => !open(agent)).toSorted() : []),
    open: open => {
      const isOpen = (agent: unknown) => typeof agent !== 'string' || open(agent)
      return { ...page, knows: agent => knows(agent) && isOpen(agent), shows: agent => page.shows(agent) && isOpen(agent?.id) }
    },
  }
  return page
}

export const withKnownAgents = <T extends { agents?: unknown }>(computer: T, page: PageAgents): T =>
  Array.isArray(computer.agents) ? { ...computer, agents: computer.agents.filter(page.shows) } : computer
