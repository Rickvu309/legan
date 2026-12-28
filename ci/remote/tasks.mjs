import { checkTargets } from '../proof/targets.mjs'
import { GROUPS } from '../journeys-lane.mjs'
import { MAX_SHARDS } from '../stories.mjs'
import { LANE_TASKS, LIMITS } from './lanes.mjs'
import { publicSite, siteRefusal } from './site.mjs'

export const MOST_PARTS = Math.max(LIMITS.shards, ...Object.values(MAX_SHARDS))
export const VERIFY_TASKS = ['journey', 'drive']
export const TASKS = [...LANE_TASKS, ...VERIFY_TASKS, 'bench', 'proof']

const BROWSER = new Set(['ui', 'stories', 'a11y', 'parity', 'cli', 'site', 'docs', 'journeys', 'journey', 'drive', 'bench', 'proof'])
const INSTALLS = {
  server: ['server'],
  runner: ['runner'],
  site: ['site', 'server'],
  docs: ['docs-site'],
  image: ['.railway'],
  journeys: ['server'],
  factory: ['server'],
  journey: ['server'],
  drive: ['server'],
}

const OPTION_KEYS = {
  ui: ['only'],
  stories: ['only', 'shard', 'machines'],
  a11y: ['only', 'shard', 'machines'],
  parity: ['only', 'shard', 'machines'],
  server: ['files', 'machines'],
  journey: ['journey'],
  drive: ['steps', 'site'],
  bench: ['rounds', 'issues'],
  proof: ['targets'],
}

const SERVER_TEST = /^(?:server\/)?(src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.test\.ts)$/
const CONTROL = /[\u0000-\u001f\u007f]/

export function serverTestPath(path) {
  const found = String(path).match(SERVER_TEST)
  if (!found || found[1].split('/').some(part => part === '..' || part === '.')) return null
  return found[1]
}

export function storyPattern(pattern) {
  const text = String(pattern)
  if (!text || text.length > LIMITS.only || CONTROL.test(text)) return null
  try {
    new RegExp(text, 'i')
  } catch {
    return null
  }
  return text
}

export function shardOf(text) {
  const found = String(text).match(/^(\d{1,2})\/(\d{1,2})$/)
  if (!found) return null
  const [k, n] = found.slice(1).map(Number)
  return k >= 1 && k <= n && n <= MOST_PARTS ? `${k}/${n}` : null
}

const whole = (value, [min, max]) => Number.isInteger(value) && value >= min && value <= max

