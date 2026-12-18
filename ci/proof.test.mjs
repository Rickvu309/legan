import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assetName, folderOf, markdown, publish } from './proof.mjs'

const repository = 'Rickvu309/legan'

function shots(names) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-test-'))
  const files = names.map((name, i) => {
    const file = join(dir, name)
    writeFileSync(file, `image ${i}`)
    return file
  })
  return { files, done: () => rmSync(dir, { recursive: true, force: true }) }
}

function fakeGh(releases) {
  const calls = []
  const gh = args => {
    calls.push(args)
    const [, verb, name] = args
    if (verb === 'view') {
      if (!releases[name]) throw Object.assign(new Error('failed'), { stderr: 'release not found' })
      return JSON.stringify({ assets: releases[name].map(asset => ({ name: asset })) })
    }
    if (verb === 'create') releases[name] = []
    if (verb === 'upload') releases[name].push(...args.slice(3).map(path => path.split('/').pop()))
    return ''
  }
  return { gh, calls }
}

test('a folder names the pull request or the branch', () => {
  assert.equal(folderOf({ pr: '74' }), 'pr-74')
  assert.equal(folderOf({ branch: 'minhquanvu3902/leg-12-center labels' }), 'branch-minhquanvu3902-leg-12-center-labels')
  assert.throws(() => folderOf({ pr: 'abc' }), /pull request number/)
  assert.throws(() => folderOf({ branch: '' }), /no branch name/)
})

test('an asset name carries the content hash, so a new screenshot never overwrites an old link', () => {
  const one = assetName({ folder: 'pr-1', file: '/x/Board before.PNG', bytes: Buffer.from('a') })
  assert.match(one, /^pr-1-Board-before-[0-9a-f]{10}\.png$/)
  assert.notEqual(one, assetName({ folder: 'pr-1', file: '/x/Board before.PNG', bytes: Buffer.from('b') }))
})

test('publish creates the release once and uploads only what it lacks', () => {
  const { files, done } = shots(['before.png', 'after.png'])
  try {
    const releases = {}
    const first = fakeGh(releases)
    const urls = publish({ files, folder: 'pr-9', repository, gh: first.gh })
    assert.deepEqual(first.calls.map(args => args[1]), ['view', 'create', 'upload'])
    assert.match(urls[0], /^https:\/\/github\.com\/Rickvu309\/legan\/releases\/download\/proof\/pr-9-before-[0-9a-f]{10}\.png$/)
    const again = fakeGh(releases)
    assert.deepEqual(publish({ files, folder: 'pr-9', repository, gh: again.gh }), urls)
    assert.deepEqual(again.calls.map(args => args[1]), ['view'])
  } finally {
    done()
  }
})

test('a full release rolls over to the next one', () => {
  const { files, done } = shots(['after.png'])
  try {
    const releases = { proof: Array.from({ length: 1000 }, (_, i) => `old-${i}.png`) }
    const { gh } = fakeGh(releases)
    const [url] = publish({ files, folder: 'pr-9', repository, gh })
    assert.match(url, /\/releases\/download\/proof-2\/pr-9-after-/)
    assert.equal(releases['proof-2'].length, 1)
  } finally {
    done()
  }
})

test('publish refuses files that are not images', () => {
  assert.throws(() => publish({ files: ['/x/notes.txt'], folder: 'pr-1', repository, gh: () => '' }), /not an image/)
  assert.throws(() => publish({ files: [], folder: 'pr-1', repository, gh: () => '' }), /Nothing to publish/)
})

test('pairs print as a Before | After table, lone images below it', () => {
  const text = markdown({ before: ['/x/board-main.png'], after: ['/x/board-branch.png'], alone: ['/x/menu.png'] }, ['u1', 'u2', 'u3'])
  assert.equal(text, '| Before | After |\n| --- | --- |\n| ![Before: board-main](u1) | ![After: board-branch](u2) |\n![menu](u3)')
  assert.equal(markdown({ before: [], after: [], alone: ['/x/a.png'] }, ['u1']), '![a](u1)')
})
