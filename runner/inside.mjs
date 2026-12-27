import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const SECOND_REFUSED = 71
const ROOT_REFUSED = 126
const SETUID = 0o4000
const ANSWER_MS = 5000

const START = `/usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true </dev/null >/dev/null 2>&1 3<&- 4>&-
second=$?
kill -0 $$ 2>/dev/null; itself=$?
kill -0 $PPID 2>/dev/null; keeper=$?
/bin/ps -p $$ </dev/null >/dev/null 2>&1 3<&- 4>&-; root=$?
( set -m
  ( exec <&3 >&4 2>/dev/null 3<&- 4>&-
    while read -r name numbers; do
      did=
      for number in $numbers; do kill "-$name" "$number" && did="$did $number"; done
      echo "did$did"
    done ) &
  echo "helper $! $itself $keeper $second $root" >&4 ) || exit 126
exec 3<&- 4>&-
exec "$@"`

export function writeReceipt(file, receipt) {
  try {
    mkdirSync(dirname(file), { mode: 0o700 })
  } catch {}
  try {
    writeFileSync(`${file}.half`, JSON.stringify(receipt), { mode: 0o600 })
    renameSync(`${file}.half`, file)
  } catch {}
}

export function takeReceipt(file, mark) {
  try {
    const receipt = JSON.parse(readFileSync(file, 'utf8'))
    rmSync(file)
    return receipt.mark === mark && Number.isInteger(receipt.left) && receipt.left >= 0 ? receipt.left : null
  } catch {
    return null
  }
}

export const withHelper = ([flag, profile, ...command]) => [flag, profile, '/bin/bash', '-p', '-c', START, 'sh', ...command]

function runsAsRoot(file) {
  try {
    const { uid, mode } = statSync(file)
    return uid === 0 && (mode & SETUID) !== 0
  } catch {
    return false
  }
}

export function helperOf(orders, answers, keeper = process.pid, asRoot = runsAsRoot('/bin/ps')) {
  const heard = []
  let pid = null
  let known = false
  let sure = true
  let oneUser = false
  const over = { yet: false }
  let wake = () => {}
  let said = ''
  orders.on('error', () => {})
  answers.on('error', () => {}).on('close', () => { over.yet = true; wake() })
  answers.setEncoding('utf8').on('data', text => {
    const lines = (said + text).split('\n')
    said = lines.pop()
    heard.push(...lines)
    wake()
  })

  async function line(ms) {
    for (const last = performance.now() + ms; !heard.length && !over.yet && performance.now() < last;) {
      let timer = null
      await new Promise(ok => { wake = ok; if (ms < Infinity) timer = setTimeout(ok, last - performance.now()) })
      clearTimeout(timer)
    }
    return heard.shift() ?? null
  }

  async function begins() {
    const first = await line(Infinity)
    known = true
    if (first === null) return
    const [, number, itself, outside, second, root] = first.match(/^helper (\d+) (\d+) (\d+) (\d+) (\d+)$/) ?? []
    pid = Number(number) || null
    sure = !!pid && itself === '0' && outside !== '0' && Number(second) === SECOND_REFUSED
    oneUser = sure && asRoot && Number(root) === ROOT_REFUSED
  }
  const ready = begins()

  async function ask(name, numbers, ms) {
    if (!sure || !pid) return []
    orders.write(`${name.replace('SIG', '')} ${numbers.join(' ')}\n`)
    const words = (await line(Math.min(ANSWER_MS, ms)))?.split(' ')
    if (words?.[0] !== 'did') sure = false
    return sure ? words.slice(1).map(Number) : []
  }

  return {
    get pid() { return pid },
    get sure() { return sure },
    get oneUser() { return oneUser },
    async ready(ms) {
      if (!known) await Promise.race([ready, sleep(Math.min(ANSWER_MS, ms), null, { ref: false })])
      if (!known) sure = false
    },
    async reaches(numbers, ms) {
      const reached = new Set(await ask('0', [pid, keeper, ...numbers], ms))
      if (pid && (!reached.delete(pid) || reached.has(keeper))) sure = false
      return sure ? reached : new Set()
    },
    signal: (numbers, name, ms) => numbers.length ? ask(name, numbers, ms) : [],
    async over(ms) {
      if (pid && over.yet) sure = false
      orders.end()
      for (const last = performance.now() + ms; !over.yet && performance.now() < last;) await line(last - performance.now())
      return over.yet
    },
  }
}
