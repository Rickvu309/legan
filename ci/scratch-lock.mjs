import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const HOME = 'runner/home.mjs'
const TEST = 'runner/test/lock.test.mjs'
const FIRST = 'a lock left by a runner that is gone does not stop the start when another program now has its number'
const kept = new Map([HOME, TEST].map(file => [file, readFileSync(file, 'utf8')]))

const CASES = [
  { title: 'as it is', edits: [], wanted: 'pass' },
  { title: 'Windows answers too late every time', edits: [[HOME, 'timeout: 10000', 'timeout: 1'], [TEST, 'WINDOWS_WAITS_MS = 9500', 'WINDOWS_WAITS_MS = 1']], wanted: 'skip' },
  { title: 'Windows answers in time and the lock is wrongly kept', edits: [[HOME, 'if (WINDOWS) return createdAt(pid) > Number(saved.slice(`${pid} `.length))', 'if (WINDOWS) return createdAt(pid) < 0']], wanted: 'fail' },
]

for (const { title, edits, wanted } of CASES) {
  for (const [file, text] of kept) writeFileSync(file, text)
  for (const [file, before, after] of edits) {
    const text = readFileSync(file, 'utf8')
    if (text.split(before).length !== 2) throw new Error(`${file} does not hold once: ${before}`)
    writeFileSync(file, text.replace(before, () => after))
  }
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=tap', TEST], { encoding: 'utf8' })
  const line = stdout.split(/\r?\n/).find(text => text.includes(`- ${FIRST}`)) ?? 'the first test is not in the output'
  const seen = line.startsWith('not ok') ? 'fail' : line.includes('# SKIP') ? 'skip' : line.startsWith('ok') ? 'pass' : 'nothing'
  const others = stdout.split(/\r?\n/).filter(text => /^(not )?ok /.test(text) && text !== line)
  const right = seen === wanted && (status === 0) === (wanted !== 'fail') && others.every(text => text.startsWith('ok'))
  console.log(`\n${right ? 'RIGHT' : 'WRONG'}  ${title}: wanted ${wanted}, seen ${seen}, exit ${status}\n${[line, ...others].join('\n')}`)
  console.log(stdout.split(/\r?\n/).filter(text => /duration_ms|expected:|actual:|^# (pass|fail|skipped)/.test(text)).join('\n'))
  if (!right) {
    process.exitCode = 1
    console.log(stdout + stderr)
  }
}
