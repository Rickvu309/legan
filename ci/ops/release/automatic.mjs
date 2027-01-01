import { join } from 'node:path'
import { sha256 } from '../data/files.mjs'
import { backupProblem, schemaSince } from './schema.mjs'
import { gitIn, partsAt } from './state.mjs'

const SHA = /^[0-9a-f]{40}$/

export function planRelease(root, live, target, rollback = false) {
  const git = gitIn(root)
  for (const sha of [...Object.values(live), target]) {
    if (!SHA.test(sha)) throw new Error('Unknown production version or target')
    git('merge-base', '--is-ancestor', sha, 'origin/main')
  }
  const changed = (from, ...paths) => Boolean(git('diff', '--name-only', from, target, '--', ...paths))
  if (live.docs) {
    if (rollback) throw new Error('Use Wrangler for a docs rollback after pausing docs')
    git('merge-base', '--is-ancestor', live.docs, target)
    const due = changed(live.docs, 'docs-site', 'app/src/design-system', 'app/package.json', 'app/bun.lock')
    const review = changed(live.docs, 'docs-site/wrangler.jsonc') ? ['docs routing change'] : []
    return { due, expected: { docs: target }, review }
  }
  const { site, backend } = partsAt(root, { site: { commit: live.site }, backend: { commit: live.backend } }, target)
  if (rollback) {
    for (const sha of [live.site, live.backend]) git('merge-base', '--is-ancestor', target, sha)
    return { due: true, backup: true, review: [], expected: { site: target, backend: target } }
  }
  if (site.newer || backend.newer) throw new Error('A live component is newer than this release')
  const review = []
  if (changed(live.site, 'site/wrangler.jsonc', 'site/worker/addresses.js') ||
      changed(live.backend, 'server/src/platform/products.json', 'server/src/modules/identity/address.json')) review.push('routing change')
  if (backend.migrations.length) {
    for (const migration of schemaSince(root, live.backend, target)) {
      const sql = git('show', target + ':' + migration.path)
      const additive = sql.split(';').filter(statement => statement.trim()).every(statement =>
        /^\s*(create\s+(table|index)\s+|alter\s+table\s+\w+\s+add\s+column\s+)/i.test(statement) &&
        !/\b(drop|rename|truncate|delete|update|insert|execute|as\s+select|alter\s+column)\b/i.test(statement))
      if (!additive || migration.unsafe.length || migration.requiredColumn) review.push(migration.path)
    }
  }
  return {
    due: site.needs || backend.needs,
    backup: backend.migrations.length > 0,
    expected: { site: site.needs ? target : live.site, backend: backend.needs ? target : live.backend },
    review,
  }
}

export async function checkedBackup(report, folder) {
  if (!report.ok || backupProblem(report.name, Date.now(), 'migration') || report.path !== join(folder, report.name) || !(report.bytes > 0)) throw new Error('Missing or invalid backup')
  const got = await sha256(report.path)
  if (got.size !== report.bytes || got.sha256 !== report.sha256) throw new Error('Backup checksum or size mismatch')
  return report.name
}

export async function release({ operation, target, store, read, plan, perform, say }) {
  const state = operation === 'plan' ? null : await store.state()
  if (operation === 'pause') {
    await store.write({ ...state, paused: true })
    return say('Paused until a manual resume')
  }
  if (operation === 'auto' && state.paused) return say('Automatic releases paused. Review production before resuming.')
  const live = await read()
  say('Live ' + JSON.stringify(live))
  const rollback = operation === 'rollback'
  const paused = { ...state, paused: true, target }
  if (operation === 'auto' && Object.entries(live).some(([name, sha]) => state.live?.[name] !== sha)) {
    await store.write(paused)
    throw new Error('Production changed outside this workflow. Check for a rollback before resuming.')
  }
  const work = plan(live, target, rollback)
  say('Plan ' + JSON.stringify(work))
  if (operation === 'plan') return
  if (!['auto', 'resume', 'approve', 'rollback'].includes(operation)) throw new Error('Unknown operation')
  if (!work.due && operation === 'auto') return say('No release needed')
  await store.write(paused)
  if (work.review.length && operation !== 'approve') throw new Error('Review the plan and approve this exact commit: ' + target)
  let { slot, hash } = state
  if (work.due) {
    await store.restore(hash, slot)
    await perform(work)
    const actual = await read()
    if (Object.entries(work.expected).some(([name, sha]) => actual[name] !== sha)) throw new Error('Production did not reach the planned versions')
    slot = slot === 1 ? 0 : 1
    hash = await store.save(slot)
  }
  await store.write({ paused: rollback, live: work.due ? work.expected : live, target, slot, hash })
  say(rollback ? 'Rolled back. Automatic releases remain paused.' : 'Verified. Automatic releases ready.')
}
