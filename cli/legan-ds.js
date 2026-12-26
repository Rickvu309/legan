#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { audit } from './audit.js'
import { check } from './check.js'
import { planFeature, writeFeature } from './create.js'
import { findApp, parityRoles, parts, read, routes, semanticIcons, showPart, tokens } from './project.js'
import { getRecipe, listRecipes } from './recipes.js'

const help = `LeganDsCli   Build features with the Legan Design System

  legan-ds create <slug>        Create a page, store data and two Storybook stories
  legan-ds list [query]         Find parts, hooks and CSS utilities by name, --layer or --for
  legan-ds show <part>          Read imports, props, stories, usages and example code
  legan-ds tokens [query]       Find semantic tokens by name, role, --category or value
  legan-ds parity [query]       List the classes the parity check holds to Linear values, by --check
  legan-ds icons [query]        Find shared icon names by name or semantic tag
  legan-ds recipe [name]        Browse copy-ready Linear-craft composition recipes
  legan-ds audit [targets...]   Run instant design-craft static analysis on files or --changed
  legan-ds routes [query]       Find paths and the areas that own them
  legan-ds check [slug...]      Run design checks and browser tests for features or page areas

Create options
  --template <name>             collection (default), issues, settings, table, detail or board
  --title <label>               Page title and sidebar label
  --item <name>                 Singular noun for collection actions
  --route <path>                Defaults to /<slug>
  --icon <name>                 Shared sidebar icon
  --dry-run                     Preview the files without writing

Discovery and check options
  --layer <name>                list: atoms, molecules, organisms, templates, hooks or utilities
  --for <intent>                list: find parts by UI intent (kanban, modal, bulk, inspector...)
  --code --props --usages       show: print only example code, props table or product usages
  --source                      show: print component source file
  --category <cat>              tokens: filter by token category (surface, text, spacing, radius...)
  --check <kind>                parity: type, height, width or top
  --changed --strict            audit: check git diff files, or fail on warnings too
  --quiet                       audit: list errors only; the summary still counts warnings
  --no-build                    check: reuse existing app/storybook-static build
  --storybook-dir <path>        check: test against a prebuilt Storybook directory

Global options
  --root <checkout>   --json   -h, --help   -v, --version

Examples
  legan-ds create release-notes --item "release note" --dry-run
  legan-ds create pipeline --template board
  legan-ds list --for kanban
  legan-ds show Button --props
  legan-ds tokens 13px
  legan-ds parity row --check height
  legan-ds icons delete
  legan-ds recipe filterable-list
  legan-ds audit app/src/pages/issues-list
  legan-ds check team-alerts --no-build`

const string = { type: 'string' }
const boolean = { type: 'boolean' }
const commands = {
  create: { template: string, title: string, item: string, route: string, icon: string, 'dry-run': boolean },
  list: { layer: string, for: string },
  show: { code: boolean, props: boolean, usages: boolean, source: boolean },
  tokens: { category: string },
  parity: { check: string },
  icons: {},
  routes: {},
  recipe: {},
  audit: { changed: boolean, strict: boolean, quiet: boolean },
  check: { 'no-build': boolean, 'storybook-dir': string },
}
const globals = { root: string, json: boolean, help: { ...boolean, short: 'h' }, version: { ...boolean, short: 'v' } }

function parse() {
  const { positionals, values, tokens: parsedTokens } = parseArgs({
    allowPositionals: true, tokens: true, options: Object.assign({}, globals, ...Object.values(commands)),
  })
  const [command, arg] = positionals
  if (values.help || values.version || process.argv.length === 2) return { values }
  if (!Object.hasOwn(commands, command)) throw new Error(command ? `Unknown command "${command}". See legan-ds --help.` : 'Choose a command. See legan-ds --help.')
  if (!['check', 'audit'].includes(command) && positionals.length > 2) throw new Error(`Unexpected argument "${positionals[2]}".`)
  if ((command === 'create' || command === 'show') && !arg) throw new Error(`Usage: legan-ds ${command} ${command === 'create' ? '<slug>' : '<part>'}`)
  const seen = new Set()
  for (const { kind, name } of parsedTokens) {
    if (kind !== 'option') continue
    if (!Object.hasOwn(globals, name) && !Object.hasOwn(commands[command], name)) throw new Error(`--${name} does not apply to ${command}.`)
    if (seen.has(name)) throw new Error(`Use --${name} once.`)
    seen.add(name)
  }
  return { command, args: positionals.slice(1), values }
}

function table(rows) {
  if (!rows.length) return 'No matches.'
  const widths = rows[0].map((_, i) => Math.max(...rows.map(row => String(row[i] ?? '').length)))
  return rows.map(row => row.map((value, i) => String(value ?? '').padEnd(widths[i])).join('  ').trimEnd()).join('\n')
}

function formatProps(props) {
  if (!props.length) return 'No documented props.'
  const rows = [
    ['Prop', 'Type', 'Default', 'Description'],
    ...props.map(p => [p.name, p.type || 'any', p.default ?? '', p.description || '']),
  ]
  return table(rows)
}

