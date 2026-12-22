export const ROWS = [
  ['startToPoll', 'runner start → first poll', 'ms'],
  ['claimToSpawn', 'claim → agent spawned', 'ms'],
  ['started', 'send → started on server', 'ms'],
  ['firstStep', 'send → first step on server', 'ms'],
  ['firstText', 'send → first text on server', 'ms'],
  ['lineToPostP50', 'agent line → POST received p50', 'ms'],
  ['lineToPostP95', 'agent line → POST received p95', 'ms'],
  ['lineToPostMax', 'agent line → POST received max', 'ms'],
  ['resultToDone', 'agent result line → done on server', 'ms'],
  ['exitToDone', 'agent exit → done on server', 'ms'],
  ['sendToDone', 'send → done on server', 'ms'],
  ['bytesDown', 'bytes down (server → runner)', 'B'],
  ['bytesUp', 'bytes up (runner → server)', 'B'],
  ['cpuMs', 'runner CPU user+sys', 'ms'],
  ['posts', 'event POSTs', ''],
  ['stateWrites', 'state-file writes', ''],
  ['stateWritesStreaming', 'state-file writes while streaming', ''],
  ['events', 'events received', ''],
  ['eventsExpected', 'events expected', ''],
  ['errors', 'errors', ''],
  ['work', 'result files sent intact', ''],
]

export function percentile(values, p) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
}

export function median(values) {
  const sorted = values.filter(v => v != null).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const round = v => v == null ? null : Math.round(v * 10) / 10

export function score({ runnerStartAt, queuedAt, claimAt, requests, events, eventLines, endLine = null, agent, writes, cpu, uploads, expectedFiles, status }) {
  const firstPoll = requests.find(r => r.route === 'poll')
  const live = events.filter(e => !['done', 'failed', 'stopped', 'question'].includes(e.type))
  const first = types => live.find(e => types.includes(e.type))?.arrive
  const latencies = live.slice(0, eventLines.length).map((e, k) => e.arrive - agent.emitted[eventLines[k]]).filter(Number.isFinite)
  const end = events.find(e => ['done', 'failed', 'stopped', 'question'].includes(e.type))
  const since = at => at == null ? null : at - queuedAt
  const intact = uploads.filter(u => Object.hasOwn(expectedFiles, u.path) && u.bytes.equals(Buffer.from(expectedFiles[u.path])))
  return {
    status,
    startToPoll: firstPoll ? firstPoll.arrive - runnerStartAt : null,
    claimToSpawn: agent.start - claimAt,
    started: since(first(['started'])),
    firstStep: since(first(['step', 'plan'])),
    firstText: since(first(['text'])),
    lineToPostP50: percentile(latencies, 50),
    lineToPostP95: percentile(latencies, 95),
    lineToPostMax: latencies.length ? Math.max(...latencies) : null,
    resultToDone: end && endLine != null ? end.arrive - agent.emitted[endLine] : null,
    exitToDone: end ? end.arrive - agent.exitAt : null,
    sendToDone: since(end?.arrive),
    bytesDown: requests.reduce((sum, r) => sum + r.bytesOut, 0),
    bytesUp: requests.reduce((sum, r) => sum + r.bytesIn, 0),
    cpuMs: (cpu.user + cpu.system) / 1000,
    posts: requests.filter(r => r.route === 'events').length,
    stateWrites: writes.filter(at => at >= queuedAt).length,
    stateWritesStreaming: writes.filter(at => at >= agent.start && at <= agent.exitAt).length,
    events: events.length,
    eventsExpected: eventLines.length + 1,
    errors: requests.filter(r => r.status >= 300 || (r.status === 0 && r.route !== 'poll')).length + (status === 'done' ? 0 : 1),
    work: intact.length,
    workExpected: Object.keys(expectedFiles).length,
  }
}

export function summarize(results, rows = ROWS) {
  return Object.fromEntries(rows.map(([key]) => {
    const values = results.map(r => r[key]).filter(v => v != null)
    return [key, { median: round(median(values)), min: round(values.length ? Math.min(...values) : null), max: round(values.length ? Math.max(...values) : null), n: values.length }]
  }))
}

const cell = s => s.median == null ? '–' : s.n > 1 && s.min !== s.max ? `${s.median} (${s.min}–${s.max})` : String(s.median)

export function table(sides, rows = ROWS) {
  const names = Object.keys(sides)
  const head = ['row', ...names.map(n => `${n} median (range)`)]
  const lines = rows.map(([key, label, unit]) => [`${label}${unit ? ` [${unit}]` : ''}`, ...names.map(n => cell(sides[n][key]))])
  const widths = head.map((h, i) => Math.max(h.length, ...lines.map(r => r[i].length)))
  const line = r => '| ' + r.map((c, i) => c.padEnd(widths[i])).join(' | ') + ' |'
  return [line(head), '|' + widths.map(w => '-'.repeat(w + 2)).join('|') + '|', ...lines.map(line)].join('\n')
}
