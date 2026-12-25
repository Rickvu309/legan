export const HALVED = {
  'dev-tests': { holds: file => file.startsWith('ci/dev/'), half: '^[l-z]' },
  'move-tests': { holds: file => file === 'ci/ops/move.test.mjs', half: 'asks Cloudflare too|a deploy that brings a new address' },
}

export const PARTS = ['checks', 'tests', ...Object.keys(HALVED)]

const partOf = file => Object.keys(HALVED).find(part => HALVED[part].holds(file)) ?? 'tests'

export const filesOf = (part, files) => files.filter(file => partOf(file) === part)

export const partsOf = tests => PARTS.filter(part => part === 'checks' || filesOf(part, tests).length > 0)

export const runnable = name => PARTS.includes(name)
