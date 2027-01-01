import { join } from 'node:path'
import { sha256 } from '../data/files.mjs'
import { backupProblem, losses, schemaSince } from './schema.mjs'
import { gitIn, partsAt } from './state.mjs'

const SHA = /^[0-9a-f]{40}$/

export function planRelease(root, live, target, rollback = false) {
  const git = gitIn(root)
  for (const sha of [...Object.values(live), target]) {
    if (!SHA.test(sha)) throw new Error('Unknown production version or target')
    git('merge-base', '--is-ancestor', sha, 'origin/main')
  }
  if (live.docs) {
    if (rollback) throw new Error('Use Wrangler for a docs rollback after pausing docs')
    git('merge-base', '--is-ancestor', live.docs, target)
    const due = Boolean(git('diff', '--name-only', live.docs, target, '--', 'docs-site', 'app/src/design-system', 'app/package.json', 'app/bun.lock'))
    return { due, expected: { docs: target }, review: [] }
  }
  const { site, backend } = partsAt(root, { site: { commit: live.site }, backend: { commit: live.backend } }, target)
  if (rollback) {
    for (const sha of [live.site, live.backend]) git('merge-base', '--is-ancestor', target, sha)
    return { due: true, backup: true, review: [], expected: { site: target, backend: target } }
  }
  if (site.newer || backend.newer) throw new Error('A live component is newer than this release')
  const review = !backend.migrations.length ? [] : schemaSince(root, live.backend, target).flatMap(({ path, unsafe }) => {
    const why = [...new Set([...unsafe, ...losses(git('show', target + ':' + path))])]
    return why.length ? [path + ' ' + why.join(' and ')] : []
  })
  return {
    due: site.needs || backend.needs,
    backup: backend.migrations.length > 0,
    expected: { site: site.needs ? target : live.site, backend: backend.needs ? target : live.backend },
    review,
  }
}

export function reviewProblem(work, operation, target) {
  if (!work.review.length || operation === 'approve') return null
  return `A person must review this release first: ${work.review.join('; ')}. Then run Production with approve and commit ${target}`
}

export async function checkedBackup(report, folder) {
  if (!report.ok || backupProblem(report.name, Date.now(), 'migration') || report.path !== join(folder, report.name) || !(report.bytes > 0)) throw new Error('Missing or invalid backup')
  const got = await sha256(report.path)
  if (got.size !== report.bytes || got.sha256 !== report.sha256) throw new Error('Backup checksum or size mismatch')
  return report.name
}

const UNATTENDED = ['auto', 'release']

export async function release({ operation, target, store, read, plan, isOlder, prepare, perform, say }) {
  const state = operation === 'plan' ? null : await store.state()
  if (operation === 'pause') {
    await store.write({ ...state, paused: true })
    say('Paused until a manual resume')
    return 'paused'
  }
  const isUnattended = UNATTENDED.includes(operation)
  if (isUnattended && state.paused) {
    say('Releases are paused. Review production, then resume.')
    return 'paused'
  }
  const live = await read()
  say('Live ' + JSON.stringify(live))
  const rollback = operation === 'rollback'
  const paused = { ...state, paused: true, target }
  if (isUnattended && Object.entries(live).some(([name, sha]) => state.live?.[name] && isOlder(sha, state.live[name]))) {
    await store.write(paused)
    throw new Error('Production was rolled back outside this workflow. Releases are paused until a person resumes them')
  }
  const work = plan(live, target, rollback)
  say('Plan ' + JSON.stringify(work))
  if (operation === 'plan') return 'none'
  if (!isUnattended && !['resume', 'approve', 'rollback'].includes(operation)) throw new Error('Unknown operation')
  const problem = reviewProblem(work, operation, target)
  if (problem) throw new Error(problem)
  if (!work.due) {
    if (!isUnattended) await store.write({ ...state, paused: false, live, target })
    say('No release needed')
    return isUnattended ? 'none' : 'ready'
  }
  if (rollback) await store.write(paused)
  await store.restore(state.hash, state.slot)
  const ready = await prepare(work)
  await store.write(paused)
  await perform(work, ready)
  const actual = await read()
  if (Object.entries(work.expected).some(([name, sha]) => actual[name] !== sha)) throw new Error('Production did not reach the planned versions. Releases are paused')
  const slot = state.slot === 1 ? 0 : 1
  const hash = await store.save(slot)
  await store.write({ paused: rollback, live: work.expected, target, slot, hash })
  say(rollback ? 'Rolled back. Releases remain paused.' : 'Released and verified.')
  return rollback ? 'paused' : 'released'
}
