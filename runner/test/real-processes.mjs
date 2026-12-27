import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SWITCH = 'LEGAN_REAL_PROCESS_TESTS'
export const isOn = () => process.env[SWITCH] === '1'

export const ciOnly = ({ skip = false } = {}) => ({ skip: skip || (!isOn() && 'runs in CI only') })

export function onlyInCi(what) {
  if (isOn()) return
  console.error(`${what} runs in CI only, with ${SWITCH}=1.`)
  process.exit(1)
}

export function refuseServiceManagers(bin) {
  if (isOn() || process.platform === 'win32') return
  for (const name of ['systemctl', 'launchctl', 'loginctl']) writeFileSync(join(bin, name), '#!/bin/sh\necho "This test may not reach a service manager of this computer." >&2\nexit 1\n', { mode: 0o755 })
}

const NUMBERS = 2 ** 22
const isReal = text => Number(text.replaceAll('_', '')) <= NUMBERS
const REAL = [/\/proc\/(\d+)/g, /\b(?:recordOf|bornAt|startOf|startOfLiving|signalTo|killTree)\(\s*(\d[\d_]*)\b(?! \*\*)/g, /\bkill\(\s*-?(\d[\d_]*)\b(?! \*\*)/g, /\bpid: *(\d[\d_]*)\b(?! \*\*)/g]
const STARTS = /\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync)\(/
const WHOLE = /(?<![\w$.])installer\(/
const GIVEN = /\bprocess\.ppid\b/
const LOOKS = /existsSync\('\/proc\/\d+'\)/g
const TEST = /^( *)(?:for \(.*\) )?(?:(?:test|it)(?:\.\w+)?|before|beforeEach|after|afterEach)\(/
const IN_CI_ONLY = /^(?:for \(.*\) )?(?:test|it)(?:\.\w+)?\((['"`]).*\1, (ciOnly\(|CI_ONLY, )/
const NAMED = /^( *)(?:export )?(?:const|let|(?:async )?function\*?) ([\w$]+)/

const GOES_ON = /(?:[{([`,+?:=]|=>)$/

const AT_ONCE = /^(?:export )?(?:const|let) (?!.*(?:=>|\bfunction\b))/

function blocks(text) {
  const top = { test: true, head: 'code at the top of the file', lines: [] }
  const found = [top]
  let open = []
  for (const line of text.split(/\r?\n/)) {
    const [test, name] = [TEST.test(line), NAMED.exec(line)?.[2]]
    const indent = line.search(/\S/)
    if (test || name) open = open.filter(one => one.indent < indent || (one.test && !test))
    const inTest = open.some(one => one.test)
    if ((test || name) && !inTest) {
      open.push({ name, test, indent, head: line.trim(), lines: [] })
      found.push(open.at(-1))
    }
    const last = open.at(-1)
    if (!last) top.lines.push(line.replace(LOOKS, ''))
    if (name && indent === 0 && AT_ONCE.test(line)) top.lines.push(line.replace(NAMED, '').replace(LOOKS, ''))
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
  const risky = ({ lines }, names, whole = []) => {
    const body = lines.join('\n')
    const holdsIt = WHOLE.test(body) || whole.some(name => new RegExp(`(?<![\\w$.'])${name.replaceAll('$', '\\$')}(?![\\w$'])`).test(body))
    return (holdsIt && STARTS.test(body)) || GIVEN.test(body) || REAL.some(kind => [...body.matchAll(kind)].some(([, number]) => isReal(number))) || [...names].some(name => uses(body, name))
  }
  const wholeIn = all => all.filter(({ name, lines }) => name && AT_ONCE.test(lines[0]) && WHOLE.test(lines[0])).map(({ name }) => name)
  const reach = (all, names) => {
    const whole = wholeIn(all)
    for (let before = -1; before !== names.size;) {
      before = names.size
      for (const block of all) if (block.name && !names.has(block.name) && risky({ lines: [block.lines[0].replace(NAMED, ''), ...block.lines.slice(1)] }, names, whole)) names.add(block.name)
    }
    return names
  }
  const shared = new Set(['startMadeUp'])
  for (const { file, all } of texts) if (isHelper(file)) reach(all, shared)
  const renames = text => [...text.matchAll(/^import \{([^}]*)\}/gm)].flatMap(([, list]) => list.split(',')).map(one => one.trim()).filter(one => [...shared].some(name => one.startsWith(`${name} as `)))
  return texts.filter(({ file }) => !isHelper(file)).flatMap(({ file, all }) => {
    const names = reach(all, new Set(shared))
    const named = /^const CI_ONLY = ciOnly\(/m.test(files[file])
    const inCiOnly = ({ head }) => ['ciOnly(', named && 'CI_ONLY, '].includes(IN_CI_ONLY.exec(head)?.[2])
    return [...renames(files[file]), ...all.filter(block => block.test && !inCiOnly(block) && risky(block, names, wholeIn(all))).map(({ head }) => head.slice(0, 160))].map(found => `${file}: ${found}`)
  })
}
