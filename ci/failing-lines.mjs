const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/
const COLOR = /\u001b\[[0-9;]*m/g
const LANE_FAIL = /^fail  (\S+)\s+[\d.]+s  (.+)$/
const STEP = /^##\[group\]Run (.+)$/
const ERROR = /^##\[error\](.+)$/
const EXIT = /^Process completed with exit code \d+\.$/
const LIMIT =  400

const SIGNAL = [
  /^✖ (?!failing tests:)/,
  /^test at /,
  /^not ok /,
  /^(?:Uncaught )?\w*Error(?: \[\w+\])?: /,
  /error TS\d+:/,
  /^× /,
  /^\S+:\d+(?::\d+)?\s{2}/,
]
const NOISE = /^(?:✔ |ℹ |▶ |\| |at |> |\^+$|Node\.js v|node:|\{$|\}$|[a-z]+: .*,$)/
const HEADER = /fail\w*(?:\(s\))?:$/i

export const plain = text => text.split(/\r?\n/).map(line => line.replace(STAMP, '').replace(COLOR, ''))

const capped = lines => {
  const unique = [...new Set(lines)]
  return unique.length <= LIMIT ? unique : [...unique.slice(0, LIMIT - 1), `… ${unique.length - LIMIT + 1} more lines`]
}

const signalOf = block => {
  const from = block.findIndex(line => line === '✖ failing tests:')
  const lines = from === -1 ? block : block.slice(from + 1)
  let listed = false
  const found = []
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]
    if (HEADER.test(line)) {
      listed = true
      found.push(line)
    } else if (listed && line.startsWith('- ')) found.push(line)
    else if (SIGNAL.some(pattern => pattern.test(line))) {
      found.push(line)
      const next = lines[at + 1] ?? ''
      if (line.startsWith('× ') && next.startsWith('╭─[')) found.push(next)
    }
  }
  return found
}

const tail = lines => lines.filter(line => line !== '' && !NOISE.test(line)).slice(-8)

export function blockLines(block) {
  const lines = plain(block.join('\n')).map(line => line.trim())
  const signal = signalOf(lines)
  return capped(signal.length ? signal : tail(lines))
}

const laneFailures = lines => {
  const found = []
  lines.forEach((line, at) => {
    const match = LANE_FAIL.exec(line)
    if (!match) return
    const block = []
    for (const next of lines.slice(at + 1)) {
      if (!next.startsWith('  ') && next !== '') break
      block.push(next.trim())
    }
    found.push({ lane: match[1], command: match[2], lines: blockLines(block) })
  })
  return found
}

const stepFailures = lines => {
  const found = []
  let step = null
  let output = []
  let opened = false
  for (const line of lines) {
    const started = STEP.exec(line)
    const error = ERROR.exec(line)
    if (started) {
      step = started[1]
      output = []
      opened = false
    } else if (line === '##[endgroup]' && !opened) opened = true
    else if (error) {
      const exit = EXIT.test(error[1])
      const own = exit ? tail(output) : [error[1]]
      const known = found.find(f => f.step === step)
      if (known && !exit) known.lines = capped([...known.lines, ...own])
      else if (known) continue
      else found.push({ step, lines: capped(own) })
    } else if (opened) output.push(line.trim())
  }
  return found
}

export function failingLines(text) {
  const lines = plain(text)
  const lanes = laneFailures(lines)
  if (lanes.length) return lanes.map(({ lane, command, lines }) => ({ title: `${lane}: ${command}`, lines }))
  return stepFailures(lines).map(({ step, lines }) => ({ title: step ?? 'a step with no name', lines }))
}
