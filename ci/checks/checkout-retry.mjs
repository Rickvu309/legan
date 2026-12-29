import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const yaml = createRequire(new URL('../../app/package.json', import.meta.url))('yaml')
const failed = "steps.checkout.outcome == 'failure'"
const cleanup = { if: failed, shell: 'bash', run: 'shopt -s dotglob nullglob && rm -rf -- ./*' }
const workflow = path => yaml.parse(readFileSync(path, 'utf8'))
const script = workflow(new URL('../../.github/workflows/ci.yml', import.meta.url)).jobs.changes.steps[3].run

export const summary = 'each checkout gets one clean retry followed by a one-minute Git fallback'
export const fix = 'start the job with the checkout, cleanup, retry and Git fallback from ci.yml, sharing inputs between attempts.'

function fallback(inputs = {}, pullRequest) {
  const step = { if: "steps.retry.outcome == 'failure'", 'timeout-minutes': 1, shell: 'bash', run: script }
  const env = {}
  if (pullRequest) env.PR_HEAD = '${{ github.event.pull_request.head.sha }}'
  if (inputs['fetch-depth'] !== undefined) env.DEPTH = inputs['fetch-depth']
  if (inputs['sparse-checkout']) env.SPARSE = inputs['sparse-checkout']
  if (inputs.ref) env.REF = inputs.ref
  if (Object.keys(env).length) step.env = env
  return step
}

export function check({ root }) {
  const dir = join(root, '.github/workflows')
  return readdirSync(dir).filter(file => /\.ya?ml$/.test(file)).flatMap(file => {
    const { jobs, on } = workflow(join(dir, file))
    return Object.entries(jobs).flatMap(([name, { steps = [] }]) => {
      const attempts = steps.filter(step => step.uses?.startsWith('actions/checkout@'))
      if (!attempts.length) return []
      const { uses, with: inputs } = attempts[0]
      const checkout = { uses, 'timeout-minutes': 2, 'continue-on-error': true }
      if (inputs) checkout.with = inputs
      const expected = [
        { ...checkout, id: 'checkout' },
        cleanup,
        { ...checkout, id: 'retry', if: failed },
        fallback(inputs, Object.hasOwn(on ?? {}, 'pull_request')),
      ]
      if (attempts.length === 2 && /^actions\/checkout@[a-f0-9]{40}$/.test(uses) && isDeepStrictEqual(steps.slice(0, 4), expected)) return []
      return [`${file} ${name}: expected a pinned checkout, one clean retry and a Git fallback after failure.`]
    })
  })
}
