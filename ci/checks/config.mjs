import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LIST, readList, settingOf } from '../products.mjs'

export const summary = 'every variable config.ts reads is in .railway/railway.ts and the deploy table, and they name nothing else'
export const fix = 'add the name to the schema in server/src/platform/config.ts, to env or variables.ignore in .railway/railway.ts, and as a row of the variable table in docs/LEGAN-DEPLOY.md, or remove it from all three.'

export const FILES = { config: 'server/src/platform/config.ts', railway: '.railway/railway.ts', deploy: 'docs/LEGAN-DEPLOY.md' }
const SET_BY_RAILWAY = ['PORT', 'RAILWAY_GIT_COMMIT_SHA']
const READ_BY_RAILWAY = ['RAILWAY_RUN_UID']
const KEPT_FOR_A_ROLLBACK = ['TASK_ORIGIN', 'FACTORY_ORIGIN']
const NAME = '[A-Z][A-Z0-9_]*'

export function configNames(src) {
  const body = src.match(/const schema = z\.object\(\{\n([\s\S]*?)\n\}\)/)?.[1] ?? ''
  return [...body.matchAll(new RegExp(`^  (${NAME}):`, 'gm'))].map(m => m[1])
}

export const handSet = src => [...src.matchAll(/'api\/([A-Z0-9_*]+)'/g)].map(m => m[1])

export const switches = src => [...src.matchAll(new RegExp(`^\\s*(${NAME}): '(?:on|off)',$`, 'gm'))].map(m => m[1])

export function railwayNames(src) {
  const env = src.match(/\benv: \{([\s\S]*?)\}/)?.[1] ?? ''
  return [
    ...[...env.matchAll(new RegExp(`^\\s*(${NAME}):`, 'gm'))].map(m => m[1]),
    ...handSet(src),
  ]
}

export function deployNames(src) {
  const lines = src.split('\n')
  const start = lines.findIndex(l => /^\| Variable \|/.test(l))
  if (start < 0) return []
  const names = []
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break
    const cell = line.split('|')[1]
    names.push(...[...cell.matchAll(new RegExp(`\`(${NAME})\``, 'g'))].map(m => m[1]))
  }
  return names
}

export const productSettings = products => products.map(({ key }) => settingOf(key))

const covers = (pattern, name) => pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name

export function compare({ config, railway, deploy, optional = [], kept = [] }) {
  const problems = []
  if (!config.length) problems.push(`${FILES.config} has no variables in its schema = z.object({ ... }). The check reads the keys there.`)
  if (!deploy.length) problems.push(`${FILES.deploy} has no table that starts with "| Variable |".`)
  for (const name of config) {
    if (!SET_BY_RAILWAY.includes(name) && !railway.some(p => covers(p, name))) problems.push(`${name} is read by ${FILES.config} but missing from ${FILES.railway}.`)
    if (!deploy.includes(name)) problems.push(`${name} is read by ${FILES.config} but has no row in the variable table of ${FILES.deploy}.`)
  }
  for (const name of kept) {
    if (!railway.includes(name)) problems.push(`${name} is missing from ${FILES.railway}. A backend older than ${LIST} reads it, so a rollback needs it.`)
  }
  for (const pattern of railway.filter(name => !optional.includes(name))) {
    if (!READ_BY_RAILWAY.includes(pattern) && !config.some(name => covers(pattern, name))) problems.push(`${pattern} is in ${FILES.railway} but ${FILES.config} does not read it.`)
  }
  for (const name of deploy.filter(name => !optional.includes(name))) {
    if (!config.includes(name)) problems.push(`${name} has a row in ${FILES.deploy} but ${FILES.config} does not read it.`)
  }
  return problems
}

export function check({ root }) {
  const read = file => readFileSync(join(root, file), 'utf8')
  return compare({ config: configNames(read(FILES.config)), railway: railwayNames(read(FILES.railway)), deploy: deployNames(read(FILES.deploy)), optional: productSettings(readList(root).products), kept: KEPT_FOR_A_ROLLBACK })
}
