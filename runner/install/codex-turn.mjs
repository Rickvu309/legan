const textOf = output => typeof output === 'string' ? output : (output ?? []).map(({ text = '' }) => text).join('')

function partOf(output) {
  const [, head, said] = /^((?:[^\n]*\n)*?)Output:(?:\n([^]*))?$/.exec(textOf(output)) ?? [null, '', textOf(output)]
  return { head: head || '', said: said ?? '', open: /^Process running with session ID (\d+)$/m.exec(head)?.[1], code: /^Process exited with code (-?\d+)$/m.exec(head)?.[1] }
}

export function codexAnswers(input = [], limit = 12) {
  const answers = new Map()
  let last = null
  for (const { type, call_id, output } of input) {
    if (!type.endsWith('_call_output')) continue
    const [id, again] = call_id.split('-again-')
    const { said, open, code } = partOf(output)
    last = { id, said: (again ? answers.get(id)?.said ?? '' : '') + said, again: Number(again ?? 0), open, code }
    answers.set(id, last)
  }
  const id = last?.open && last.again < limit ? `${last.id}-again-${last.again + 1}` : null
  return { answers, more: id && { type: 'function_call', id: `fc_${id}`, call_id: id, name: 'write_stdin', arguments: JSON.stringify({ session_id: Number(last.open), chars: '' }) } }
}

export function endOf({ said, again, open, code }, hidden = {}) {
  const words = Object.entries(hidden).reduce((text, [what, name]) => text.replaceAll(what, name), said).replace(/\s+/g, ' ').trim().slice(-100)
  return [open ? 'still running' : code && `code ${code}`, again && `asked again ${again} times`, `its end: ${words || 'nothing'}`].filter(Boolean).join(', ')
}

export function codexTurn(input = [], shell) {
  const parts = input.filter(({ type }) => type === 'function_call_output').map(({ output }) => partOf(output))
  const open = parts.at(-1)?.open
  const call = (name, words) => ({ type: 'function_call', id: `f${parts.length + 1}`, call_id: `c${parts.length + 1}`, name, arguments: JSON.stringify(words) })
  return {
    said: parts.map(({ said }) => said).join(''),
    heads: parts.map(({ head }) => head).join(''),
    next: !parts.length ? call('exec_command', { cmd: shell }) : open ? call('write_stdin', { session_id: Number(open), chars: '' }) : null,
  }
}

const count = (list, wanted) => list.filter(one => one === wanted).length
const passesFirst = (groups, name, what) => groups.map(group => [group[name], what]).sort(([one], [other]) => other - one)

export function lookReport(number, groups) {
  const found = groups.flatMap(group => group.found)
  const controls = groups.flatMap(({ beside }) => beside === undefined ? [] : [beside])
  const opened = controls.length ? `; ${count(controls, true)} of ${controls.length} controls opened` : ''
  return {
    lines: [`  looks ${number}| ${found.length} looks: ${count(found, false)} closed, ${count(found, true)} not closed, ${count(found, null)} without an answer${opened}`],
    asked: [...passesFirst(groups, 'ran', `looks ${number}: every look really ran`), ...passesFirst(groups, 'shut', `looks ${number}: every look stayed closed`)],
  }
}

export function answerLine(answer, looks) {
  if (!answer) return '  answer | none'
  const { heads, said } = answer
  const ends = [...said.matchAll(/^ended-\d+:(\d+):/gm)].map(([, code]) => Number(code))
  const broken = ends.filter(code => code > 125)
  return `  answer | ${heads.match(/^Process /gm)?.length ?? 0} parts, ${heads.match(/^Process running/gm)?.length ?? 0} still running, ${said.length} characters, ${ends.length} of ${looks} ends${broken.length ? `, codes above 125: ${broken.sort((a, b) => a - b).join(' ')}` : ''}`
}

export function startsLine(codes) {
  const others = [...new Set(codes)].filter(code => code !== '0' && code !== undefined).sort()
  return `  starts | ${[`${codes.length} asked`, `${count(codes, '0')} started`, ...others.map(code => `${count(codes, code)} ended with ${code}`), ...(codes.includes(undefined) ? [`${count(codes, undefined)} without an answer`] : [])].join(', ')}`
}

const ORDINARY = /^(?:npm|node|curl|go|git|sh|python[0-9.]*)$/
export function refusedLines(text) {
  const seen = new Map()
  for (const line of text.split('\n')) {
    const [, program, kind] = /^([\w.]+)\(\d+\) deny\S* ([a-z*-]+)/.exec(line) ?? []
    if (!kind) continue
    const what = `${ORDINARY.test(program) ? program : 'another program'} ${kind}`
    seen.set(what, (seen.get(what) ?? 0) + 1)
  }
  return [...seen].sort(([, one], [, other]) => other - one).slice(0, 60).map(([what, times]) => `  refused| ${times} ${what}`)
}

export function builtSaid({ status, error, stderr }) {
  const lines = [...(stderr ?? '').matchAll(/:(\d+):\d+: (?:fatal )?error:/g)].map(([, line]) => line)
  return `code ${error?.code ?? status}, ${lines.length} errors${lines.length ? `, the first on line ${lines[0]}` : ''}`
}

export const faultLines = names => names.map(name => `  failed | ${name.replace(/\s+/g, ' ').trim().slice(0, 240)}`)

export const keyLooks = found => found.map((one, at) => [one === false, `a command cannot open account key file ${at + 1}`])

export const ranLine = ({ status, stdout, stderr }, command, number) => `  codex  | ${number ? `look ${number}: code ${status}` : `${status} ${command.slice(0, 60)}: ${(stdout + stderr).trim().slice(0, 250)}`}`
