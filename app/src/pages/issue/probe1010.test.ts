import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const hooks = registerHooks({ load: (url, context, next) => (url.endsWith('/lib/mode.ts') ? { format: 'module', shortCircuit: true, source: 'export const remoteMode = () => true, shownHost = () => ""' } : next(url, context)) })
const { startStore, update, getState } = await import('../../lib/store.ts')
const { dueFields } = await import('../../lib/issueFields.ts')
const { followed } = await import('../../lib/rights/rights.ts')
const { subIssueDefaults } = await import('./creation.ts')
const { asked, createdLine, inTeam, issueOf } = await import('./issueDrafts.ts')
hooks.deregister()

const out: string[] = []
test('old and new page make the same records', () => {
  startStore([])
  let seed = 7
  const pick = <T>(list: readonly T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length]!
  const projects = [{ id: 'a', team: 't1' }, { id: 'b', team: 't2' }]
  let n = 0
  for (let i = 0; i < 20_000; i++) {
    update(s => ({ workspace: { ...s.workspace, isShared: pick([true, false]), role: pick(['Owner', 'Member', 'Admin']) } }) as never)
    const d = { team: pick(['t1', 't2', 't3']), title: pick(['x', ' x ', '']), description: pick(['', ' a\n', '<b>']), status: pick(['triage', 'backlog', 'done']), priority: pick(['none', 'high']), assignee: pick([null, 'mv']), labels: pick([[], ['l', 'k']]), project: pick([null, 'a', 'b', 'gone']), due: pick([null, '2027-01-02', '2026-12-31']), parent: pick([null, 'X-1']), links: pick([[], ['d']]), subs: [], delegate: false, ...pick([{}, { outside: true }, { outside: false }]), ...pick([{}, { importedPrivate: true }]), ...pick([{}, { tool: null }]) } as never as Parameters<typeof issueOf>[0]
    const ready = pick([[], [{ fileId: 'f', name: 'n' }]]) as never[]
    const id = 'X-9', meId = 'mv', f = dueFields(d.due)
    const old = {
      id, team: d.team, title: d.title.trim(), description: asked(d), status: d.status, priority: d.priority,
      assignee: d.assignee, creator: meId, labels: d.labels, project: d.project, ...f, parent: d.parent, ...followed(), links: d.links, ...(d.outside && { outside: true }), ...(d.importedPrivate && { importedPrivate: true }),
      ...(ready.length > 0 && { files: ready }),
    }
    assert.equal(JSON.stringify(issueOf(d, { id, creator: meId, files: ready })), JSON.stringify(old))
    const t = pick(['t1', 't2', 't3'])
    assert.equal(JSON.stringify(inTeam(d, t, projects)), JSON.stringify({ ...d, team: t, project: projects.find(p => p.id === d.project)?.team === t ? d.project : null }))
    n++
  }
  assert.deepEqual(createdLine('X-9', 'mv'), { issue: 'X-9', kind: 'event', who: 'mv', text: 'created the issue' })
  assert.deepEqual(subIssueDefaults({ id: 'X-1', team: 't1', project: null }), { parent: 'X-1', team: 't1', project: null })
  assert.ok(getState())
  out.push(`same ${n}`)
})

const M: [string, string, string, string][] = [
  ['control', '/issue/issueDrafts.ts', 'export const inTeam', 'export const inTeam'],
  ['project kept in another team', '/issue/issueDrafts.ts', '?.team === team ? form.project : null', ' ? form.project : null'],
  ['sub-issue without project', '/issue/creation.ts', '({ parent: id, team, project })', '({ parent: id, team, project: null })'],
  ['title not trimmed', '/issue/issueDrafts.ts', 'form.title.trim(), description', 'form.title, description'],
  ['not alone gives it to me', '/issue/creation.ts', '(solo ? state.session.me : null)', 'state.session.me'],
  ['active is backlog', '/issue/creation.ts', "tab === 'active' ? 'todo' : 'backlog'", "tab === 'active' ? 'backlog' : 'backlog'"],
  ['closed teams offered', '/issue/creation.ts', 'state.teams.filter(availableTeam)', 'state.teams'],
  ['question ignored', '/lib/issueFields.ts', '...inQuestion]', ']'],
  ['deleted ignored', '/lib/issueFields.ts', '...retiredIssues, ', ''],
  ['always followed', '/lib/rights/rights.ts', "may('subscriptions') ? { subscribed: true } : {}", '{ subscribed: true }'],
  ['due without year', '/lib/issueFields.ts', "y !== today().getFullYear() ? `, ${y}` : ''", "''"],
]
test('page mutants', { timeout: 900_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'mut-')), hook = join(dir, 'hook.mjs')
  writeFileSync(hook, `import { registerHooks } from 'node:module'
const [end, from, to] = JSON.parse(process.env.MUT)
registerHooks({ load(url, context, next) { const got = next(url, context); if (!url.endsWith(end)) return got; const s = String(typeof got.source === 'string' ? got.source : Buffer.from(got.source)); if (!s.includes(from)) { console.log('NOT FOUND ' + from); return got } return { ...got, source: s.replace(from, () => to) } } })
`)
  for (const [name, end, from, to] of M) {
    const env: NodeJS.ProcessEnv = { ...process.env, MUT: JSON.stringify([end, from, to]), NODE_OPTIONS: `--import ${hook}` }
    delete env['NODE_TEST_CONTEXT']
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', join(import.meta.dirname, 'issueRules.test.ts')], { env, encoding: 'utf8', timeout: 60_000 })
    out.push(`${status === 0 ? 'GREEN' : 'red'} | ${name} | ${/ℹ pass (\d+)/.exec(stdout)?.[0]} ${/ℹ fail (\d+)/.exec(stdout)?.[0]} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''}`)
  }
})
test('report', () => { console.log('REPORT\n' + out.join('\n') + '\nEND'); assert.fail('REPORT ' + out.join(' // ')) })
