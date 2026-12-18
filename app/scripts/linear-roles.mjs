import { readFile } from 'node:fs/promises'

const TYPE_FIELDS = ['size', 'lineHeight', 'weight', 'letterSpacing', 'opticalSize', 'features', 'numeric']
const SCOPES = ['part', 'page']

export const readSpec = async () => JSON.parse(await readFile(new URL('./linear-spec.json', import.meta.url), 'utf8'))
export const readTable = async () => JSON.parse(await readFile(new URL('./linear-roles.json', import.meta.url), 'utf8'))

export const measuredAt = (spec, path) => path.split('.').reduce((value, key) => value?.[key], spec.measured)

function expectedFor(spec, entry, checks) {
  const where = `${entry.selector} (${entry.check})`
  if (!Object.hasOwn(checks, entry.check)) throw new Error(`${where}: check must be one of ${Object.keys(checks).join(', ')}`)
  if (!SCOPES.includes(entry.scope)) throw new Error(`${where}: scope must be ${SCOPES.join(' or ')}`)
  for (const field of ['selector', 'role', 'part', 'use', 'witness']) {
    if (typeof entry[field] !== 'string' || !entry[field].trim()) throw new Error(`${where}: ${field} is required`)
  }
  const base = measuredAt(spec, entry.role)
  if (base === undefined) throw new Error(`${where}: role ${entry.role} is not under measured in linear-spec.json`)
  const overrides = Object.entries(entry.with ?? {}).map(([field, path]) => {
    const value = measuredAt(spec, path)
    if (value === undefined) throw new Error(`${where}: with.${field} ${path} is not under measured in linear-spec.json`)
    return [field, value]
  })
  if (entry.check !== 'type') {
    if (typeof base !== 'number' || overrides.length) throw new Error(`${where}: role ${entry.role} must be one measured number`)
    return base
  }
  const expected = { ...base, ...Object.fromEntries(overrides) }
  if (typeof expected !== 'object' || typeof expected.size !== 'number' || typeof expected.weight !== 'number') {
    throw new Error(`${where}: role ${entry.role} must give a size and a weight`)
  }
  return Object.fromEntries(TYPE_FIELDS.filter(field => expected[field] != null).map(field => [field, expected[field]]))
}

export function resolveRoles(spec, table) {
  return table.roles.map(entry => ({
    ...entry,
    label: entry.role + Object.entries(entry.with ?? {}).map(([field, path]) => ` with ${field} from ${path}`).join(''),
    expected: expectedFor(spec, entry, table.checks),
  }))
}

export function describeExpected(role) {
  if (role.check !== 'type') return role.expected + 'px'
  const e = role.expected
  return [
    e.size + 'px' + (e.lineHeight ? '/' + e.lineHeight + 'px' : '') + ' ' + e.weight,
    e.letterSpacing != null && 'tracking ' + e.letterSpacing + 'px',
    e.opticalSize && 'opsz ' + e.opticalSize,
    e.features && e.features.join(' '),
    e.numeric,
  ].filter(Boolean).join(', ')
}

export const loadRoles = async () => resolveRoles(await readSpec(), await readTable())