export function checkTask({ task, options = {}, journeys = [] }) {
  const problems = []
  if (!TASKS.includes(task)) return { problems: [`No task ${task}. The tasks are ${TASKS.join(', ')}.`] }
  if (!options || typeof options !== 'object' || Array.isArray(options)) return { problems: ['The options are not a JSON object.'] }
  const allowed = OPTION_KEYS[task] ?? []
  for (const key of Object.keys(options)) if (!allowed.includes(key)) problems.push(`${task} takes no option ${key}${allowed.length ? `; it takes ${allowed.join(', ')}` : ''}.`)
  const clean = {}
  if (options.only !== undefined) {
    clean.only = storyPattern(options.only)
    if (!clean.only) problems.push(`only must be a regular expression of at most ${LIMITS.only} characters with no control characters.`)
  }
  if (options.shard !== undefined) {
    clean.shard = shardOf(options.shard)
    if (!clean.shard) problems.push(`shard must be k/n with 1 <= k <= n <= ${MOST_PARTS}.`)
  }
  if (options.machines !== undefined) {
    if (!whole(options.machines, [2, LIMITS.shards])) problems.push(`--machines takes a whole number from 2 to ${LIMITS.shards}.`)
    else if (options.shard !== undefined) problems.push('--machines cannot be combined with --shard.')
    else if (options.files !== undefined) problems.push('--machines splits the full server suite and cannot be combined with test files.')
    else clean.machines = options.machines
  }
  if (options.files !== undefined) {
    const files = Array.isArray(options.files) ? options.files : null
    clean.files = files?.map(serverTestPath) ?? []
    if (!files || !files.length || files.length > LIMITS.files) problems.push(`files must be a list of 1 to ${LIMITS.files} server test files.`)
    else files.forEach((file, at) => {
      if (!clean.files[at]) problems.push(`${JSON.stringify(file)} is not a server test file such as src/modules/work/work.test.ts.`)
    })
  }
  if (task === 'journey') {
    if (!journeys.includes(options.journey) && !Object.hasOwn(GROUPS, options.journey ?? '')) problems.push(`journey must be one of ${journeys.join(', ')}, or a group of them: ${Object.keys(GROUPS).join(', ')}.`)
    else clean.journey = options.journey
  }
  if (task === 'drive') {
    const steps = Array.isArray(options.steps) ? options.steps : null
    if (!steps || !steps.length || steps.length > LIMITS.steps) problems.push(`steps must be a list of 1 to ${LIMITS.steps} drive steps.`)
    else if (steps.some(step => typeof step !== 'string' || !step.trim() || step.length > LIMITS.step || CONTROL.test(step))) problems.push(`Each step is one line of text of at most ${LIMITS.step} characters.`)
    else clean.steps = steps
    if (options.site !== undefined) {
      clean.site = publicSite(options.site)
      if (!clean.site) problems.push(siteRefusal(options.site))
    }
  }
  if (task === 'proof') {
    const checked = checkTargets(options.targets)
    problems.push(...checked.problems)
    if (!checked.problems.length) clean.targets = checked.targets
  }
  if (task === 'bench') {
    clean.rounds = options.rounds ?? 5
    clean.issues = options.issues ?? 2000
    if (!whole(clean.rounds, LIMITS.rounds)) problems.push(`rounds must be a whole number from ${LIMITS.rounds.join(' to ')}.`)
    if (!whole(clean.issues, LIMITS.issues)) problems.push(`issues must be a whole number from ${LIMITS.issues.join(' to ')}.`)
  }
  return { problems, task, options: clean }
}

export function planOf({ task, options }) {
  return {
    browser: BROWSER.has(task),
    install: task === 'proof' && options.targets?.some(target => target.steps) ? ['server'] : task === 'drive' && options.site ? [] : INSTALLS[task] ?? [],
    label: describeTask({ task, options }),
  }
}

export function describeTask({ task, options = {} }) {
  const parts = [task]
  if (options.journey) parts.push(options.journey)
  if (options.only) parts.push(`--only ${options.only}`)
  if (options.machines) parts.push(`--machines ${options.machines}`)
  if (options.shard) parts.push(`--shard ${options.shard}`)
  if (options.files) parts.push(...options.files)
  if (options.targets) parts.push(`${options.targets.length} target${options.targets.length === 1 ? '' : 's'}`)
  if (options.steps) parts.push(`${options.steps.length} step${options.steps.length === 1 ? '' : 's'}`)
  if (options.site) parts.push(`on ${new URL(options.site).host}`)
  if (task === 'bench') parts.push(`--rounds ${options.rounds} --issues ${options.issues}`)
  return parts.join(' ')
}

export function laneArgs({ task, options = {} }) {
  if (!LANE_TASKS.includes(task)) return null
  return [
    'ci/run.mjs', task,
    ...(options.only ? ['--only', options.only] : []),
    ...(options.shard ? ['--shard', options.shard] : []),
    ...(options.noBuild ? ['--no-build'] : []),
    ...(options.files ?? []),
  ]
}

export function scratchRef({ branch, task, sha }) {
  const name = String(branch || `detached-${String(sha).slice(0, 7)}`)
    .replace(/[^A-Za-z0-9._/-]+/g, '-')
    .split('/').map(part => part.replace(/^[.-]+|[.-]+$|\.lock$/g, '').replace(/\.\.+/g, '.')).filter(Boolean).join('/')
  if (!name) throw new Error('This checkout has no branch name to name the scratch ref after.')
  return `remote/${name}/${task}`
}
