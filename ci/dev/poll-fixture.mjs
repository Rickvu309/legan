export const RESET_AT = Date.parse('2026-12-24T21:36:04Z')
export const fakeClock = (before = 19 * 60000) => {
  const at = { now: RESET_AT - before, pauses: [] }
  return { at, limits: { clock: () => at.now, pause: async ms => { at.pauses.push(ms); at.now += ms }, jitter: () => 0 } }
}

export const LIMITED = (args, seconds, extra = {}) => ({
  args,
  once: true,
  status: 1,
  stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${seconds === undefined ? RESET_AT / 1000 : `RESET_IN_${seconds}`}\r\nX-Ratelimit-Resource: core\r\n\r\n{"message":"API rate limit exceeded"}`,
  stderr: 'gh: API rate limit exceeded. (HTTP 403)\n',
  ...extra,
})
