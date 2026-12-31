import { redact } from './redact.mjs'

const CLAUDE = ['inputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens', 'outputTokens']
const CLAUDE_TURN = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']
const CODEX = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens']

function countsOf(names, usage) {
  const [fresh, cached = 0, written = 0, output] = names.map(name => usage?.[name])
  return [fresh, cached, written, output].every(value => Number.isSafeInteger(value) && value >= 0) ? { fresh, cached, written, output } : null
}

export function claudeTokens({ modelUsage, usage }) {
  const models = modelUsage && typeof modelUsage === 'object' ? Object.entries(modelUsage).map(([model, counts]) => [model, countsOf(CLAUDE, counts)]) : []
  if (!models.length || !models.every(([, counts]) => counts)) return {}
  const turn = countsOf(CLAUDE_TURN, usage)
  return { tokens: { total: Object.fromEntries(models), ...(turn?.output && { turn }) } }
}

export function codexTokens(usage, model) {
  const counts = countsOf(CODEX, usage)
  return counts ? { tokens: { total: { [model ?? '']: { ...counts, fresh: Math.max(0, counts.fresh - counts.cached - counts.written) } } } } : {}
}

export function wholeOf(results) {
  const last = results.at(-1)
  const turns = results.map(({ tokens }) => tokens?.turn)
  const add = (sum, turn) => Object.fromEntries(Object.entries(sum).map(([key, value]) => [key, value + turn[key]]))
  return {
    ...(last.type === 'done' && { durationMs: results.reduce((sum, { durationMs }) => sum + (durationMs ?? 0), 0) }),
    ...(last.tokens && turns.every(Boolean) && { tokens: { ...last.tokens, turn: turns.reduce(add) } }),
  }
}

export const spentOf = ({ costUsd, tokens }) => ({ ...(costUsd !== undefined && { costUsd }), ...(tokens && { tokens }) })

export function spentAt(event) {
  const spent = spentOf(event)
  return Object.keys(spent).length ? { ...spent, ...(event.type === 'done' && { finished: true }) } : null
}

export const hiddenNames = ({ total, ...tokens }, secrets) => ({ total: Object.fromEntries(Object.entries(total).map(([model, counts]) => [redact(model, secrets), counts])), ...tokens })
