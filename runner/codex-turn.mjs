import { isDeepStrictEqual } from 'node:util'

export const CODEX_PROFILE = 'legan_document'

const efforts = [null, 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
const named = value => typeof value === 'string' && value.trim().length > 0

function route(config, source) {
  if (!config || !Object.hasOwn(config, 'model_provider')) return
  const id = config.model_provider ?? 'openai'
  if (!named(id) || !/^[a-zA-Z0-9_-]+$/.test(id)) return
  const provider = config.model_providers?.[id]
  if (id === 'openai' && provider != null) return
  const address = id === 'openai' ? config.openai_base_url : provider?.base_url
  if (source && (id !== source.id || address !== source.address)) return
  if (address == null && id === 'openai') return { id, address: null }
  if (!named(address)) return
  const url = new URL(address)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return
  return { id, address }
}

function* destination(cwd, source) {
  const { config } = yield ['config/read', { cwd }]
  const launch = route(config, source)
  if (!launch) return
  if (launch.address === null) {
    const { account } = yield ['account/read', { refreshToken: false }]
    if (account?.type === 'apiKey') launch.address = 'https://api.openai.com/v1'
    else if (account?.type === 'chatgpt') launch.address = 'https://chatgpt.com/backend-api/codex'
    else return
  }
  return { ...launch, effort: config.model_reasoning_effort, model: config.model }
}

export function* prepareTurn({ cwd, sessionId, model, source, readOnly }) {
  const launch = yield* destination(cwd, source)
  if (!launch || !efforts.includes(launch.effort)) return
  const { id: modelProvider, address, effort } = launch
  if (sessionId) {
    const { thread } = yield ['thread/read', { threadId: sessionId, includeTurns: false }]
    if (thread?.id !== sessionId || thread.modelProvider !== modelProvider) return
  }
  model ??= launch.model
  if (model == null) {
    const { data, nextCursor } = yield ['model/list', { modelProvider }]
    const choices = data.filter(item => item.isDefault === true)
    if (nextCursor || choices.length !== 1) return
    model = choices[0].model
  }
  if (!named(model)) return
  const common = { cwd, runtimeWorkspaceRoots: [cwd], model, approvalPolicy: 'never', approvalsReviewer: 'user' }
  const choices = { ...common, permissions: CODEX_PROFILE }
  const key = modelProvider === 'openai' ? 'openai_base_url' : `model_providers.${modelProvider}.base_url`
  const config = { [key]: address, model_reasoning_summary: 'detailed', ...(effort && { model_reasoning_effort: effort }) }
  const params = { ...choices, modelProvider, config }
  const result = sessionId
    ? yield ['thread/resume', { ...params, threadId: sessionId, excludeTurns: true }]
    : yield ['thread/start', params]
  const threadId = result?.thread?.id
  if (!named(threadId) || (sessionId && sessionId !== threadId) || result.thread.modelProvider !== modelProvider) return
  const sandbox = readOnly ? { type: 'readOnly', networkAccess: false } : {
    type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: true,
  }
  const expected = { ...common, modelProvider, reasoningEffort: effort, activePermissionProfile: { id: CODEX_PROFILE, extends: null }, sandbox }
  if (!Object.entries(expected).every(([field, value]) => isDeepStrictEqual(result[field], value))) return
  if (!isDeepStrictEqual(launch, yield* destination(cwd, source))) return
  return { ...choices, threadId, effort, summary: 'detailed', turnTrigger: 'exec' }
}
