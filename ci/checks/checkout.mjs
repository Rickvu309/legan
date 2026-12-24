import { readFileSync, readdirSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import { closure, isFile } from '../tests.mjs'

const YAML = createRequire(join(import.meta.dirname, '../../app/package.json'))('yaml')
const WORKFLOWS = '.github/workflows'

export const summary = 'a workflow that checks out part of the repository has every file its scripts load'
export const fix = 'import the few names the script needs from a module that reads nothing, or add the file to the sparse-checkout list of that job.'

const SCRIPT = /\bnode\s+(?:-[\w-]+(?:=\S+)?\s+)*["']?([\w./-]+\.[cm]?js)\b/g
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^import\s+)['"]([^'"]+)['"]/gm
const NAMED = /['"`]((?:\.{1,2}\/)*[\w.@-]+(?:\/[\w.@-]+)*\.\w+)['"`]/g

const holds = (patterns, path) => patterns.some(pattern => pattern.includes('/')
  ? path === pattern || path.startsWith(`${pattern}/`)
  : path.split('/').includes(pattern))

function needs(root, script) {
  const files = new Map([[script, null]])
  const packages = []
  for (const module of closure(root, script)) {
    files.set(module, files.get(module) ?? null)
    if (!/\.[cm]?js$/.test(module)) continue
    const text = readFileSync(join(root, module), 'utf8')
    for (const [, name] of text.matchAll(IMPORT)) if (!name.startsWith('.') && !isBuiltin(name)) packages.push({ name, module })
    for (const [, name] of text.matchAll(NAMED)) {
      for (const path of [normalize(join(dirname(module), name)), normalize(name)]) {
        if (!path.startsWith('..') && !files.get(path) && isFile(join(root, path))) files.set(path, module)
      }
    }
  }
  return { files, packages }
}

export function partialJobs(root) {
  return readdirSync(join(root, WORKFLOWS)).filter(file => /\.ya?ml$/.test(file)).sort().flatMap(file => {
    const { jobs = {} } = YAML.parse(readFileSync(join(root, WORKFLOWS, file), 'utf8')) ?? {}
    return Object.entries(jobs).flatMap(([name, { steps = [] }]) => {
      const checkout = steps.find(step => step.uses?.startsWith('actions/checkout@') && step.with?.['sparse-checkout'])?.with
      if (!checkout) return []
      return [{
        job: `${file} ${name}`,
        cone: checkout['sparse-checkout-cone-mode'] !== false,
        patterns: checkout['sparse-checkout'].split('\n').map(line => line.trim().replace(/^\/|\/$/g, '')).filter(Boolean),
        scripts: [...new Set(steps.flatMap(step => [...(step.run ?? '').matchAll(SCRIPT)].map(([, script]) => normalize(script))))],
      }]
    })
  })
}

export function check({ root }) {
  return partialJobs(root).flatMap(({ job, cone, patterns, scripts }) => {
    const unread = patterns.filter(pattern => /[*?[\]!\\]/.test(pattern))
    if (cone || unread.length) return [`${job}: this check reads only a plain list of paths with sparse-checkout-cone-mode: false.`]
    return scripts.flatMap(script => {
      const { files, packages } = needs(root, script)
      return [
        ...[...files].filter(([path]) => !holds(patterns, path)).map(([path, by]) => `${job}: node ${script} needs ${path}${by ? `, named in ${by},` : ''} and the checkout does not hold it.`),
        ...packages.map(({ name, module }) => `${job}: node ${script} needs the package ${name}, imported in ${module}, and the job installs none.`),
      ]
    })
  })
}
