import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { LOOK_FORMAT, compareLooks, describeLook, who } from './core/look-text.mjs'

export const summary = 'print a saved look, or only what differs between two looks or two evidence folders of looks'

const USAGE = `Usage:
  node ci/verify.mjs look <file.look.json>
  node ci/verify.mjs look <before.look.json> <after.look.json>
  node ci/verify.mjs look <before folder> <after folder>

A drive's look <role> <name> step writes NN-look-<role>-<name>.look.json, .look.txt and a 1x .look.png in its
evidence folder. With one file, this prints the look again. With two files, it prints only the facts that differ,
such as before and after a change, light and dark, or two widths. With two folders, such as a --base drive's
before/ and its drive folder, or two downloaded remote runs, it pairs the looks of the same control in step order
and compares each pair. Exit 0 when nothing differs, 1 when something does, 2 on a setup problem.`

const read = file => {
  const look = JSON.parse(readFileSync(file, 'utf8'))
  if (look.format !== LOOK_FORMAT) throw new Error(`${file} is not a look (format ${LOOK_FORMAT})`)
  return look
}

const looksIn = dir => readdirSync(dir, { recursive: true })
  .map(String)
  .filter(name => name.endsWith('.look.json'))
  .sort()
  .map(name => ({ file: join(dir, name), look: read(join(dir, name)) }))

export function pairLooks(left, right) {
  const queue = new Map()
  for (const entry of right) queue.set(who(entry.look), [...(queue.get(who(entry.look)) ?? []), entry])
  const pairs = []
  const alone = []
  for (const entry of left) {
    const match = queue.get(who(entry.look))?.shift()
    if (match) pairs.push([entry, match])
    else alone.push(entry.file)
  }
  for (const rest of queue.values()) alone.push(...rest.map(e => e.file))
  return { pairs, alone }
}

export async function run(argv, io) {
  if (!argv.length || argv[0] === '--help' || argv.length > 2) {
    io[argv[0] === '--help' ? 'out' : 'err'](USAGE)
    return argv[0] === '--help' ? 0 : 2
  }
  const missing = argv.find(path => !existsSync(path))
  if (missing) {
    io.err(`no file or folder ${missing}\n\n${USAGE}`)
    return 2
  }
  try {
    if (argv.length === 1) {
      io.out(describeLook(read(argv[0])))
      return 0
    }
    const [a, b] = argv
    const folders = statSync(a).isDirectory() && statSync(b).isDirectory()
    if (!folders) {
      const { same, text } = compareLooks(read(a), read(b), { labels: [basename(a), basename(b)] })
      io.out(text)
      return same ? 0 : 1
    }
    const { pairs, alone } = pairLooks(looksIn(a), looksIn(b))
    if (!pairs.length) {
      io.err(`no look of the same control in both folders${alone.length ? `; looks with no partner: ${alone.join(', ')}` : ''}`)
      return 2
    }
    let differ = 0
    for (const [left, right] of pairs) {
      const { same, text } = compareLooks(left.look, right.look, { labels: [basename(left.file), basename(right.file)] })
      if (!same) differ++
      io.out(text)
    }
    if (alone.length) io.out(`looks with no partner: ${alone.join(', ')}`)
    io.out(`${pairs.length} pair${pairs.length === 1 ? '' : 's'} compared, ${differ} differ`)
    return differ ? 1 : 0
  } catch (error) {
    io.err(error.message)
    return 2
  }
}
