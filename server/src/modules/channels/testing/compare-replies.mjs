import { execFile, execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { withoutQuote } from '../email/large.ts'
import { saysSomething, withoutForwardLine } from '../email/words.ts'
import { headers, openings, question, reply } from './replyParts.ts'

const server = resolve(import.meta.dirname, '../../../..')
const base = process.argv[2] ?? 'origin/main'

function* replies() {
  for (const [kind, header] of Object.entries(headers)) for (const sign of ['> ', '>', '']) {
    if (!header && !sign) continue
    for (const above of openings) for (const inside of ['', 'Year 2026 it is.', '2026']) for (const below of ['', 'For the board, 12 pages.', 'Thanks,\nEditor']) {
      for (const gap of ['\n', '\n\n']) for (const end of ['\n', '\r\n']) {
        const text = reply(header, sign, above, inside, below, gap).replaceAll('\n', end)
        yield { kind, text, typed: lines([above, inside, below].join('\n')) }
      }
    }
  }
}

const lines = text => text.split('\n').map(line => line.trim()).filter(Boolean)

function only(one, other, typed) {
  const kept = lines(one.text)
  const rest = lines(other.text)
  return {
    typed: typed.filter(line => kept.includes(line) && !rest.includes(line)),
    legan: one.bare ? [] : question.filter(line => line && kept.includes(line) && (other.bare || !rest.includes(line))),
  }
}

async function print() {
  for (const { text } of replies()) {
    const split = await withoutQuote(text, error => { throw error })
    const bare = !saysSomething({ text, subject: 'Re: Memo', name: 'Editor', files: [] })
    process.stdout.write(JSON.stringify({ text: withoutForwardLine(split), bare }) + '\n')
  }
}

const run = promisify(execFile)

async function read(script, cwd) {
  const { stdout } = await run(process.execPath, [script, '--print'], { cwd, maxBuffer: 32 * 1024 * 1024 })
  return stdout.trimEnd().split('\n')
}

async function compare(folder) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const git = args => execFileSync('git', args, { cwd: root })
  const commit = git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}']).toString().trim()
  const archive = join(folder, 'source.tar')
  git(['archive', '--output', archive, commit, 'server/src', 'server/package.json', 'shared'])
  execFileSync('tar', ['-xf', archive, '-C', folder])
  symlinkSync(join(server, 'node_modules'), join(folder, 'server/node_modules'), 'dir')
  const testing = join(folder, 'server/src/modules/channels/testing')
  mkdirSync(testing, { recursive: true })
  const copy = join(testing, 'compare-replies.mjs')
  copyFileSync(import.meta.filename, copy)
  copyFileSync(join(import.meta.dirname, 'replyParts.ts'), join(testing, 'replyParts.ts'))
  const [before, after] = await Promise.allSettled([read(copy, folder), read(import.meta.filename, root)])
  if (before.status === 'rejected') throw before.reason
  if (after.status === 'rejected') throw after.reason
  let count = 0
  let differences = 0
  for (const { kind, text, typed } of replies()) {
    const a = JSON.parse(before.value[count])
    const b = JSON.parse(after.value[count])
    count++
    if (a.text === b.text && a.bare === b.bare) continue
    differences++
    process.stdout.write(JSON.stringify({ kind, text, baseOnly: only(a, b, typed), currentOnly: only(b, a, typed), before: a, after: b }) + '\n')
  }
  if (before.value.length !== count || after.value.length !== count) throw new Error('Unexpected reply count')
  process.stderr.write(`${differences} of ${count} replies differ from ${base} (${commit}).\n`)
  if (differences) process.exitCode = 1
}

if (base === '--print') {
  await print()
} else {
  const folder = mkdtempSync(join(tmpdir(), 'compare-replies-'))
  try {
    await compare(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
