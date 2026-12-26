import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SWITCH = 'LEGAN_REAL_PROCESS_TESTS'
export const isOn = () => process.env[SWITCH] === '1'

export const ciOnly = ({ skip = false } = {}) => ({ skip: skip || (!isOn() && 'runs in CI only') })

export function refuseServiceManagers(bin) {
  if (isOn() || process.platform === 'win32') return
  for (const name of ['systemctl', 'launchctl', 'loginctl']) writeFileSync(join(bin, name), '#!/bin/sh\necho "This test may not reach a service manager of this computer." >&2\nexit 1\n', { mode: 0o755 })
}

const NUMBERS = 2 ** 22
const isReal = text => Number(text.replaceAll('_', '')) <= NUMBERS
const REAL = [/\/proc\/(\d+)/g, /\b(?:recordOf|bornAt|startOf|startOfLiving|signalTo|killTree)\(\s*(\d[\d_]*)\b(?! \*\*)/g, /\bkill\(\s*-?(\d[\d_]*)\b(?! \*\*)/g, /\bpid: *(\d[\d_]*)\b(?! \*\*)/g]
const GIVEN = /\bprocess\.ppid\b/
const LOOKS = /existsSync\('\/proc\/\d+'\)/g
const TEST = /^( *)(?:for \(.*\) )?test\(/
const NAMED = /^( *)(?:export )?(?:const|let|(?:async )?function\*?) ([\w$]+)/

const GOES_ON = /(?:[{([`,+?:=]|=>)$/

function blocks(text) {
  const found = []
  let open = []
  for (const line of text.split('\n')) {
    const [test, name] = [TEST.test(line), NAMED.exec(line)?.[2]]
    const indent = line.search(/\S/)
    if (test || name) open = open.filter(one => one.indent < indent || (one.test && !test))
    const inTest = open.some(one => one.test)
    if ((test || name) && !inTest) {
      open.push({ name, test, indent, head: line.trim(), lines: [] })
      found.push(open.at(-1))
    }
    const last = open.at(-1)
    last?.lines.push(line.replace(LOOKS, '').replace(/^\s*return \{ .*/, ''))
    if (!last || last.indent !== indent) continue
    const ends = last.lines.length === 1 ? !GOES_ON.test(line) : last.test ? /^\s*\}\)+$/.test(line) : /^\s*[}\])`]/.test(line)
    if (ends) open.pop()
  }
  return found
}

const uses = (text, name) => new RegExp(/^[A-Z][A-Z\d_]*$/.test(name) ? `(?<![\\w$'])${name}(?![\\w$'])` : `(?<![\\w$])${name.replaceAll('$', '\\$')}\\(`).test(text)

export function withoutSwitch(files) {
  const texts = Object.entries(files).map(([file, text]) => ({ file, all: blocks(text) }))
  const isHelper = file => !file.endsWith('.test.mjs')
  const risky = ({ lines }, names) => {
    const body = lines.join('\n')
    return GIVEN.test(body) || REAL.some(kind => [...body.matchAll(kind)].some(([, number]) => isReal(number))) || [...names].some(name => uses(body, name))
  }
  const reach = (all, names) => {
    for (let before = -1; before !== names.size;) {
      before = names.size
      for (const block of all) if (block.name && !names.has(block.name) && risky({ lines: [block.lines[0].replace(NAMED, ''), ...block.lines.slice(1)] }, names)) names.add(block.name)
    }
    return names
  }
  const shared = new Set(['startMadeUp'])
  for (const { file, all } of texts) if (isHelper(file)) reach(all, shared)
  return texts.filter(({ file }) => !isHelper(file)).flatMap(({ file, all }) => {
    const names = reach(all, new Set(shared))
    const named = /^const CI_ONLY = ciOnly\(/m.test(files[file])
    return all.filter(block => block.test && !/\bciOnly\(/.test(block.head) && !(named && /, CI_ONLY, /.test(block.head)) && risky(block, names)).map(({ head }) => `${file}: ${head.slice(0, 160)}`)
  })
}
