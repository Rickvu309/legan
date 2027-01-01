import type { ListedAgent } from '../../../../shared/index.ts'

export const CHAT_TOOLS_PATH = '/bot/tools'

const WRITTEN = 'the tools whose names start with mcp__legan__'

export const toolsNamedFor = (rules: string, prefix: string | null): string =>
  prefix === null ? rules : rules.replaceAll(WRITTEN, () => WRITTEN.replace('mcp__legan__', () => prefix))

const WITHOUT_TOOLS = {
  build: 'If you do not have those tools, do not look for them',
  change: 'If you do not have those tools, change nothing.',
  end: ' Do not look for the tools.',
} as const

const AFTER_SEARCH: Record<keyof typeof WITHOUT_TOOLS, string> = {
  build: 'If one search does not find those tools, do without them',
  change: 'If one search does not find those tools, change nothing.',
  end: '',
}

export const afterSearch = (rules: string): string =>
  rules.replaceAll(WITHOUT_TOOLS.build, AFTER_SEARCH.build).replaceAll(WITHOUT_TOOLS.change, AFTER_SEARCH.change).replaceAll(WITHOUT_TOOLS.end, AFTER_SEARCH.end)

export const picturesRule = (atOnce: number | null): string | null =>
  atOnce === null ? null : `When you look at slides, take pictures of at most ${atOnce} slides in one call. You see only the first ${atOnce} pictures of an answer; take the others in the next call.`

export function searchRule({ searchesTools, toolPrefix }: Pick<ListedAgent, 'searchesTools' | 'toolPrefix'>): string | null {
  if (!searchesTools) return null
  const rule = `You find ${WRITTEN}airdesign through your tool search. Search for mcp__legan__airdesign once before you decide that you do not have them.`
  return toolPrefix === null ? rule : rule.replaceAll('mcp__legan__', () => toolPrefix)
}

export function namedToolsRule({ searchesTools, toolPrefix }: Pick<ListedAgent, 'searchesTools' | 'toolPrefix'>, example: string, limit?: number): string | null {
  if (!searchesTools) return null
  const prefix = toolPrefix ?? 'mcp__legan__'
  return `You find the tools named here through your tool search. There their names start with ${prefix}, such as ${prefix}${example}. Search for ${prefix} once${limit === undefined ? '' : ` with limit set to ${limit}`} before you decide that you don’t have them.`
}

export function chatsRule(agent: Pick<ListedAgent, 'searchesTools' | 'toolPrefix'>): string | null {
  const rule = namedToolsRule(agent, 'find_chats')
  return rule && `You can look into the person’s other chats with the tools find_chats and read_chat. ${rule}`
}

export const findsChats = (tools: { allow: readonly string[] } | null): boolean => !!tools?.allow.includes('mcp__legan__find_chats')

export const suggestsInFactory = (tools: { allow: readonly string[] } | null): boolean => !!tools?.allow.includes('mcp__legan__suggest_record')

export const buildsSlides = (tools: { allow: readonly string[] } | null): boolean => !!tools?.allow.some(name => name.startsWith('mcp__legan__airdesign_'))