function formatUsages(usages) {
  if (!usages.length) return 'No usages found in app/src/pages/.'
  return table(usages.map(u => [`${u.file}:${u.line}`, u.imports.join(', ')]))
}

function formatTokenValue(t) {
  const showResolved = (raw, res) => res && /^(?:var|calc)\(/.test(raw) ? `${raw} (${res})` : raw
  if (t.value !== undefined) return showResolved(t.value, t.resolved)
  return `light ${showResolved(t.light, t.resolvedLight)}  dark ${showResolved(t.dark, t.resolvedDark)}`
}

function formatShow(part, values) {
  if (values.code) return part.code
  if (values.source) return part.source || 'No source file.'
  if (values.props) return formatProps(part.props)
  if (values.usages) return formatUsages(part.usages)
  const lines = [
    part.title,
    ...(part.description ? [part.description] : []),
    part.docs,
    'Import   ' + part.importLine,
    'Exports  ' + part.exports.join(', '),
    ...(part.stories?.length ? ['Stories  ' + part.stories.join(', ')] : []),
    ...(part.uses?.length ? ['Uses     ' + part.uses.map(s => s.split('/').at(-1)).join(', ')] : []),
    ...(part.usedBy?.length ? ['Used by  ' + part.usedBy.map(s => s.split('/').at(-1)).join(', ')] : []),
  ]
  if (part.props?.length) {
    lines.push('', 'Props', formatProps(part.props))
  }
  if (part.usages?.length) {
    lines.push('', 'Product usages', formatUsages(part.usages))
  }
  lines.push('', part.code)
  return lines.join('\n')
}

function formatRecipe(recipe) {
  return [
    `${recipe.name}  (${recipe.title})`,
    recipe.summary,
    '',
    `Import   import { ${recipe.imports.join(', ')} } from '../../design-system'`,
    '',
    recipe.code,
    '',
    'Shortcuts',
    ...recipe.shortcuts.map(s => `  ${s.keys.padEnd(22)} ${s.action}`),
    '',
    'Layout rules',
    ...recipe.layoutRules.map(rule => `  - ${rule}`),
    '',
    'States   ' + recipe.states.join(', '),
  ].join('\n')
}

function formatAudit(result) {
  const lines = []
  for (const f of result.findings) {
    lines.push(`${f.file}:${f.line}  ${f.severity.padEnd(7)}  ${f.rule.padEnd(24)}  ${f.message}`)
    if (f.fix) lines.push(`  Fix: ${f.fix}`)
  }
  if (lines.length) lines.push('')
  lines.push(`Audit ${result.passed ? 'passed' : 'failed'}: score ${result.score}/100 (${result.filesChecked} files, ${result.summary.errors} errors, ${result.summary.warnings} warnings, ${result.durationMs}ms)`)
  return lines.join('\n')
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
      const matches = await parts(app, arg, values.layer, values.for)
      return print(matches, table(matches.map(p => [p.title, p.exports.join(', '), p.description || ''])))
    }
    case 'show': {
      const details = values.json || !(values.code || values.source || values.props)
      const part = await showPart(app, arg, { details })
      return print(part, formatShow(part, values))
    }
    case 'tokens': {
      const matches = await tokens(app, arg ?? '', values.category)
      return print(matches, table(matches.map(t => [t.name, t.category, formatTokenValue(t), t.role])))
    }
    case 'parity': {
      const matches = await parityRoles(app, arg ?? '', values.check)
      return print(matches, table([
        ['Class', 'Check', 'Linear value', 'Spec role', 'Part', 'Use'],
        ...matches.map(r => [r.selector, r.check, r.linear, r.role ?? r.unmeasured, r.part + (r.scope === 'page' ? ' (page)' : ''), r.use]),
      ]))
    }
    case 'icons': {
      const matches = await semanticIcons(app, arg ?? '')
      return print(matches, table(matches.map(i => [i.name, i.tags.join(', ')])))
    }
    case 'routes': {
      const matches = routes(app).filter(r => includes(r.path) || includes(r.area))
      return print(matches, table(matches.map(r => [r.path, 'src/pages/' + r.area + '/' + r.entry])))
    }
    case 'recipe': {
      if (!arg) {
        const list = listRecipes()
        return print(list, table(list.map(r => [r.name, r.summary])))
      }
      const recipe = getRecipe(arg)
      return print(recipe, formatRecipe(recipe))
    }
    case 'audit': {
      const result = await audit(app, args, { changed: !!values.changed, strict: !!values.strict })
      print(result, formatAudit(values.quiet ? { ...result, findings: result.findings.filter(f => f.severity === 'error') } : result))
      if (!result.passed) process.exitCode = 1
      return
    }
    case 'check': {
      const result = await check(app, args, name => { if (!values.json) console.log(name) }, {
        noBuild: !!values['no-build'],
        storybookDir: values['storybook-dir'],
      })
      return print(result, `${result.checks.length} checks passed.`)
    }
  }
}

try {
  await main()
} catch (error) {
  const message = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(error.code)
    ? 'Install the app dependencies with bun install --frozen-lockfile --cwd app.\n' + error.message : error.message
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message }) : 'legan-ds: ' + message)
  process.exitCode = 1
}
