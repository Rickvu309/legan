const EVERY_PAGE = ['claude', 'codex']
const AGENT = /^[a-z][a-z0-9_-]{0,31}$/
const MAX_LENGTH = 256

type Asked = { req: { header(name: string): string | undefined; query(name: string): string | undefined } }

type Named = { id?: unknown; version?: unknown } | null

export type PageAgents = { key: string | null; knows: (agent: unknown) => boolean; shows: (agent: Named) => boolean }

export function pageAgents({ req }: Asked): PageAgents {
  const said = req.header('x-legan-agents') ?? req.query('agents') ?? ''
  const named = said.length > MAX_LENGTH ? [] : said.split(',').map(agent => agent.trim()).filter(agent => AGENT.test(agent))
  const agents = new Set(named.length ? named : EVERY_PAGE)
  const knows = (agent: unknown) => typeof agent !== 'string' || agents.has(agent)
  return { key: named.length ? [...agents].toSorted().join() : null, knows, shows: agent => knows(agent?.id) && (named.length > 0 || agent?.version !== '') }
}

export const withKnownAgents = <T extends { agents?: unknown }>(computer: T, page: PageAgents): T =>
  Array.isArray(computer.agents) ? { ...computer, agents: computer.agents.filter(page.shows) } : computer
