import type { AgentAbility, AgentId, ListedAgent } from '../../../../shared/index.ts'

export const AGENT_IDS = ['claude', 'codex'] as const satisfies readonly AgentId[]

export const AGENTS: Readonly<Record<(typeof AGENT_IDS)[number], ListedAgent>> = {
  claude: {
    name: 'Claude Code',
    command: 'claude',
    maker: 'Anthropic',
    protocol: 'anthropic-messages',
    can: {
      documents: true,
      chat: true,
      slideTools: true,
      outsideText: true,
      hub: true,
      lending: true,
      builds: true,
      buildCommands: true,
      buildsWithoutCommands: true,
      agentTests: true,
      pictures: true,
      planShare: true,
      windows: true,
      factoryChat: true,
      botConversation: true,
    },
    oldestBuilder: '2.1.341',
    models: 'any',
    tokens: 'by_model',
    addressTells: true,
    readBeforeStop: true,
  },
  codex: {
    name: 'Codex',
    command: 'codex',
    maker: 'OpenAI',
    protocol: 'openai-responses',
    can: {
      documents: true,
      chat: true,
      slideTools: false,
      outsideText: false,
      hub: false,
      lending: true,
      builds: true,
      buildCommands: true,
      buildsWithoutCommands: false,
      agentTests: false,
      pictures: true,
      planShare: true,
      windows: true,
      factoryChat: false,
      botConversation: false,
    },
    oldestBuilder: null,
    models: 'reported',
    tokens: 'in_one_sum',
    addressTells: false,
    readBeforeStop: false,
  },
}

export const isAgent = (value: unknown): value is AgentId => typeof value === 'string' && Object.hasOwn(AGENTS, value)

export const listed = (agent: string | null | undefined): ListedAgent | null => (isAgent(agent) ? AGENTS[agent] : null)

export const can = (agent: string | null | undefined, ability: AgentAbility): boolean => listed(agent)?.can[ability] ?? false

export const nameOf = (agent: string): string => listed(agent)?.name ?? agent
