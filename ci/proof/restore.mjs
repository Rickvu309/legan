import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const run = (cmd, args, timeout) => execFileSync(cmd, args, {
  timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
}).trim()

export function restoreStorybook({ targets, repository, scratch, runCommand = run }) {
  if (!targets.some(t => t.story) || targets.some(t => t.route)) return
  try {
    const base = runCommand('git', ['merge-base', 'origin/main', 'HEAD'], 5000)
    if (!/^[0-9a-f]{40}$/.test(base)) return
    const path = `repos/${repository}/actions/workflows/ci.yml/runs?event=push&branch=main&head_sha=${base}&per_page=1`
    const { workflow_runs: [ci] } = JSON.parse(runCommand('gh', ['api', path], 5000))
    if (ci?.head_sha !== base || ci.head_branch !== 'main' || ci.event !== 'push' || !Number.isSafeInteger(ci.id)) return
    if (ci.path !== '.github/workflows/ci.yml' || ci.repository?.full_name?.toLowerCase() !== repository.toLowerCase()) return
    if (!Number.isSafeInteger(ci.repository.id) || ci.head_repository?.id !== ci.repository.id) return
    const dir = join(scratch, base)
    runCommand('gh', ['run', 'download', String(ci.id), '--repo', repository, '--name', 'storybook', '--dir', dir], 10000)
    return dir
  } catch {
    console.log('Could not fetch the base Storybook. Proof will build it.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { targets } = JSON.parse(process.env.REMOTE_OPTIONS)
  const dir = restoreStorybook({ targets, repository: process.env.GITHUB_REPOSITORY, scratch: mkdtempSync(join(tmpdir(), 'legan-storybook-')) })
  if (dir) appendFileSync(process.env.GITHUB_OUTPUT, `storybook=${dir}\n`)
}
