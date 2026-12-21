import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { changes } from '../changes.mjs'
import { changedSince, mergeBase } from '../diff.mjs'
import { AREAS, FIND, LAND, areaOf } from './brief/areas.mjs'
import { storyIds } from './body.mjs'

export const summary = 'print what an agent needs to work in an area: its rules, commands in order, CI lanes and pack'

const USAGE = `Usage: node ci/dev.mjs brief [<path or area>...] [--list]

Prints the start pack for the files this branch changes, or for the paths or areas you name: the guide sections that
apply there, the commands to find, check, prove and land in order, the CI lanes those files select (ci/changes.mjs),
the pack each file belongs to (its pack.yml), and the rule file and COMMANDS.md rows of each ci script. Areas: ${AREAS.map(area => area.name).join(', ')}.
--list prints the areas and the folders each one covers.`

const root = resolve(import.meta.dirname, '../..')

export function headingSection(markdown, title) {
  const lines = markdown.split('\n')
  let fenced = false
  const headings = lines.map(line => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const found = !fenced && /^(#{1,6})\s+(.*?)\s*$/.exec(line)
    return found ? { level: found[1].length, text: found[2] } : null
  })
  const start = headings.findIndex(heading => heading?.text === title)
  if (start === -1) return null
  const level = headings[start].level
  const end = headings.findIndex((heading, at) => at > start && heading && heading.level <= level)
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim()
}

export function readSection(root, reference) {
  const [file, title] = reference.split('#')
  const path = join(root, file)
  if (!existsSync(path)) return null
  return headingSection(readFileSync(path, 'utf8'), title)
}

export function packOf(root, path) {
  let folder = existsSync(join(root, path)) && statSync(join(root, path)).isDirectory() ? path.replace(/\/$/, '') : dirname(path)
  while (folder && folder !== '.') {
    if (existsSync(join(root, folder, 'pack.yml'))) return folder
    folder = dirname(folder)
  }
  return null
}

export function packText(yaml) {
  const out = []
  let door = 0
  let inDoor = false
  for (const line of yaml.trimEnd().split('\n')) {
    if (/^door:/.test(line)) {
      inDoor = true
      continue
    }
    if (inDoor && /^\s/.test(line)) {
      if (/^\s{2}\S/.test(line)) door++
      continue
    }
    inDoor = false
    out.push(line)
  }
  if (door) out.push(`door: ${door} file${door === 1 ? '' : 's'}, written by npx ts-packwerk generate <pack>`)
  return out
}

export function entryOf(path) {
  const dev = /^ci\/dev\/([\w-]+)(?:\.test)?\.mjs$/.exec(path) ?? /^ci\/dev\/([\w-]+)\//.exec(path)
  if (dev && !['core'].includes(dev[1])) return `node ci/dev.mjs ${dev[1]}`
  const top = /^ci\/([\w-]+)(?:\.test)?\.mjs$/.exec(path) ?? /^ci\/([\w-]+)\//.exec(path)
  return top && existsSync(join(root, `ci/${top[1]}.mjs`)) ? `node ci/${top[1]}.mjs` : null
}

export function ruleFileOf(root, path) {
  const base = /^(ci\/.*?)(?:\.test)?\.mjs$/.exec(path)?.[1]
  return base && existsSync(join(root, `${base}.rule.md`)) ? `${base}.rule.md` : null
}

export function commandRows(commands, entry) {
  return commands.split('\n').filter(line => line.startsWith('| `') && line.split('|')[1].includes(`\`${entry}`))
}

export function filesOf(root, paths) {
  return paths.flatMap(path => {
    const full = join(root, path)
    if (!existsSync(full) || !statSync(full).isDirectory()) return [path]
    return readdirSync(full).filter(name => statSync(join(full, name)).isFile()).map(name => join(path, name))
  })
}

