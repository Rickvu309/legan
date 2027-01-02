export type ForWork = { ask: { kind: 'chat' } | { kind: 'build'; repository: string }; one: string; many: string }

export const FOR_SUBAGENTS: ForWork = { ask: { kind: 'chat' }, one: 'sub-agent', many: 'sub-agents' }

export const forBuilds = (repository: string): ForWork => ({ ask: { kind: 'build', repository }, one: 'build', many: 'builds' })
