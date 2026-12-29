import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { BUILD_ENV, INPUTS, stampStorybook, storybookInputHash, storybookReady } from './storybook-cache.mjs'

for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]

const repo = resolve(import.meta.dirname, '..')

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
}

function tree() {
  const root = mkdtempSync(join(tmpdir(), 'legan-storybook-cache-'))
  git(root, 'init', '-q')
  for (const path of INPUTS) {
    const full = join(root, path)
    if (path.includes('.')) {
      mkdirSync(join(full, '..'), { recursive: true })
      writeFileSync(full, path + '\n')
    } else {
      mkdirSync(full, { recursive: true })
      writeFileSync(join(full, 'keep.txt'), path + '\n')
    }
  }
  mkdirSync(join(root, 'server'), { recursive: true })
  writeFileSync(join(root, 'server/keep.txt'), 'server\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'one')
  return root
}

test('the Storybook cache key changes with every declared input and ignores unrelated trees', () => {
  const root = tree()
  try {
    const first = storybookInputHash(root)
    writeFileSync(join(root, 'server/keep.txt'), 'changed\n')
    git(root, 'add', 'server/keep.txt')
    git(root, 'commit', '-qm', 'server')
    assert.equal(storybookInputHash(root), first)
    writeFileSync(join(root, 'app/keep.txt'), 'story\n')
    git(root, 'add', 'app/keep.txt')
    git(root, 'commit', '-qm', 'app')
    const afterApp = storybookInputHash(root)
    assert.notEqual(afterApp, first)
    writeFileSync(join(root, 'shared/keep.txt'), 'changed\n')
    git(root, 'add', 'shared/keep.txt')
    git(root, 'commit', '-qm', 'shared')
    assert.notEqual(storybookInputHash(root), afterApp)
    assert.equal(BUILD_ENV.LEGAN_CHECK_FLOWS, '1')
    assert.deepEqual(INPUTS, ['app', 'shared', '.node-version', '.bun-version', 'ci/run.mjs', 'ci/storybook-cache.mjs'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the live checkout hashes, and a stamp rewrites version.json for this commit', () => {
  const hash = storybookInputHash(repo)
  assert.match(hash, /^[0-9a-f]{64}$/)
  const dir = mkdtempSync(join(tmpdir(), 'legan-storybook-stamp-'))
  try {
    assert.equal(storybookReady(dir), false)
    writeFileSync(join(dir, 'index.json'), '{}\n')
    stampStorybook(dir, join(repo, 'app/.storybook'))
    const stamped = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8'))
    assert.equal(stamped.commit, git(repo, 'rev-parse', 'HEAD'))
    assert.equal(typeof stamped.dirty, 'boolean')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a Storybook cache hit still uploads the artifact stories and parity download', () => {
  const workflow = readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8')
  const job = workflow.split('\n  storybook:\n')[1].split('\n  stories:\n')[0]
  const stories = workflow.split('\n  stories:\n')[1].split('\n  parity:\n')[0]
  const parity = workflow.split('\n  parity:\n')[1].split('\n\n  ')[0]
  assert.match(job, /node ci\/storybook-cache\.mjs hash/)
  assert.match(job, /path: app\/storybook-static\n\s+key: \$\{\{ runner\.os \}\}-storybook-static-\$\{\{ steps\.storybook-inputs\.outputs\.hash \}\}/)
  assert.equal(job.includes('restore-keys: |\n            ${{ runner.os }}-storybook-static-'), false)
  assert.match(job, /if: steps\.storybook-ready\.outputs\.hit != 'true'\n\s+run: exec node ci\/run\.mjs storybook/)
  assert.match(job, /node ci\/storybook-cache\.mjs stamp/)
  assert.match(job, /github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && steps\.storybook-ready\.outputs\.hit != 'true'[\s\S]+path: app\/storybook-static/)
  assert.match(job, /cp -RL app\/node_modules\/axe-core app\/storybook-static\/ci-axe-core[\s\S]+actions\/upload-artifact[\s\S]+name: storybook[\s\S]+path: app\/storybook-static/)
  assert.match(job, /if-no-files-found: error/)
  assert.match(stories, /needs: \[changes, storybook\]/)
  assert.match(stories, /actions\/download-artifact[\s\S]+name: storybook[\s\S]+path: app\/storybook-static/)
  assert.match(parity, /needs: \[changes, storybook\]/)
  assert.match(parity, /actions\/download-artifact[\s\S]+name: storybook[\s\S]+path: app\/storybook-static/)
})
