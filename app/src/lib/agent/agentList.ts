import type { AgentAbility, AgentId, ListedAgent } from '../../../../shared/index.ts'

export const AGENT_IDS = ['claude', 'codex', 'grok'] as const satisfies readonly AgentId[]

const GROK_FROM = '0.2.213'

type AgentRuntime = ListedAgent & { personalSignInOnly?: true; sharedBuildFrom?: string }

export const AGENTS: Readonly<Record<(typeof AGENT_IDS)[number], AgentRuntime>> = {
  claude: {
    name: 'Claude Code',
    command: 'claude',
    maker: 'Anthropic',
    protocol: 'anthropic-messages',
    sharedBuildFrom: '2.1.358',
    byChoice: false,
    can: {
      documents: true,
      slideTools: true,
      outsideText: true,
      hub: true,
      lending: true,
      builds: true,
      buildsWithoutCommands: true,
      agentTests: true,
      pictures: true,
      planShare: true,
      windows: true,
      factoryChat: true,
      botConversation: true,
      addresses: true,
      readsChats: true,
      runsSubagents: true,
    },
    oldest: '2.1.319',
    oldestOnMac: '2.1.319',
    oldestBuilder: '2.1.341',
    runsFrom: '0.2.30',
    modesFrom: '0.2.40',
    buildsFrom: null,
    outsideFrom: null,
    toolsFrom: { agent: '2.1.319', legan: '0.2.21', systems: ['Linux', 'macOS', 'Windows'] },
    updateCommand: 'npm install -g @anthropic-ai/claude-code@latest',
    planSignIn: { method: 'claude.ai', label: 'Claude account' },
    models: 'any',
    usualModels: ['opus', 'sonnet', 'haiku'],
    modelsBegin: 'claude-',
    tokens: 'by_model',
    toolPrefix: 'mcp__legan__',
    searchesTools: false,
    toolServersIn: null,
    picturesAtOnce: null,
    addressTells: true,
    needsFingerprint: false,
    readBeforeStop: true,
  },
  codex: {
    name: 'Codex',
    command: 'codex',
    maker: 'OpenAI',
    protocol: 'openai-responses',
    sharedBuildFrom: '0.180.0',
    byChoice: false,
    can: {
      documents: true,
      slideTools: false,
      outsideText: true,
      hub: true,
      lending: true,
      builds: true,
      buildsWithoutCommands: false,
      agentTests: false,
      pictures: true,
      planShare: true,
      windows: true,
      factoryChat: false,
      botConversation: false,
      addresses: true,
      readsChats: true,
      runsSubagents: true,
    },
    oldest: '0.139.0',
    oldestOnMac: '0.156.0',
    oldestBuilder: null,
    runsFrom: '0.2.34',
    modesFrom: '0.2.40',
    buildsFrom: null,
    outsideFrom: { agent: '0.177.3', legan: '0.2.218', systems: ['Linux', 'macOS'] },
    toolsFrom: { agent: '0.139.0', legan: '0.2.221', systems: ['Linux', 'macOS'] },
    updateCommand: 'npm install -g @openai/codex@latest',
    planSignIn: { method: 'chatgpt', label: 'ChatGPT account' },
    models: 'reported',
    usualModels: [],
    modelsBegin: null,
    tokens: 'in_one_sum',
    toolPrefix: 'mcp__legan_work__',
    searchesTools: true,
    toolServersIn: null,
    picturesAtOnce: null,
    addressTells: false,
    needsFingerprint: false,
    readBeforeStop: false,
  },
  grok: {
    name: 'Grok Build',
    personalSignInOnly: true,
    command: 'grok',
    maker: 'xAI',
    protocol: 'openai-chat',
    byChoice: true,
    can: {
      documents: true,
      slideTools: false,
      outsideText: false,
      hub: false,
      lending: false,
      builds: false,
      buildsWithoutCommands: false,
      agentTests: false,
      pictures: false,
      planShare: false,
      windows: false,
      factoryChat: false,
      botConversation: false,
      addresses: false,
      readsChats: true,
      runsSubagents: true,
    },
    oldest: '1.0.121',
    oldestOnMac: '1.0.121',
    oldestBuilder: null,
    runsFrom: GROK_FROM,
    modesFrom: GROK_FROM,
    buildsFrom: GROK_FROM,
    outsideFrom: null,
    toolsFrom: { agent: '1.0.121', legan: '0.2.226', systems: ['Linux'] },
    updateCommand: 'grok update',
    planSignIn: { method: 'grok.com', label: 'grok.com account' },
    models: 'reported',
    usualModels: [],
    modelsBegin: null,
    tokens: 'of_one_run',
    toolPrefix: 'legan__',
    searchesTools: true,
    toolServersIn: '.grok/config.toml',
    picturesAtOnce: 5,
    addressTells: false,
    needsFingerprint: true,
    readBeforeStop: false,
  },
}

export const isAgent = (value: unknown): value is AgentId => typeof value === 'string' && Object.hasOwn(AGENTS, value)

export const listed = (agent: string | null | undefined): ListedAgent | null => (isAgent(agent) ? AGENTS[agent] : null)

export const can = (agent: string | null | undefined, ability: AgentAbility): boolean => listed(agent)?.can[ability] ?? false

export const nameOf = (agent: string): string => listed(agent)?.name ?? agent

export function namesOf(ability: AgentAbility, except: AgentId | null = null): string {
  const names = AGENT_IDS.filter(id => id !== except && can(id, ability)).map(nameOf)
  return [names.slice(0, -1).join(', '), ...names.slice(-1)].filter(Boolean).join(' or ')
}

export const mayPick = (agent: string | null | undefined, ability: AgentAbility): boolean => can(agent, ability) && listed(agent)?.byChoice === false

export function firstAble(ability: AgentAbility): AgentId {
  const agent = AGENT_IDS.find(id => mayPick(id, ability))
  if (!agent) throw new Error(`Legan may pick no agent on the list for ${ability}.`)
  return agent
}
