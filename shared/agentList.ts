export type AgentAbility =
  | 'documents'
  | 'slideTools'
  | 'outsideText'
  | 'hub'
  | 'lending'
  | 'builds'
  | 'buildsWithoutCommands'
  | 'agentTests'
  | 'pictures'
  | 'planShare'
  | 'windows'
  | 'factoryChat'
  | 'botConversation'
  | 'addresses'
  | 'readsChats'
  | 'runsSubagents'

export type AgentProtocol = 'anthropic-messages' | 'openai-responses' | 'openai-chat'

export type AgentNeeds = { agent: string; legan: string; systems: readonly ('Linux' | 'macOS' | 'Windows')[] }

export type ListedAgent = {
  name: string
  command: string
  maker: string
  protocol: AgentProtocol
  byChoice: boolean
  can: Record<AgentAbility, boolean>
  oldest: string
  oldestOnMac: string
  oldestBuilder: string | null
  runsFrom: string
  modesFrom: string
  buildsFrom: string | null
  outsideFrom: AgentNeeds | null
  toolsFrom: AgentNeeds | null
  updateCommand: string
  planSignIn: { method: string; label: string }
  models: 'any' | 'reported'
  usualModels: readonly string[]
  modelsBegin: string | null
  tokens: 'by_model' | 'in_one_sum' | 'of_one_run'
  toolPrefix: string | null
  searchesTools: boolean
  toolServersIn: string | null
  picturesAtOnce: number | null
  addressTells: boolean
  needsFingerprint: boolean
  readBeforeStop: boolean
}