export function brief(root, paths) {
  const areas = [...new Set(paths.map(areaOf).filter(Boolean))]
  const out = []
  const said = new Set()
  const section = (title, lines) => {
    if (!lines.length) return
    out.push('', `## ${title}`, '', ...lines)
  }

  out.push(`# Brief: ${areas.length ? areas.map(area => area.name).join(', ') : 'no area'}`, '')
  out.push(`For ${paths.length} path${paths.length === 1 ? '' : 's'}: ${paths.slice(0, 8).join(', ')}${paths.length > 8 ? ` and ${paths.length - 8} more` : ''}.`)
  out.push('The root AGENTS.md holds what applies everywhere; this is what applies here. Each part names the file it comes from.')
  const scope = readSection(root, 'AGENTS.md#How to scope and finish work')
  if (scope !== null) out.push('', '## How to scope and finish work (AGENTS.md)', '', scope)

  const stages = { find: [], check: [], prove: [] }
  for (const area of areas) for (const stage of Object.keys(stages)) for (const line of area[stage]) if (!stages[stage].includes(line)) stages[stage].push(line)
  stages.find.unshift(FIND)
  const stories = areas.some(area => area.ui) ? storyIds(root, filesOf(root, paths), 5) : []
  if (stories.length) stages.prove = stages.prove.map(line => line.replace('<story id>', stories[0]))
  section('Commands, in order', [
    ...Object.entries(stages).filter(([, lines]) => lines.length).map(([stage, lines]) => `- ${stage}: ${lines.map(line => `\`${line}\``).join(', ')}`),
    `- land: ${LAND.map(line => `\`${line}\``).join(', ')}`,
    ...(stories.length ? [`- stories next to these files: ${stories.map(id => `\`${id}\``).join(', ')}`] : []),
  ])

  const picked = changes(paths)
  section('CI lanes these files select (ci/changes.mjs)', [
    `${picked.lanes.length ? picked.lanes.join(', ') : 'none'}${picked.stories ? `, stories: ${picked.stories}` : ''}.${picked.reason ? ` Every lane runs because ${picked.reason}.` : ''}`,
    '`node ci/run.mjs changed` runs the light lanes here and names the heavy ones; run a heavy one before a PR with `node ci/dev.mjs remote <lane>`, or push and read CI.',
  ])

  const packs = [...new Set(paths.map(path => packOf(root, path)).filter(Boolean))]
  if (packs.length) {
    section('Packs', [
      'Never raise `max_public_names` without the lead\'s yes. A new dependency, public file or todo entry is a design decision: give the reason in the PR. `npx ts-packwerk context <pack>` shows what a pack may use.',
      ...packs.slice(0, 4).flatMap(pack => ['', `${pack}/pack.yml:`, '```yaml', ...packText(readFileSync(join(root, pack, 'pack.yml'), 'utf8')), '```']),
      ...(packs.length > 4 ? ['', `And ${packs.length - 4} more packs: ${packs.slice(4).join(', ')}.`] : []),
    ])
  }

  const commands = existsSync(join(root, 'COMMANDS.md')) ? readFileSync(join(root, 'COMMANDS.md'), 'utf8') : ''
  const entries = [...new Set(paths.map(entryOf).filter(Boolean))]
  const rows = [...new Set(entries.flatMap(entry => commandRows(commands, entry)))]
  if (rows.length) section('COMMANDS.md rows of the scripts you change', ['| Command | What it does | Who runs it |', '| --- | --- | --- |', ...rows])

  for (const file of [...new Set(paths.map(path => ruleFileOf(root, path)).filter(Boolean))]) {
    said.add(file)
    out.push('', `## The rule of ${file.replace('.rule.md', '.mjs')} (${file})`, '', readFileSync(join(root, file), 'utf8').replace(/^#[^\n]*\n+/, '').trim())
  }

  for (const reference of areas.flatMap(area => area.read)) {
    if (said.has(reference)) continue
    said.add(reference)
    const text = readSection(root, reference)
    if (text === null) continue
    const [file, title] = reference.split('#')
    out.push('', `## ${title} (${file})`, '', text)
  }

  if (!areas.length) out.push('', 'No area covers these paths. `node ci/dev.mjs brief --list` names the areas.')
  return out.join('\n')
}

export function list() {
  return AREAS.map(area => `${area.name.padEnd(14)} ${area.paths.join(', ')}${area.ui ? '  (UI)' : ''}`).join('\n')
}

export function targets(root, positionals, cwd = root) {
  return positionals.flatMap(target => {
    const area = AREAS.find(candidate => candidate.name === target)
    if (area) return area.paths.map(path => path.replace(/\/$/, ''))
    const absolute = resolve(cwd, target)
    const path = relative(root, absolute)
    if (path.startsWith('..')) throw Object.assign(new Error(`${target} is outside this repository`), { code: 2 })
    return [path || '.']
  })
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { list: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (values.list) {
    io.out(list())
    return 0
  }
  let paths
  try {
    paths = positionals.length ? targets(root, positionals, io.cwd) : changedSince(root, mergeBase(root)).map(change => change.path)
  } catch (error) {
    io.err(error.message)
    return error.code ?? 2
  }
  if (!paths.length) {
    io.out(`This branch changes no file yet. Name a path or an area: node ci/dev.mjs brief app/src/pages/issue\n\n${list()}`)
    return 0
  }
  io.out(brief(root, paths))
  return 0
}
