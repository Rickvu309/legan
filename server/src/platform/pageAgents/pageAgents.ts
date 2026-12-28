const EVERY_PAGE = ['claude', 'codex']
const AGENT = /^[a-z][a-z0-9_-]{0,31}$/
const MAX_LENGTH = 256

type Asked = { req: { header(name: string): string | undefined; query(name: string): string | undefined } }

export type PageAgents = { key: string | null; knows: (agent: unknown) => boolean }

const keyOf = (agents: Iterable<string>): string => [...new Set(agents)].toSorted().join()

export function pageAgents({ req }: Asked): PageAgents {
  const said = req.header('x-legan-agents') ?? req.query('agents') ?? ''
  const named = said.length > MAX_LENGTH ? [] : said.split(',').map(agent => agent.trim()).filter(agent => AGENT.test(agent))
  const agents = new Set(named.length ? named : EVERY_PAGE)
  const key = keyOf(agents)
  return { key: key === keyOf(EVERY_PAGE) ? null : key, knows: agent => typeof agent !== 'string' || agents.has(agent) }
}

export const withKnownAgents = <T extends { agents?: unknown }>(computer: T, page: PageAgents): T =>
  Array.isArray(computer.agents) ? { ...computer, agents: computer.agents.filter(agent => page.knows(agent?.id)) } : computer
