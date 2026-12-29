import type { AgentAbility, AgentId, ListedAgent } from '../../../../shared/index.ts'

export const AGENT_IDS = ['claude', 'codex', 'grok'] as const satisfies readonly AgentId[]

export const AGENTS: Readonly<Record<(typeof AGENT_IDS)[number], ListedAgent>> = {
  claude: {
    name: 'Claude Code',
    command: 'claude',
    maker: 'Anthropic',
    protocol: 'anthropic-messages',
    byChoice: false,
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
    oldest: '2.1.319',
    oldestOnMac: '2.1.319',
    oldestBuilder: '2.1.341',
    updateCommand: 'npm install -g @anthropic-ai/claude-code@latest',
    planSignIn: { method: 'claude.ai', label: 'Claude account' },
    models: 'any',
    tokens: 'by_model',
    toolPrefix: 'mcp__legan__',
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
    byChoice: false,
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
    oldest: '0.139.0',
    oldestOnMac: '0.156.0',
    oldestBuilder: null,
    updateCommand: 'npm install -g @openai/codex@latest',
    planSignIn: { method: 'chatgpt', label: 'ChatGPT account' },
    models: 'reported',
    tokens: 'in_one_sum',
    toolPrefix: null,
    picturesAtOnce: null,
    addressTells: false,
    needsFingerprint: false,
    readBeforeStop: false,
  },
  grok: {
    name: 'Grok Build',
    command: 'grok',
    maker: 'xAI',
    protocol: 'openai-chat',
    byChoice: true,
    can: {
      documents: true,
      chat: true,
      slideTools: false,
      outsideText: false,
      hub: false,
      lending: false,
      builds: false,
      buildCommands: false,
      buildsWithoutCommands: false,
      agentTests: false,
      pictures: false,
      planShare: false,
      windows: false,
      factoryChat: false,
      botConversation: false,
    },
    oldest: '1.0.121',
    oldestOnMac: null,
    oldestBuilder: null,
    updateCommand: 'grok update',
    planSignIn: { method: 'grok.com', label: 'grok.com account' },
    models: 'reported',
    tokens: 'of_one_run',
    toolPrefix: 'legan__',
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

export const namesOf = (ability: AgentAbility): string => AGENT_IDS.filter(id => can(id, ability)).map(nameOf).join(' or ')

export const mayPick = (agent: string | null | undefined, ability: AgentAbility): boolean => can(agent, ability) && listed(agent)?.byChoice === false

export function firstAble(ability: AgentAbility): AgentId {
  const agent = AGENT_IDS.find(id => mayPick(id, ability))
  if (!agent) throw new Error(`Legan may pick no agent on the list for ${ability}.`)
  return agent
}
