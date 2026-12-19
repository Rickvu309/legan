import { relative, resolve } from 'node:path'
import { find } from './find/answer.mjs'
import { repo, rootOf } from './find/repo.mjs'

export const summary = 'answer where something lives in one call: words on screen, a name, route, story, class, token or value'

const USAGE = `Usage: node ci/dev.mjs find "<anything>" [--show <n>] [--in <folder>]...

Type this first, before grep, cat or sed, to learn where something lives and what touches it.
Give it any one of:
  words seen on screen   "No results"           the file:line that draws them and the component around them
  a name                 IssueRow, followUp     where it is defined, then its card
  a route                /issue/MKT-1           the route line, its area and the screen it draws
  a story id             pages-inbox--inbox     the story, its siblings and what it renders
  a CSS class            .il-chip               its rules, the markup using it, the parity roles measuring it
  a token or value       --text-sm, 13px, #fff  what the token holds, which tokens hold the value, hand-written uses
  a file or folder       documents/versions.ts  its owner pack, exports, opening lines and importers
  a server collection    issues                 the constant naming it and who uses it

A card names the owner pack, the code at the definition, stories, style file, tests, journey .steps lines, and
how many files use it. When nothing matches it prints the three nearest names.

  --show <n>     print n lines of code at the definition (default 8)
  --in <folder>  search only under this folder, from the repository root or the current folder

Exit 0 found, 1 nothing matched, 2 bad arguments.`

export async function run(argv, io) {
  const values = { in: [] }
  const positionals = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    if (flag === '--help' || flag === '-h') values.help = true
    else if (flag === '--show' || flag === '--in') {
      const value = inline ?? argv[++i]
      if (value === undefined) {
        io.err(`${flag} needs a value\n\n${USAGE}`)
        return 2
      }
      if (flag === '--show') values.show = value
      else values.in.push(value)
    } else positionals.push(arg)
  }
  if (values.help || !positionals.length) {
    io.out(USAGE)
    return values.help ? 0 : 2
  }
  const show = values.show === undefined ? 8 : Number(values.show)
  if (!Number.isInteger(show) || show < 1 || show > 400) {
    io.err('--show takes a whole number from 1 to 400')
    return 2
  }
  const cwd = io.cwd ?? process.cwd()
  const root = rootOf(resolve(cwd)) ?? rootOf(resolve(import.meta.dirname, '../..'))
  const within = values.in.map(folder => {
    const fromCwd = relative(root, resolve(cwd, folder))
    return fromCwd.startsWith('..') ? folder.replace(/^\.\//, '') : fromCwd || '.'
  }).filter(folder => folder !== '.')
  const result = await find(positionals.join(' '), { repo: repo(root), show, within })
  io.out(result.text)
  return result.found ? 0 : 1
}
