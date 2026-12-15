#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { check } from './check.js'
import { planFeature, writeFeature } from './create.js'
import { findApp, icons, parts, read, routes, showPart, tokens } from './project.js'

const help = `LeganDsCli   Build features with the Legan Design System

  legan-ds create <slug>    Create a page, store data and two Storybook stories
  legan-ds check [slug...]  Run design checks and browser tests for named features
  legan-ds list [query]     Find components by name or --layer
  legan-ds show <part>      Read a part's imports and example. Use --code to copy it
  legan-ds tokens [query]   Find shared values and light and dark color roles
  legan-ds icons [query]    Find shared icon names
  legan-ds routes [query]   Find paths and the areas that own them

Create options
  --template <name>                 collection (default), issues or settings
  --title <label>                   Page title and sidebar label
  --item <name>                     Singular noun for collection actions
  --route <path>                    Defaults to /<slug>
  --icon <name>                     Shared sidebar icon
  --dry-run                         Preview the files without writing

Global options
  --root <checkout>   --json   -h, --help   -v, --version

Examples
  legan-ds create release-notes --item "release note" --dry-run
  legan-ds create triage --template issues
  legan-ds create team-alerts --template settings --icon bell
  legan-ds list --layer templates
  legan-ds show FormDialog --code
  legan-ds check team-alerts`

const string = { type: 'string' }
const boolean = { type: 'boolean' }
const commands = {
  create: { template: string, title: string, item: string, route: string, icon: string, 'dry-run': boolean },
  list: { layer: string },
  show: { code: boolean },
  icons: {}, tokens: {}, routes: {}, check: {},
}
const globals = { root: string, json: boolean, help: { ...boolean, short: 'h' }, version: { ...boolean, short: 'v' } }

function parse() {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true, tokens: true, options: Object.assign({}, globals, ...Object.values(commands)),
  })
  const [command, arg] = positionals
  if (values.help || values.version || process.argv.length === 2) return { values }
  if (!Object.hasOwn(commands, command)) throw new Error(command ? `Unknown command "${command}". See legan-ds --help.` : 'Choose a command. See legan-ds --help.')
  if (command !== 'check' && positionals.length > 2) throw new Error(`Unexpected argument "${positionals[2]}".`)
  if ((command === 'create' || command === 'show') && !arg) throw new Error(`Usage: legan-ds ${command} ${command === 'create' ? '<slug>' : '<part>'}`)
  const seen = new Set()
  for (const { kind, name } of tokens) {
    if (kind !== 'option') continue
    if (!Object.hasOwn(globals, name) && !Object.hasOwn(commands[command], name)) throw new Error(`--${name} does not apply to ${command}.`)
    if (seen.has(name)) throw new Error(`Use --${name} once.`)
    seen.add(name)
  }
  return { command, args: positionals.slice(1), values }
}

function table(rows) {
  if (!rows.length) return 'No matches.'
  const widths = rows[0].map((_, i) => Math.max(...rows.map(row => row[i].length)))
  return rows.map(row => row.map((value, i) => value.padEnd(widths[i])).join('  ').trimEnd()).join('\n')
}

async function main() {
  const { command, args, values } = parse()
  const print = (data, message) => console.log(values.json ? JSON.stringify(data, null, 2) : message)
  if (values.version) {
    const { version } = JSON.parse(read(new URL('./package.json', import.meta.url)))
    return print({ version }, version)
  }
  if (!command) return print({ help }, help)
  const [arg] = args
  const app = findApp(values.root)
  const includes = value => value.toLowerCase().includes((arg ?? '').toLowerCase())

  switch (command) {
    case 'create': {
      const plan = await planFeature(app, arg, values)
      const dryRun = !!values['dry-run']
      if (!dryRun) writeFeature(app, plan)
      const { sources, ...summary } = plan
      return print({ dryRun, ...summary, ...(dryRun && { sources }) }, [
        (dryRun ? 'Would create ' : 'Created ') + plan.feature.label + '  ' + plan.feature.to,
        ...plan.files.map(file => '  app/' + file),
        '', dryRun ? 'Remove --dry-run to write these files.' : plan.storyUrl,
      ].join('\n'))
    }
    case 'list': {
      const matches = await parts(app, arg, values.layer)
      return print(matches, table(matches.map(p => [p.title, p.exports.join(', ')])))
    }
    case 'show': {
      const part = await showPart(app, arg)
      return print(part, values.code ? part.code : [
        part.title, part.docs, 'Exports  ' + part.exports.join(', '),
        ...(part.uses.length ? ['Uses     ' + part.uses.map(s => s.split('/').at(-1)).join(', ')] : []),
        '', part.code,
      ].join('\n'))
    }
    case 'tokens': {
      const matches = (await tokens(app)).filter(token => includes(token.name))
      return print(matches, table(matches.map(t => [t.name, t.value ?? `light ${t.light}  dark ${t.dark}`])))
    }
    case 'icons': {
      const matches = (await icons(app)).filter(includes)
      return print(matches, matches.join('\n') || 'No matches.')
    }
    case 'routes': {
      const matches = routes(app).filter(r => includes(r.path) || includes(r.area))
      return print(matches, table(matches.map(r => [r.path, 'src/pages/' + r.area + '/index.jsx'])))
    }
    case 'check': {
      const result = await check(app, args, name => { if (!values.json) console.log(name) })
      return print(result, `${result.checks.length} checks passed.`)
    }
  }
}

try {
  await main()
} catch (error) {
  const message = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(error.code)
    ? 'Install the app dependencies with npm ci --prefix app.\n' + error.message : error.message
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message }) : 'legan-ds: ' + message)
  process.exitCode = 1
}
