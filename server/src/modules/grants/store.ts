import type { AccountId, Id } from '../../platform/index.ts'

export type Level = 'read' | 'suggest' | 'act' | 'full'

export type Grant = {
  id: Id<'grant'>
  workspace: AccountId
  person: AccountId
  agent: string
  level: Level
  projects: 'all' | readonly string[]
  repositories: 'all' | readonly string[]
}
