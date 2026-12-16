// One run on this computer, as a state machine. The loop in runner.mjs feeds it inputs and carries out the effects
// it returns; nothing else decides what a run does next.
//
//   claimed ──prepare──> preparing ──spawned──> running ──finished──> uploading ──uploaded──> settling ──acked──> ended
//                                                  ├──ended (failed or question)──────────────────> settling
//                                                  └──stop──> stopping ──closed──> settling (stopped)
//   claimed, preparing, uploading ──stop──> settling (stopped)    ──fail──> settling (failed)
//   any state before ended ──leaseLost or revoked──> lost         (the agent is ended, nothing more is sent)
//   claimed … stopping ──restarted──> settling (failed, runner_restarted; stopped when a stop was asked)
//
// settling means the terminal event is queued and the run waits for the server to take it. ended and lost are final.
// Effects: 'start' download the inputs and start the agent, 'kill' end the agent (SIGTERM, SIGKILL after 3 s),
// 'abort' cancel downloads and uploads, 'upload' send changed files, 'drop' forget unsent events,
// { send: event } queue the terminal event.

const RESTARTED = 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.'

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
// States with an agent process that may still be alive.
export const WITH_AGENT = new Set(['running', 'stopping'])
// States whose run the runner still reports to the server as its own.
export const UNSETTLED = new Set(['claimed', 'preparing', 'running', 'uploading', 'stopping', 'settling'])

const failed = (error, reason) => ({ type: 'failed', error, ...(reason && { reason }) })

// The next state and the effects to carry out, or null when the input does not apply in this state.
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
    case 'stop': return state === 'running'
      ? { state: to, effects: ['kill'] }
      : { state: to, effects: ['abort', { send: { type: 'stopped' } }] }
    case 'closed': return { state: to, effects: [{ send: { type: 'stopped' } }] }
    case 'fail': return { state: to, effects: [...agent, 'abort', { send: failed(input.error, input.reason) }] }
    case 'leaseLost':
    case 'revoked': return { state: to, effects: [...agent, 'abort', 'drop'] }
    case 'restarted': return { state: to, effects: [...agent, { send: state === 'stopping' ? { type: 'stopped' } : failed(RESTARTED, 'runner_restarted') }] }
    case 'acked': return { state: to, effects: [] }
  }
  return null
}
