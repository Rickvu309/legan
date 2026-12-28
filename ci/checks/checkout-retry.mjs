import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const yaml = createRequire(new URL('../../app/package.json', import.meta.url))('yaml')
const failed = "steps.checkout.outcome == 'failure'"
const cleanup = { if: failed, shell: 'bash', run: 'shopt -s dotglob nullglob && rm -rf -- ./*' }

export const summary = 'each checkout gets two minutes and one clean retry with the same inputs'
export const fix = 'start the job with the checkout, cleanup and retry steps from ci.yml, sharing the checkout inputs between attempts.'

export function check({ root }) {
  const dir = join(root, '.github/workflows')
  return readdirSync(dir).filter(file => /\.ya?ml$/.test(file)).flatMap(file => {
    const { jobs } = yaml.parse(readFileSync(join(dir, file), 'utf8'))
    return Object.entries(jobs).flatMap(([name, { steps = [] }]) => {
      const attempts = steps.filter(step => step.uses?.startsWith('actions/checkout@'))
      if (!attempts.length) return []
      const { uses, with: inputs } = attempts[0]
      const checkout = { uses, 'timeout-minutes': 2 }
      if (inputs) checkout.with = inputs
      const expected = [
        { ...checkout, id: 'checkout', 'continue-on-error': true },
        cleanup,
        { ...checkout, if: failed },
      ]
      if (attempts.length === 2 && /^actions\/checkout@[a-f0-9]{40}$/.test(uses) && isDeepStrictEqual(steps.slice(0, 3), expected)) return []
      return [`${file} ${name}: expected a pinned checkout and one clean retry after failure.`]
    })
  })
}
