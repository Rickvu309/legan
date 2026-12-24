const RESTARTED = 'The computer restarted while Legan was working, so this did not finish.'

const live = { leaseLost: 'lost', revoked: 'lost', restarted: 'settling' }
const TABLE = {
  claimed: { prepare: 'preparing', stop: 'settling', fail: 'settling', ...live },
  preparing: { spawned: 'running', stop: 'settling', fail: 'settling', ...live },
  running: { finished: 'uploading', ended: 'settling', stop: 'stopping', fail: 'settling', ...live },
  uploading: { uploaded: 'settling', stop: 'settling', fail: 'settling', ...live },
  stopping: { closed: 'settling', ...live },
  settling: { acked: 'ended', leaseLost: 'lost', revoked: 'lost' },
  ended: {},
  lost: {},
}

export const STATES = Object.keys(TABLE)
export const WITH_AGENT = new Set(['running', 'stopping'])
export const UNSETTLED = new Set(['claimed', 'preparing', 'running', 'uploading', 'stopping', 'settling'])

const failed = (error, reason) => ({ type: 'failed', error, ...(reason && { reason }) })

export function transition(state, input) {
  const to = TABLE[state]?.[input.type]
  if (!to) return null
  const agent = WITH_AGENT.has(state) ? ['kill'] : []
  switch (input.type) {
    case 'prepare': return { state: to, effects: ['start'] }
    case 'spawned': return { state: to, effects: [] }
    case 'finished': return { state: to, effects: ['upload'] }
    case 'uploaded': return { state: to, effects: [{ send: input.event }] }
    case 'ended': return { state: to, effects: [{ send: input.event }] }
    case 'stop':
      if (state === 'running') return { state: to, effects: ['kill'] }
      return input.working ? { state: 'stopping', effects: ['abort'] } : { state: to, effects: ['abort', { send: { type: 'stopped' } }] }
    case 'closed': return { state: to, effects: [{ send: { type: 'stopped' } }] }
    case 'fail': return { state: to, effects: [...agent, 'abort', { send: failed(input.error, input.reason) }] }
    case 'leaseLost':
    case 'revoked': return { state: to, effects: [...agent, 'abort', 'drop'] }
    case 'restarted': return { state: to, effects: [...agent, { send: state === 'stopping' ? { type: 'stopped' } : failed(RESTARTED, 'runner_restarted') }] }
    case 'acked': return { state: to, effects: [] }
  }
  return null
}
