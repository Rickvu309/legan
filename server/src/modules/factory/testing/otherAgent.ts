import type { TestContext } from 'node:test'
import type { AgentAbility, AgentId } from '../../../../../shared/index.ts'
import { AGENTS } from '../../../platform/agents/agentList.ts'
import { LATEST_RUNNER_VERSION } from '../../machines/index.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3' }
const CLAUDE_SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const CODEX_SIGN_IN = { agent: 'codex', method: 'chatgpt', plan: null, label: 'c•••@e•••.com', fingerprint: 'c'.repeat(64), expiresAt: null }

export const BOTH = { version: LATEST_RUNNER_VERSION, closes: true, agents: [CLAUDE, CODEX], accounts: [CLAUDE_SIGN_IN, CODEX_SIGN_IN] }
export const ONLY_CODEX = { ...BOTH, agents: [CODEX], accounts: [CODEX_SIGN_IN] }
export const NEITHER = { ...BOTH, agents: [], accounts: [] }

export function listSays(t: TestContext, agent: AgentId, { byChoice, ...can }: Partial<Record<AgentAbility, boolean>> & { byChoice?: boolean }): void {
  const entry = AGENTS[agent as keyof typeof AGENTS]
  const before = { byChoice: entry.byChoice, can: entry.can }
  t.after(() => void Object.assign(entry, before))
  Object.assign(entry, { byChoice: byChoice ?? entry.byChoice, can: { ...entry.can, ...can } })
}
