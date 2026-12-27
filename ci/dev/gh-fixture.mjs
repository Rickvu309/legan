import { execSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { join } from 'node:path'

export function fakeGh(args, { cwd, env }) {
  fs.appendFileSync(env.FAKE_GH_LOG, JSON.stringify(args) + '\n')
  const rules = JSON.parse(fs.readFileSync(env.FAKE_GH_RULES, 'utf8'))
  const usedFile = env.FAKE_GH_RULES + '.used'
  const used = fs.existsSync(usedFile) ? JSON.parse(fs.readFileSync(usedFile, 'utf8')) : []
  const joined = args.join(' ')
  const route = args[0] === 'api' && !args.includes('-X') ? args[1].replace('repos/{owner}/{repo}/', '') : ''
  const read = /^pulls\?state=\w+&head=\{owner\}%3A/.test(route) ? 'list' : /^pulls\/\d+$/.test(route) ? 'view' : ''
  const checksOf = route.match(/^(?:commits\/(\w+)\/(check-runs|status)\?|actions\/(runs)\?head_sha=(\w+)&)/)
  const at = rules.findIndex((r, i) => (r.read ? r.read === read : joined.startsWith(r.args)) && !(r.once && used.includes(i)))
  const seenFile = env.FAKE_GH_RULES + '.seen'
  const HEAD = 'a'.repeat(40)
  const rest = v => ({
    node_id: v.id, number: v.number, html_url: v.url, title: v.title,
    state: v.state === 'OPEN' || !v.state ? 'open' : 'closed', merged_at: v.state === 'MERGED' ? '2026-12-18T11:00:00Z' : null,
    base: { ref: v.baseRefName ?? 'main' }, head: { ref: v.headRefName ?? 'feat/land', sha: v.headRefOid === undefined ? HEAD : v.headRefOid },
    auto_merge: v.autoMergeRequest ?? null,
  })
  if (checksOf && at === -1) {
    const seen = JSON.parse(fs.readFileSync(seenFile, 'utf8'))
    if ((checksOf[1] ?? checksOf[4]) !== seen.head) return { stderr: 'gh: No commit found for SHA (HTTP 422)\n', status: 1 }
    const page = Number(route.match(/[?&]page=(\d+)/)[1])
    const part = list => list.slice((page - 1) * 100, page * 100)
    const lower = value => value ? value.toLowerCase() : null
    const only = route.match(/[?&]check_name=([^&]+)/)?.[1]
    const runs = seen.rollup.filter(c => c.__typename === 'CheckRun' && (!only || c.name === decodeURIComponent(only)))
    const names = [...new Set(runs.map(c => c.workflowName).filter(Boolean))]
    const body = JSON.stringify(checksOf[2] === 'check-runs'
      ? { check_runs: part(runs.map(c => ({ name: c.name, status: lower(c.status), conclusion: lower(c.conclusion), started_at: c.startedAt, details_url: c.detailsUrl, check_suite: { id: names.indexOf(c.workflowName) + 1 } }))) }
      : checksOf[2] === 'status'
        ? { statuses: part(seen.rollup.filter(c => c.__typename === 'StatusContext').map(c => ({ context: c.context, state: lower(c.state), target_url: c.targetUrl }))) }
        : { workflow_runs: part(names.map((name, i) => ({ name, check_suite_id: i + 1, event: name === 'remote' ? 'workflow_dispatch' : 'pull_request' }))) })
    const etag = '"' + createHash('sha1').update(route + body).digest('hex') + '"'
    const same = args.includes('If-None-Match: ' + etag)
    if (same) fs.appendFileSync(env.FAKE_GH_LOG + '.free', route + '\n')
    const stdout = 'HTTP/2.0 ' + (same ? '304 Not Modified' : '200 OK') + '\r\nEtag: ' + etag + '\r\n\r\n' + (same ? '' : body)
    return { stdout, status: same ? 1 : 0 }
  }
  if (at === -1) return { stderr: 'fake gh has no rule for: ' + joined + '\n', status: 9 }
  const rule = rules[at]
  if (rule.once) fs.writeFileSync(usedFile, JSON.stringify([...used, at]))
  if (rule.read && !rule.status) {
    const said = JSON.parse(rule.run ? execSync(rule.run, { cwd, env, encoding: 'utf8', shell: '/bin/sh' }) : rule.stdout)
    if (read === 'view') fs.writeFileSync(seenFile, JSON.stringify({ head: rest(said).head.sha, rollup: said.statusCheckRollup ?? [] }))
    const stdout = JSON.stringify(read === 'list' ? said.map(rest) : { ...rest(said), mergeable_state: (said.mergeStateStatus ?? 'unknown').toLowerCase() })
    return { stdout, status: 0 }
  }
  if (rule.shell) execSync(rule.shell, { cwd, env, stdio: 'ignore' })
  if (rule.mkdir) { const dir = args[args.indexOf('--dir') + 1]; for (const f of rule.mkdir) { fs.mkdirSync(join(dir, f), { recursive: true }); fs.writeFileSync(join(dir, f, 'shot.png'), 'png') } }
  let stdout = ''
  if (rule.runsFor) {
    const sent = fs.readFileSync(env.FAKE_GH_LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(c => c.includes('POST'))
    const request = sent.find(a => a.startsWith('inputs[request]=')).split('=')[1]
    stdout = JSON.stringify({ workflow_runs: [{ id: 99, display_title: 'remote site r-other' }, { id: rule.runsFor, display_title: 'remote site ' + request }] })
  }
  if (rule.stdoutFile) stdout += fs.readFileSync(rule.stdoutFile, 'utf8')
  if (rule.run) stdout += execSync(rule.run, { cwd, env, encoding: 'utf8', shell: '/bin/sh' })
  stdout += (rule.stdout ?? '').replace(/RESET_IN_(\d+)/, (_, seconds) => Math.ceil(Date.now() / 1000) + Number(seconds))
  return { stdout, stderr: rule.stderr ?? '', status: rule.status ?? 0 }
}

export function spawnFixture(cmd, args, options) {
  return cmd === 'gh' ? fakeGh(args, options) : spawnSync(cmd, args, options)
}

export const executable = `#!/usr/bin/env node
import { fakeGh } from ${JSON.stringify(import.meta.url)}
const result = fakeGh(process.argv.slice(2), { cwd: process.cwd(), env: process.env })
process.stdout.write(result.stdout ?? '')
process.stderr.write(result.stderr ?? '')
process.exitCode = result.status
`
